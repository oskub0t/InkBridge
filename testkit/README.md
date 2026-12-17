# InkBridge web pages

The laptop page (`host.html`), the iPad page (`pad.html`) and a start page (`index.html`) that asks
which device this is. Both ends are static web pages: no server, no exe, no account. The devices pair
by showing each other QR codes.

An earlier prototype (in the project history) showed that the work laptop blocks **all incoming connections** (a
managed firewall setting), so the laptop cannot host anything.

**Open it:** https://oskub0t.github.io/InkBridge/

## Use it

The version is under **Details** on the laptop page, and in the iPad's corner menu under
**Connection details** (currently **3.1**). GitHub Pages caches files for about 10 minutes, so reload
if an older version shows.

Both pages show the same four steps, with a "You are here" marker:

1. **Start on both.** Laptop: open the link above in Edge, choose **This is my laptop**, click
   **Start pairing** and allow the webcam. iPad: open the link, choose **This is my iPad**, tap
   **Start pairing** and allow the camera.
   - First time on the iPad: click **Open InkBridge on the iPad** on the laptop and scan the code
     with the iPad Camera app, or just type the address.
2. **Show the iPad's code to the webcam.** Hold the iPad screen up to the laptop webcam, about
   20–40 cm away. The laptop then shows a code.
3. **Turn the iPad around.** Tap **The laptop shows a code: scan it**, and point the back camera at
   the laptop's code. It connects by itself.
4. **Draw.** The ink shows on the laptop. Optional: **Share a screen…** on the laptop shows a preview
   of that screen on the iPad, so you can see what you draw on.

Keep the iPad unlocked with Safari in front during pairing. If Teams is using the webcam, turn your
camera off in Teams first. If pairing fails, both pages say what went wrong and show **Try again**;
the full diagnostics are under **Details**. **Copy report** on the laptop copies a report without IP
addresses.

### While drawing (laptop)

**Show ink on this page** (under **Ink**) and **Also show it on this page** (under **Preview on the
iPad**) decide what the laptop page itself shows. Web only, both start on: this page is what viewers
see. With the helper, both start off: the app under the pointer draws the ink, and the iPad still
gets the preview. Each choice is remembered. **Stop sharing** ends the preview on the iPad too.

### While drawing (iPad)

The iPad shows only a small control in a corner: the connection dot, and a menu with **Clear ink**,
**Show ink on iPad** (off by default: the ink is meant for the laptop, as with a pen tablet),
**Draw with finger**, **Full screen**, the connection details and **Disconnect**. The screen
stays on while connected. Pinch zoom, double-tap zoom and page scrolling are blocked on the drawing
surface.

**Full screen:** use **Full screen** in the menu (the Fullscreen API, iPadOS 16.4 or later). Adding
InkBridge to the Home Screen also works (it opens standalone, without Safari's bars), but camera
access in Home Screen web apps has a history of bugs in iPadOS, so pairing in a Safari tab is the
safer default.

**Why this order:** the laptop's firewall drops every incoming packet the laptop hasn't asked for. The
iPad shows its code first and sends nothing until it has read the laptop's answer. The laptop starts
sending to the iPad as soon as it has read the iPad's code, which opens the firewall for the iPad's
replies. A simulated version of that firewall is in the project history.

## How pairing works

The iPad makes the WebRTC offer and the laptop answers. A WebRTC session description is several kB,
too much for a QR code. For a data-channel-only link, the other side needs just the ICE username and
password, the DTLS certificate fingerprint and the candidate addresses, which pack into about 100
bytes. Each side rebuilds a standard description from that (`lib.js`). The video preview is
negotiated afterwards over the open link.

Because the codes travel from screen to camera, nobody on the network can tamper with them. The
encrypted link is authenticated by physical proximity.

## Files

| File | What it is |
|---|---|
| `index.html`, `index.js` | Start page: pick laptop or iPad |
| `host.html`, `host.js` | Laptop page |
| `pad.html`, `pad.js` | iPad page |
| `lib.js` | Pairing codes, WebRTC setup, ink packets, diagnostics |
| `icons.js` | Inline SVG pictograms (no network request) |
| `style.css` | Styles for all pages |
| `fonts/` | Atkinson Hyperlegible Next, latin subset (SIL Open Font License, `fonts/OFL.txt`) |
| `icons/`, `manifest.webmanifest` | App icons and the Home Screen manifest |
| `vendor/` | QR libraries, see `vendor/README.md` |

The Windows helper embeds the laptop page's files (see `helper/src/main.rs`). If you rename or add a
file the laptop page loads, add it there too; `cargo test` checks this.

## Tests

`e2e/pair.mjs` pairs two Chromium pages with fake cameras fed with the QR codes, draws, and takes
screenshots at iPad and laptop sizes:

```bash
node e2e/pair.mjs /tmp/inkbridge-shots
```

Options as environment variables: `PORTRAIT=1` (iPad portrait), `SHARE=0` (skip screen share),
`HELPER=1` (a fake helper WebSocket), `REAL_HELPER=http://localhost:8787/` (a running helper),
`SCALE=2` (sharper screenshots).

## Privacy

- **No network requests:** the pages contain `connect-src 'none'`, so they cannot send anything to
  any server, including GitHub. Fonts and icons are served with the pages.
- **What GitHub Pages serves:** only these static files.
- **No addresses in the report:** it shows only the *kinds* of addresses used.
- **Third-party code:** vendored, unmodified QR libraries. See `vendor/README.md`.
