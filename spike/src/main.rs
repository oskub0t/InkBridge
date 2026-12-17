//! InkBridge feasibility test kit ("spike").
//!
//! One small exe that answers three questions on a real work laptop:
//!   1. Does an unsigned portable exe run at all?
//!   2. Can the iPad reach a port on the laptop over the LAN (firewall, VPN, client isolation)?
//!   3. Does a direct WebRTC link between iPad Safari and Edge come up, and how fast is it?
//!
//! The exe serves two test pages and relays WebRTC signaling between them. It uses no
//! external servers: no STUN, no TURN, no cloud. Everything stays on the local network.

use std::collections::HashMap;
use std::io::{self, BufRead, Write};
use std::net::{IpAddr, TcpListener, TcpStream};
use std::sync::mpsc::{self, Receiver, Sender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tungstenite::{Message, WebSocket};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const DEFAULT_PORT: u16 = 8787;

struct Asset {
    body: &'static str,
    mime: &'static str,
    /// Only served to the laptop itself (contains or leads to the pairing token).
    local_only: bool,
}

fn assets() -> HashMap<&'static str, Asset> {
    let mut m = HashMap::new();
    let mut add = |path, body, mime, local_only| {
        m.insert(path, Asset { body, mime, local_only });
    };
    add("/host", include_str!("../web/host.html"), "text/html", true);
    add("/host.js", include_str!("../web/host.js"), "text/javascript", true);
    add("/pad", include_str!("../web/pad.html"), "text/html", false);
    add("/pad.js", include_str!("../web/pad.js"), "text/javascript", false);
    add("/shared.js", include_str!("../web/shared.js"), "text/javascript", false);
    add("/style.css", include_str!("../web/style.css"), "text/css", false);
    m
}

#[derive(Clone, Copy, PartialEq)]
enum Role {
    Host,
    Pad,
}

struct Peer {
    id: u64,
    tx: Sender<String>,
    /// For the pad: the iPad's address. For the host: unused.
    remote_ip: IpAddr,
    /// For the pad: the laptop's own address on the interface the iPad reached.
    local_ip: IpAddr,
}

#[derive(Default)]
struct Hub {
    host: Option<Peer>,
    pad: Option<Peer>,
    next_id: u64,
}

impl Hub {
    fn slot(&mut self, role: Role) -> &mut Option<Peer> {
        match role {
            Role::Host => &mut self.host,
            Role::Pad => &mut self.pad,
        }
    }
    fn other(&mut self, role: Role) -> &mut Option<Peer> {
        match role {
            Role::Host => &mut self.pad,
            Role::Pad => &mut self.host,
        }
    }
}

struct Ctx {
    token: String,
    port: u16,
    addrs: Vec<(String, IpAddr)>,
    assets: HashMap<&'static str, Asset>,
    hub: Mutex<Hub>,
}

impl Ctx {
    fn pad_url(&self, ip: &IpAddr) -> String {
        // The token goes in the fragment: browsers never send it over the network.
        format!("http://{}:{}/pad#k={}", ip, self.port, self.token)
    }
}

fn main() {
    let port = parse_port();
    let token = random_token();

    let listener = (port..port + 10)
        .find_map(|p| TcpListener::bind(("0.0.0.0", p)).ok())
        .unwrap_or_else(|| fatal(&format!("Could not open any port between {} and {}.", port, port + 9)));
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(port);

    let ctx = Arc::new(Ctx {
        token,
        port,
        addrs: lan_addresses(),
        assets: assets(),
        hub: Mutex::new(Hub::default()),
    });

    print_banner(&ctx);
    open_browser(&format!("http://localhost:{}/host", port));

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
    b.iter().map(|x| format!("{:02x}", x)).collect()
}

/// IPv4 LAN addresses, private ranges first (VPN adapters often also use 10.x, so all are listed).
fn lan_addresses() -> Vec<(String, IpAddr)> {
    let mut v: Vec<(String, IpAddr)> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.ip() {
            IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_link_local() && !ip.is_unspecified() => {
                Some((i.name.clone(), IpAddr::V4(ip)))
            }
            _ => None,
        })
        .collect();
    v.sort_by_key(|(_, ip)| match ip {
        IpAddr::V4(ip) if ip.octets()[0] == 192 && ip.octets()[1] == 168 => 0,
        IpAddr::V4(ip) if ip.is_private() => 1,
        _ => 2,
    });
    v
}

fn print_banner(ctx: &Ctx) {
    println!();
    println!("  InkBridge test kit v{}", VERSION);
    println!("  ------------------------------------------------------------");
    println!("  Test 1 passed: this exe is running.");
    println!();
    println!("  On this laptop, open:  http://localhost:{}/host", ctx.port);
    println!("  (it should have opened in your browser automatically)");
    println!();
    if ctx.addrs.is_empty() {
        println!("  WARNING: no network address found. Is the laptop on Wi-Fi/Ethernet?");
    } else {
        println!("  On the iPad, scan a QR code on the laptop page, or open:");
        for (name, ip) in &ctx.addrs {
            println!("    {:<28} http://{}:{}/pad  (needs the code from the QR)", name, ip, ctx.port);
        }
        if let Some((name, ip)) = ctx.addrs.first() {
            println!();
            println!("  QR for {} ({}):", name, ip);
            print_qr(&ctx.pad_url(ip));
        }
    }
    println!("  Close this window to stop the test server.");
    println!();
}

