<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="InkBridge: draw on your slides with an Apple Pencil, live while you present, from a work laptop you can't install anything on. No admin rights, nothing to install on the iPad, no server or cloud.">
</p>

<p align="center">
  <b><a href="https://oskub0t.github.io/InkBridge/">Open InkBridge</a></b> on the laptop and on the iPad ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-pairing-works">How pairing works</a> ·
  <a href="#known-bugs-and-limits">Known bugs</a>
</p>

Use an iPad and Apple Pencil as a drawing tablet for a Windows laptop, to annotate slides live while
presenting, for example in Teams. It is made for a locked-down work laptop: no admin rights, nothing
to install on the iPad, no server, no cloud, and no inbound connection to the laptop.

<p align="center">
  <img src="./assets/readme/proof.png" width="100%" alt="Screenshots. Left: the iPad shows a preview of a shared demo slide with a pink Pencil stroke on it. Right: the laptop page, connected to the iPad, shows the same slide with the same stroke.">
</p>

**Status:** early, and working on real hardware. On the managed work laptop it was built for, the
two devices connected in about 2.9 s and the delay was not noticeable in use
([test results](docs/ARCHITECTURE.md#test-results)). The optional Windows helper works on real
Windows when you draw with a finger on the iPad. The Apple Pencil and the helper's **Pen** mode are
not tested on real hardware yet. See [known bugs](#known-bugs-and-limits).

## Who it's for

Someone who presents PowerPoint from a Windows work laptop they don't control, owns an iPad with an
Apple Pencil, and wants to draw on the slides the way they would on a whiteboard. Pen tablet apps
usually need a driver, an app on the iPad, or a connection into the laptop. A managed laptop allows
none of those. InkBridge needs only two browser tabs.

## How pairing works

<p align="center">
  <img src="./assets/readme/pairing.svg" width="100%" alt="Four steps. 1: start on both devices. 2: hold the iPad's code up to the laptop webcam; the laptop reads it and starts sending. 3: turn the iPad around; its back camera reads the laptop's code. 4: draw, over a direct encrypted link on your own network.">
</p>

The two pages show each other QR codes. Each code holds about 100 bytes: what the other side needs to
open a WebRTC link. After that the devices talk directly over an encrypted link on the local
network, with no server in between.

**Why this order:** the work laptop's firewall drops every incoming packet the laptop hasn't asked
for, and nobody without admin rights can change that. So the iPad shows its code first and sends
nothing until it has the laptop's answer. The laptop starts sending as soon as it has read the iPad's
code, which opens the firewall for the iPad's replies.

The codes travel from a screen to a camera, so nobody on the network can tamper with them: the link
is authenticated by being in the same room. More in [testkit/README.md](testkit/README.md#how-pairing-works)
and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start

You need a Windows laptop with a webcam and Edge, an iPad with Safari and an Apple Pencil, both on the
same network.

1. **Start on both.** On the laptop, open https://oskub0t.github.io/InkBridge/ in Edge, choose
   **This is my laptop**, click **Start pairing** and allow the webcam. On the iPad, open the same
   link, choose **This is my iPad**, tap **Start pairing** and allow the camera.
   First time on the iPad: click **Open InkBridge on the iPad** on the laptop and scan that code with
   the iPad Camera app.
2. **Show the iPad's code to the webcam,** about 20–40 cm away. The laptop then shows a code.
3. **Turn the iPad around.** Tap **The laptop shows a code: scan it** and point the back camera at
   the laptop's code. It connects by itself.
4. **Draw.** The ink shows on the laptop. **Share a screen…** on the laptop shows a preview of that
   screen on the iPad, so you can see what you draw on. **Stop sharing** ends it, which saves power and
   network traffic.

If Teams is using the webcam, turn your camera off in Teams first. Both pages show the same four
steps with a "You are here" marker, and say plainly what went wrong if pairing fails.

**On the iPad while drawing:** a small corner control shows the connection dot and a menu with
**Clear ink**, **Show ink on iPad**, **Draw with finger**, **Full screen**, the connection details
and **Disconnect**. The iPad's own ink is off by default: as with a pen tablet, the ink is meant for
the laptop.

## Two ways to show the ink

| | Web only | With the helper |
|---|---|---|
| **What you run on the laptop** | The web page in Edge | `inkbridge-helper.exe`, which serves the same page |
| **Where the ink appears** | On the laptop page, over a preview of the screen you share | In any app: the Pencil drives the real Windows pointer as a pen (or a mouse) |
| **What you share in Teams** | The laptop page's window | Anything, including PowerPoint Live |
| **PowerPoint's own pen** | No | Yes, with **Pen** mode (not tested on real hardware yet) |
| **Install or admin rights** | None | None: one unsigned exe |

**Web only** is the quickest way in: nothing to download. Share a screen on the laptop page, then
share the laptop page's window in Teams. Viewers see the slide with your ink on it.

**The helper** ([helper/README.md](helper/README.md)) is a small Windows exe that needs no admin
rights and no installation. It serves the laptop page at `http://localhost:8787/` and turns each
Pencil point into Windows pen input with `InjectSyntheticPointerInput`, so PowerPoint's own pen works,
in a slide show or in Teams' PowerPoint Live. The page then shows a **Windows input** panel: pick the
monitor where PowerPoint runs, and **Pen**, **Mouse** or **Off**. With the helper, the laptop page doesn't draw
the ink or show the shared screen itself, since nobody needs them there: **Show ink on this page** and
**Also show it on this page** turn them back on. Get the exe from **Actions** →
**Build helper** → latest run → artifact `inkbridge-helper-windows`, or build it with
`cargo build --release` in `helper/`.

## Privacy and security

- **Nothing leaves your network.** The pages send nothing to any server, GitHub included: their
  Content Security Policy is `connect-src 'none'`. Fonts, icons and the QR libraries are served with
  the pages. There is no analytics and no account.
- **Direct and encrypted.** Ink and the screen preview travel over WebRTC (DTLS/SRTP) between the two
  devices, with no STUN or TURN server.
- **No inbound connection to the laptop.** Every connection starts from the laptop, or is the WebRTC
  link its own packets opened.
- **The helper listens only on `127.0.0.1`** and only its own page can send it input: a random code
  made fresh at each start, plus an origin check. The CSP is rewritten to allow that one local
  WebSocket and nothing else.
- **The diagnostics report has no IP addresses**, only the kinds of addresses used.

## Known bugs and limits

### The pointer is off when you share a window (helper mode): mitigated, not fully fixed

<p align="center">
  <img src="./assets/readme/bug-window-share.svg" width="100%" alt="Left: share the whole monitor you picked, and a touch on the iPad lands on the same spot on the monitor. Right: share one window, and the iPad shows only the window, but the touch is mapped onto the whole monitor, so the pointer lands somewhere else.">
</p>

The helper maps the iPad onto a *whole* monitor. Share one window, and the iPad shows that window
while your touch still lands on monitor coordinates. A browser page can't learn where a shared window
sits on screen, so window shares can't be mapped correctly.

What the laptop page does about it since v3.2:

- In helper mode, the share picker opens on whole monitors.
- When you share a monitor, the page picks the helper monitor with the same size for you, so
  sharing a different monitor from the one picked no longer puts the pointer off. If several
  monitors have that size, it asks you to pick.
- When you share a window anyway, a red note says the pointer will be off and to share the monitor.

Web only is not affected: the laptop page draws over the same picture it sends to the iPad.

### The line shows up away from the pointer when you share this page's own screen

On a laptop with one screen, sharing "the monitor you picked" also shares the laptop page itself. The
pointer lands in the right place, but the ink *this page* draws sits in its own small preview area.
So on that screen and on the iPad, the line appears shrunk and shifted, away from the pointer.

- **This is not a mapping error:** a web page can only draw inside its own window. With the helper,
  the ink is meant to come from the app under the pointer (PowerPoint's pen), so leave **Show ink on
  this page** off and keep the page behind PowerPoint.
- **Since v3.2** the laptop page says so when it looks like you shared its own screen. It can't be
  certain: it compares the shared size with the size of the screen it's on.
- **Line off inside the page's own preview: fixed in v3.2.** With **Also show it on this page** on,
  the line used to land away from the pointer even inside that preview, on a laptop with several
  monitors at the same scaling. Turning off the browser's low-latency canvas fixed it on that laptop.
  It's off by default now; `?lowlatency` at the end of the laptop page's address turns it back on.
  The page also rebuilds its ink canvas when Windows scaling changes, and **Copy report** has a
  "Laptop drawing area" line with the sizes that must agree, should an offset come back.

### Monitor numbers (helper mode): fixed in v3.2

The list used to say **Monitor 1**, **Monitor 2** in an order that didn't match Windows' Display
settings. It now names each monitor by where it sits next to the main one (**Main**, **Left**,
**Right**, **Above**, **Below**), and picking one moves the pointer to its middle so you can see
which screen it is.

### Other limits

- **The laptop page gives up** 25 s after the iPad starts connecting without success, the same as the
  iPad, or after 3 minutes if the iPad never read its code. Before v3.2 it waited indefinitely.
- **Full screen on the iPad can close mid-stroke.** Safari closes full screen on its own gestures
  (a swipe down, a pinch, its close button), and a hand resting on the glass can set them off. The
  page claims every touch on the drawing screen to make that less likely, and if it still happens,
  offers **Back to full screen** at the top. For no browser gestures at all, add InkBridge to the
  Home Screen and pair from there.
- **One cursor (helper):** the Pencil moves the Windows pointer. Don't use the mouse at the same
  time.
- **Apps running as administrator** can't receive the helper's input. Windows blocks that.
- **Teams holding the webcam** blocks the laptop's pairing camera. Turn your camera off in Teams
  first, or pair before the meeting.
- **Pair in a Safari tab.** Adding InkBridge to the iPad's Home Screen works, but camera access in
  Home Screen web apps has a history of iPadOS bugs.
- **Same network.** Both devices must reach each other directly on the local network. There is no
  relay.
- **No reconnecting yet.** After Wi-Fi drops or the laptop sleeps, pair again.

### Troubleshooting

- **The laptop doesn't read the iPad's code:** hold the iPad 20–40 cm from the webcam, screen
  brightness up, tilted to avoid glare. Keep Safari in front with the iPad unlocked.
- **An older version shows:** GitHub Pages caches files for about 10 minutes. Reload. The version is
  under **Details** on the laptop and under **Connection details** on the iPad.
- **Pairing fails:** both pages show **Try again**. **Details** has the full diagnostics, and
  **Copy report** on the laptop copies a report without IP addresses.

## Development

```text
testkit/   the web pages: start page, laptop page, iPad page (deployed to GitHub Pages)
helper/    the Windows helper exe (Rust); embeds the laptop page's files
e2e/       end-to-end test: pairs two Chromium pages with fake cameras
docs/      architecture, constraints and test results
```

The pages are plain JavaScript with no build step. To try a change, serve `testkit/` from any static
server on `localhost` (camera access needs a secure origin).

Run the end-to-end test. It pairs a laptop page and an iPad page, draws, and saves a screenshot of
every step:

```bash
node e2e/pair.mjs /tmp/inkbridge-shots
```

Options as environment variables: `PORTRAIT=1` (iPad portrait), `SHARE=0` (skip the screen share),
`HELPER=1` (a fake helper), `REAL_HELPER=http://localhost:8787/` (a running helper), `SCALE=2`
(sharper screenshots).

Test and build the helper:

```bash
cd helper && cargo test
```

```bash
cd helper && cargo build --release
```

The pen-logic tests run on any OS. `cargo test` also checks that every file the laptop page loads is
embedded in the exe: if you add or rename one, add it in `helper/src/main.rs`.

**CI:** pushes that touch `helper/**` or `testkit/**` run the helper tests and the Windows build.
Pushes to `main` that touch `testkit/**` deploy the pages to GitHub Pages.

## License and credits

[MIT](LICENSE).

Bundled with the pages, unmodified:
[jsQR](https://github.com/cozmo/jsQR) (Apache-2.0) and
[qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT), see
[testkit/vendor/README.md](testkit/vendor/README.md);
the Atkinson Hyperlegible Next font (SIL Open Font License, [testkit/fonts/OFL.txt](testkit/fonts/OFL.txt)).
Claude Code skills used to design the project are vendored in [.claude/skills](.claude/skills/README.md).
