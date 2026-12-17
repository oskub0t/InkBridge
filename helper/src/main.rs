//! InkBridge helper: lets the Apple Pencil drive Windows pen or mouse input.
//!
//! The iPad connects to the laptop page exactly as in the web-only test kit (QR pairing, direct
//! WebRTC). This exe only adds one thing: it serves that laptop page from http://localhost and
//! receives the Pencil points from it over a local WebSocket, then injects them as Windows input.
//!
//! It listens on 127.0.0.1 only. Nothing outside this laptop can connect, and Windows Firewall does
//! not get involved (it only filters connections from other machines).

mod inject;

use std::collections::HashMap;
use std::io::{self, BufRead, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use inject::{Injector, Mode};
use tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tungstenite::Message;

const VERSION: &str = env!("CARGO_PKG_VERSION");
const DEFAULT_PORT: u16 = 8787;
/// The iPad page, served by GitHub Pages from this repository.
const PAD_URL: &str = "https://oskub0t.github.io/InkBridge/pad.html";

/// The laptop page from testkit/, embedded at build time so there is one source of truth.
fn asset(path: &str) -> Option<(&'static str, &'static [u8])> {
    Some(match path {
        "/host.js" => ("text/javascript", include_bytes!("../../testkit/host.js")),
        "/lib.js" => ("text/javascript", include_bytes!("../../testkit/lib.js")),
        "/icons.js" => ("text/javascript", include_bytes!("../../testkit/icons.js")),
        "/fonts/atkinson-hyperlegible-next-latin.woff2" => {
            ("font/woff2", include_bytes!("../../testkit/fonts/atkinson-hyperlegible-next-latin.woff2"))
        }
        "/icons/icon-192.png" => ("image/png", include_bytes!("../../testkit/icons/icon-192.png")),
        "/style.css" => ("text/css", include_bytes!("../../testkit/style.css")),
        "/vendor/jsQR.js" => ("text/javascript", include_bytes!("../../testkit/vendor/jsQR.js")),
        "/vendor/qrcode.mjs" => ("text/javascript", include_bytes!("../../testkit/vendor/qrcode.mjs")),
        _ => return None,
    })
}

struct Ctx {
    token: String,
    port: u16,
    injector: Mutex<Injector>,
    /// Id of the newest bridge connection; older ones stop when a newer page connects.
    current: Mutex<u64>,
}

fn main() {
    let port = parse_port();
    let listener = (port..port + 10)
        .find_map(|p| TcpListener::bind(("127.0.0.1", p)).ok())
        .unwrap_or_else(|| fatal(&format!("Could not open any port between {} and {}.", port, port + 9)));
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(port);

    let ctx = Arc::new(Ctx {
        token: random_token(),
        port,
        injector: Mutex::new(Injector::new()),
        current: Mutex::new(0),
    });

    let url = format!("http://localhost:{port}/");
    println!();
    println!("  InkBridge helper v{VERSION}");
    println!("  ------------------------------------------------------------");
    println!("  Laptop page: {url}  (opening it in your browser)");
    println!("  iPad page:   {PAD_URL}");
    println!();
    println!("  Only this laptop can connect to the helper (it listens on 127.0.0.1).");
    println!("  Close this window to stop.");
    println!();
    open_browser(&url);

    for stream in listener.incoming() {
        let Ok(stream) = stream else { continue };
        let ctx = Arc::clone(&ctx);
        thread::spawn(move || {
            let _ = handle(stream, &ctx);
        });
    }
}

fn parse_port() -> u16 {
    let args: Vec<String> = std::env::args().collect();
    args.iter()
        .position(|a| a == "--port")
        .and_then(|i| args.get(i + 1))
        .and_then(|p| p.parse().ok())
        .unwrap_or(DEFAULT_PORT)
}

fn random_token() -> String {
    let mut b = [0u8; 16];
    getrandom::getrandom(&mut b).unwrap_or_else(|_| fatal("No secure random source available."));
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn open_browser(url: &str) {
    #[cfg(windows)]
    {
        let _ = std::process::Command::new("cmd").args(["/C", "start", "", url]).spawn();
    }
    #[cfg(not(windows))]
    let _ = url;
}

fn fatal(msg: &str) -> ! {
    eprintln!("\n  ERROR: {msg}\n  Press Enter to close.");
    let _ = io::stdin().lock().read_line(&mut String::new());
    std::process::exit(1);
}

// ---------------------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------------------

struct Head {
    path: String,
    headers: HashMap<String, String>,
    len: usize,
}

/// Peeks the request head without consuming it, so a WebSocket upgrade can be handed to
/// tungstenite untouched.
fn peek_head(stream: &TcpStream) -> io::Result<Head> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    let mut buf = vec![0u8; 8192];
    let start = Instant::now();
    let n = loop {
        let n = stream.peek(&mut buf)?;
        if n == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        if let Some(end) = buf[..n].windows(4).position(|w| w == b"\r\n\r\n") {
            break end + 4;
        }
        if n == buf.len() || start.elapsed() > Duration::from_secs(5) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        thread::sleep(Duration::from_millis(5));
    };
    let text = String::from_utf8_lossy(&buf[..n]);
    let mut lines = text.split("\r\n");
    let target = lines.next().and_then(|l| l.split(' ').nth(1)).unwrap_or("/");
    let path = target.split_once('?').map_or(target, |(p, _)| p).to_string();
    let headers = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
        .collect();
    Ok(Head { path, headers, len: n })
}

/// Only "localhost" or "127.0.0.1" names: blocks DNS-rebinding tricks from other websites.
fn is_local_name(host: Option<&String>) -> bool {
    let Some(h) = host else { return false };
    let name = h.rsplit_once(':').map_or(h.as_str(), |(n, _)| n);
    matches!(name, "localhost" | "127.0.0.1")
}

fn handle(mut stream: TcpStream, ctx: &Ctx) -> io::Result<()> {
    stream.set_nodelay(true)?;
    let head = peek_head(&stream)?;
    let local = is_local_name(head.headers.get("host"));

    let upgrade = head.headers.get("upgrade").is_some_and(|v| v.eq_ignore_ascii_case("websocket"));
    if head.path == "/bridge" && upgrade && local {
        stream.set_read_timeout(None)?;
        return handle_bridge(stream, ctx);
    }

    let mut sink = vec![0u8; head.len];
    io::Read::read_exact(&mut stream, &mut sink)?;
    if !local {
        return respond(&mut stream, "403 Forbidden", "text/plain", b"Open this page as http://localhost.");
    }
    match head.path.as_str() {
        "/" | "/host.html" => {
            let page = host_page(ctx);
            respond(&mut stream, "200 OK", "text/html", page.as_bytes())
        }
        "/helper-config.js" => {
            let js = format!(
                "window.INKBRIDGE_HELPER={{\"token\":\"{}\",\"version\":\"{}\",\"padUrl\":\"{}\"}};",
                ctx.token, VERSION, PAD_URL
            );
            respond(&mut stream, "200 OK", "text/javascript", js.as_bytes())
        }
        p => match asset(p) {
            Some((mime, body)) => respond(&mut stream, "200 OK", mime, body),
            None => respond(&mut stream, "404 Not Found", "text/plain", b"not found"),
        },
    }
}

/// The laptop page, allowed to talk to this helper and told how to reach it.
fn host_page(ctx: &Ctx) -> String {
    rewrite_host(include_str!("../../testkit/host.html"), ctx.port)
}

fn rewrite_host(html: &str, p: u16) -> String {
    html.replace(
        "connect-src 'none'",
        &format!("connect-src ws://localhost:{p} ws://127.0.0.1:{p}"),
    )
    .replace(
        "<script type=\"module\" src=\"host.js\"></script>",
        "<script src=\"helper-config.js\"></script>\n<script type=\"module\" src=\"host.js\"></script>",
    )
    .replace("<title>InkBridge · Laptop</title>", "<title>InkBridge · Laptop (helper)</title>")
}

fn respond(stream: &mut TcpStream, status: &str, mime: &str, body: &[u8]) -> io::Result<()> {
    let charset = if mime.starts_with("text/") { "; charset=utf-8" } else { "" };
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {mime}{charset}\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\n\
         Referrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()
}

// ---------------------------------------------------------------------------------------
// Bridge: laptop page -> Windows input
// ---------------------------------------------------------------------------------------

fn handle_bridge(stream: TcpStream, ctx: &Ctx) -> io::Result<()> {
    let expected_origins = [format!("http://localhost:{}", ctx.port), format!("http://127.0.0.1:{}", ctx.port)];
    let check = |req: &Request, resp: Response| -> Result<Response, ErrorResponse> {
        let token_ok = req
            .uri()
            .query()
            .unwrap_or("")
            .split('&')
            .filter_map(|kv| kv.split_once('='))
            .any(|(k, v)| k == "k" && ct_eq(v.as_bytes(), ctx.token.as_bytes()));
        // Only our own page may drive input: other websites cannot fake this header.
        let origin_ok = req
            .headers()
            .get("origin")
            .and_then(|o| o.to_str().ok())
            .is_some_and(|o| expected_origins.iter().any(|e| e == o));
        if token_ok && origin_ok {
            Ok(resp)
        } else {
            let mut e = ErrorResponse::new(Some("forbidden".into()));
            *e.status_mut() = tungstenite::http::StatusCode::FORBIDDEN;
            Err(e)
        }
    };
    let Ok(mut ws) = tungstenite::accept_hdr(stream, check) else { return Ok(()) };
    ws.get_ref().set_read_timeout(Some(Duration::from_millis(50)))?;

    let id = {
        let mut c = ctx.current.lock().unwrap();
        *c += 1;
        *c
    };
    {
        let mut inj = ctx.injector.lock().unwrap();
        inj.refresh_monitors();
        let _ = ws.send(Message::Text(monitors_json(&inj)));
        let _ = ws.send(Message::Text(status_json(&inj)));
    }

    let mut last_status = String::new();
    let mut last_sent = Instant::now();
    loop {
        if *ctx.current.lock().unwrap() != id {
            break; // a newer laptop page took over
        }
        match ws.read() {
            Ok(Message::Binary(b)) if b.len() == 10 => {
                let v = |i: usize| u16::from_le_bytes([b[i * 2], b[i * 2 + 1]]);
                ctx.injector.lock().unwrap().point(v(0), v(2), v(3), v(4));
            }
            Ok(Message::Text(t)) if t.contains("\"type\":\"config\"") => {
                let mode = Mode::parse(&json_field(&t, "mode").unwrap_or_default());
                let monitor = json_field(&t, "monitor").and_then(|m| m.parse().ok()).unwrap_or(0);
                ctx.injector.lock().unwrap().configure(mode, monitor);
            }
            Ok(Message::Text(t)) if t.contains("\"type\":\"locate\"") => {
                ctx.injector.lock().unwrap().locate();
            }
            Ok(Message::Close(_)) => break,
            Ok(_) => {}
            Err(tungstenite::Error::Io(e))
                if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => {}
            Err(_) => break,
        }
        if last_sent.elapsed() > Duration::from_millis(500) {
            let s = status_json(&ctx.injector.lock().unwrap());
            if s != last_status {
                if ws.send(Message::Text(s.clone())).is_err() {
                    break;
                }
                last_status = s;
            }
            last_sent = Instant::now();
        }
    }
    // Never leave a pen pressed down if the page goes away mid-stroke.
    if *ctx.current.lock().unwrap() == id {
        ctx.injector.lock().unwrap().release();
    }
    Ok(())
}

fn monitors_json(inj: &Injector) -> String {
    let list: Vec<String> = inj
        .monitors
        .iter()
        .map(|m| format!("{{\"x\":{},\"y\":{},\"w\":{},\"h\":{},\"primary\":{}}}", m.x, m.y, m.w, m.h, m.primary))
        .collect();
    format!("{{\"type\":\"monitors\",\"list\":[{}]}}", list.join(","))
}

fn status_json(inj: &Injector) -> String {
    let error = match &inj.error {
        Some(e) => format!("\"{}\"", e.replace(['"', '\\'], "'")),
        None => "null".into(),
    };
    format!(
        "{{\"type\":\"status\",\"mode\":\"{}\",\"monitor\":{},\"injected\":{},\"error\":{}}}",
        inj.mode.name(),
        inj.monitor,
        inj.injected,
        error
    )
}

/// Value of a simple string or number field in a flat JSON object.
fn json_field(json: &str, key: &str) -> Option<String> {
    let rest = &json[json.find(&format!("\"{key}\":"))? + key.len() + 3..];
    let rest = rest.trim_start();
    if let Some(s) = rest.strip_prefix('"') {
        Some(s[..s.find('"')?].to_string())
    } else {
        Some(rest.chars().take_while(|c| c.is_ascii_digit()).collect())
    }
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[cfg(test)]
mod page_tests {
    use super::*;

    /// The rewrite is plain text replacement: if host.html changes shape, it must fail here,
    /// not silently in the browser.
    #[test]
    fn host_page_rewrite_applies() {
        let page = rewrite_host(include_str!("../../testkit/host.html"), 8787);
        assert!(!page.contains("connect-src 'none'"));
        assert!(page.contains("connect-src ws://localhost:8787 ws://127.0.0.1:8787"));
        assert!(page.contains("<script src=\"helper-config.js\"></script>\n<script type=\"module\" src=\"host.js\">"));
        assert!(page.contains("<title>InkBridge · Laptop (helper)</title>"));
    }

    /// Every file the laptop page loads is embedded.
    #[test]
    fn host_page_assets_are_embedded() {
        let html = include_str!("../../testkit/host.html");
        for path in ["/style.css", "/host.js", "/lib.js", "/icons.js", "/vendor/jsQR.js", "/vendor/qrcode.mjs",
            "/fonts/atkinson-hyperlegible-next-latin.woff2", "/icons/icon-192.png"] {
            assert!(asset(path).is_some(), "{path} is not embedded");
        }
        for r in ["style.css", "host.js", "vendor/jsQR.js", "fonts/atkinson-hyperlegible-next-latin.woff2", "icons/icon-192.png"] {
            assert!(html.contains(r), "host.html no longer loads {r}");
        }
    }
}