fn print_qr(text: &str) {
    use qrcode::render::unicode::Dense1x2;
    if let Ok(code) = qrcode::QrCode::new(text.as_bytes()) {
        // Inverted colours: consoles are usually dark, QR readers want dark-on-light.
        let s = code
            .render::<Dense1x2>()
            .dark_color(Dense1x2::Light)
            .light_color(Dense1x2::Dark)
            .build();
        for line in s.lines() {
            println!("    {}", line);
        }
    }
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
    eprintln!("\n  ERROR: {}\n  Press Enter to close.", msg);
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
        if let Some(end) = find(&buf[..n], b"\r\n\r\n") {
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
    let path = target.split_once('?').map_or(target, |(p, _)| p);
    let headers = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
        .collect();
    Ok(Head { path: path.to_string(), headers, len: n })
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

fn handle(mut stream: TcpStream, ctx: &Ctx) -> io::Result<()> {
    stream.set_nodelay(true)?;
    let peer = stream.peer_addr()?;
    let local = stream.local_addr()?;
    let head = peek_head(&stream)?;

    let is_upgrade = head
        .headers
        .get("upgrade")
        .is_some_and(|v| v.eq_ignore_ascii_case("websocket"));
    if head.path == "/ws" && is_upgrade {
        stream.set_read_timeout(None)?;
        return handle_ws(stream, peer.ip(), local.ip(), ctx);
    }

    // Consume the request head we peeked (GET requests have no body).
    let mut sink = vec![0u8; head.len];
    io::Read::read_exact(&mut stream, &mut sink)?;

    // Local-only pages must come from the laptop itself, and via a localhost name
    // (the Host check blocks DNS-rebinding tricks from other websites).
    let is_local = peer.ip().is_loopback() && is_localhost_name(head.headers.get("host"));

    let (status, mime, body): (&str, &str, Vec<u8>) = match head.path.as_str() {
        "/" => {
            let to = if is_local { "/host" } else { "/pad" };
            return write_response(&mut stream, "302 Found", "text/plain", b"", Some(to));
        }
        "/config.js" if is_local => ("200 OK", "text/javascript", config_js(ctx).into_bytes()),
        p if p.starts_with("/qr/") && p.ends_with(".svg") && is_local => {
            let idx: usize = p[4..p.len() - 4].parse().unwrap_or(usize::MAX);
            match ctx.addrs.get(idx) {
                Some((_, ip)) => ("200 OK", "image/svg+xml", qr_svg(&ctx.pad_url(ip)).into_bytes()),
                None => ("404 Not Found", "text/plain", b"not found".to_vec()),
            }
        }
        p => match ctx.assets.get(p) {
            Some(a) if !a.local_only || is_local => ("200 OK", a.mime, a.body.as_bytes().to_vec()),
            Some(_) => ("403 Forbidden", "text/plain", b"This page only opens on the laptop itself.".to_vec()),
            None => ("404 Not Found", "text/plain", b"not found".to_vec()),
        },
    };
    write_response(&mut stream, status, mime, &body, None)
}

fn is_localhost_name(host: Option<&String>) -> bool {
    let Some(h) = host else { return false };
    let name = h.rsplit_once(':').map_or(h.as_str(), |(n, _)| n);
    matches!(name, "localhost" | "127.0.0.1" | "[::1]")
}

fn write_response(
    stream: &mut TcpStream,
    status: &str,
    mime: &str,
    body: &[u8],
    location: Option<&str>,
) -> io::Result<()> {
    let mut head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {mime}; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\n\
         Referrer-Policy: no-referrer\r\nX-Frame-Options: DENY\r\n\
         Content-Security-Policy: default-src 'self'; connect-src 'self' ws:; media-src 'self' blob: mediastream:; style-src 'self'; frame-ancestors 'none'\r\n",
        body.len()
    );
    if let Some(to) = location {
        head.push_str(&format!("Location: {to}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()
}

fn config_js(ctx: &Ctx) -> String {
    let addrs: Vec<String> = ctx
        .addrs
        .iter()
        .enumerate()
        .map(|(i, (name, ip))| {
            format!(
                "{{\"name\":{},\"ip\":\"{}\",\"url\":\"{}\",\"qr\":\"/qr/{}.svg\"}}",
                json_str(name),
                ip,
                ctx.pad_url(ip),
                i
            )
        })
        .collect();
    format!(
        "window.SPIKE={{\"version\":\"{}\",\"token\":\"{}\",\"port\":{},\"addrs\":[{}]}};",
        VERSION,
        ctx.token,
        ctx.port,
        addrs.join(",")
    )
}

fn json_str(s: &str) -> String {
    let mut out = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 || c == '<' => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn qr_svg(text: &str) -> String {
    use qrcode::render::svg;
    match qrcode::QrCode::new(text.as_bytes()) {
        Ok(code) => code.render::<svg::Color>().min_dimensions(220, 220).build(),
        Err(_) => String::new(),
    }
}

// ---------------------------------------------------------------------------------------
// WebSocket signaling relay
// ---------------------------------------------------------------------------------------

fn handle_ws(stream: TcpStream, remote_ip: IpAddr, local_ip: IpAddr, ctx: &Ctx) -> io::Result<()> {
    let mut role = None;
    let callback = |req: &Request, resp: Response| -> Result<Response, ErrorResponse> {
        let q = parse_query(req.uri().query().unwrap_or(""));
        let token_ok = q.get("k").is_some_and(|k| ct_eq(k.as_bytes(), ctx.token.as_bytes()));
        let r = match q.get("role").map(String::as_str) {
            Some("host") if remote_ip.is_loopback() => Some(Role::Host),
            Some("pad") => Some(Role::Pad),
            _ => None,
        };
        match (token_ok, r) {
            (true, Some(r)) => {
                role = Some(r);
                Ok(resp)
            }
            _ => {
                let mut e = ErrorResponse::new(Some("forbidden".into()));
                *e.status_mut() = tungstenite::http::StatusCode::FORBIDDEN;
                Err(e)
            }
        }
    };
    let mut ws = match tungstenite::accept_hdr(stream, callback) {
        Ok(ws) => ws,
        Err(_) => return Ok(()),
    };
    let Some(role) = role else { return Ok(()) };

    // Short read timeout so this thread can also forward messages queued for it.
    ws.get_ref().set_read_timeout(Some(Duration::from_millis(10)))?;

    let (tx, rx) = mpsc::channel::<String>();
    let id = {
        let mut hub = ctx.hub.lock().unwrap();
        hub.next_id += 1;
        let id = hub.next_id;
        // A newer page of the same role replaces the old one (e.g. after a reload).
        *hub.slot(role) = Some(Peer { id, tx, remote_ip, local_ip });

        let (pad_ip, laptop_ip) = match hub.pad.as_ref() {
            Some(p) => (p.remote_ip.to_string(), p.local_ip.to_string()),
            None => (String::new(), String::new()),
        };
        let other_present = hub.other(role).is_some();
        let (mine, theirs) = match role {
            // Host learns the iPad's IP; the pad learns which laptop IP it reached.
            Role::Host => (pad_ip, laptop_ip),
            Role::Pad => (laptop_ip, pad_ip),
        };
        send_to(hub.slot(role), &format!(
            "{{\"type\":\"welcome\",\"peerPresent\":{},\"peerIp\":\"{}\",\"version\":\"{}\"}}",
            other_present, mine, VERSION
        ));
        send_to(hub.other(role), &format!("{{\"type\":\"peer-joined\",\"peerIp\":\"{}\"}}", theirs));
        id
    };

    relay_loop(&mut ws, &rx, role, ctx);

    let mut hub = ctx.hub.lock().unwrap();
    if hub.slot(role).as_ref().is_some_and(|p| p.id == id) {
        *hub.slot(role) = None;
        send_to(hub.other(role), "{\"type\":\"peer-left\"}");
    }
    Ok(())
}

fn relay_loop(ws: &mut WebSocket<TcpStream>, rx: &Receiver<String>, role: Role, ctx: &Ctx) {
    loop {
        match ws.read() {
            Ok(Message::Text(t)) => {
                if t.starts_with("{\"type\":\"echo\"") {
                    // Measures plain TCP round trip iPad <-> laptop, answered right here.
                    if ws.send(Message::Text(t)).is_err() {
                        return;
                    }
                } else {
                    let mut hub = ctx.hub.lock().unwrap();
                    send_to(hub.other(role), &t);
                }
            }
            Ok(Message::Close(_)) => return,
            Ok(_) => {}
            Err(tungstenite::Error::Io(e))
                if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) => {}
            Err(_) => return,
        }
        loop {
            match rx.try_recv() {
                Ok(m) => {
                    if ws.send(Message::Text(m)).is_err() {
                        return;
                    }
                }
                Err(TryRecvError::Empty) => break,
                // Our slot was taken by a newer page of the same role.
                Err(TryRecvError::Disconnected) => {
                    let _ = ws.close(None);
                    let _ = ws.flush();
                    return;
                }
            }
        }
    }
}

fn send_to(slot: &Option<Peer>, msg: &str) {
    if let Some(p) = slot {
        let _ = p.tx.send(msg.to_string());
    }
}

fn parse_query(q: &str) -> HashMap<String, String> {
    q.split('&')
        .filter_map(|kv| kv.split_once('='))
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}
