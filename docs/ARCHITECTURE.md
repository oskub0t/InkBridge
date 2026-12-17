# InkBridge architecture

Status: **proposed**. Pending results from the [test kit](../spike/README.md).

## Goal

Draw with an Apple Pencil on an iPad and have the ink appear on a Windows laptop's screen in real
time, so it is visible when presenting (for example PowerPoint) in a Teams meeting.

## Constraints

- **No admin rights on the laptop.** Nothing may need installing system-wide or changing firewall rules.
- **Nothing to install on the iPad.** It runs in Safari, optionally added to the Home Screen.
- **Local only.** No cloud services, third-party relays or accounts. Traffic stays on the LAN.
- **Low latency.** Ink should appear on the PC with no noticeable delay. The iPad shows a preview so
  you can see where you draw. The preview may be low frame rate.
- **Small and fast.** One small portable exe, with minimal dependencies.
- **Open source, public repo.** No secrets, internal hostnames or credentials in the repository.

## Context

- The laptop has 2–3 monitors. Teams desktop is used.
- PowerPoint is shared in three ways, depending on the meeting:
  1. **Whole monitor:** an ink overlay on top of the monitor is captured by Teams. ✅
  2. **One window:** Teams captures only that window, so an overlay above it is *not* captured. A
     separate "compositor" window showing the captured PowerPoint plus the ink is shared instead. ✅
  3. **PowerPoint Live:** Teams renders the slides itself, so nothing drawn on the PC screen reaches
     viewers. The only route in is to inject real pen input into Teams' own PowerPoint Live inking.
     ⏳ This is a later mode.
- iPad and laptop are usually on the same network.

## Design

```
                 ┌──────────── Laptop: InkBridge.exe (Tauri) ────────────┐
iPad Safari ──1──▶ Tiny local web server: serves the iPad page and       │
   (web page,    │ handles the one-time connection setup (signaling)     │
   no install)   │                                                       │
      ◀────2────▶│ Direct encrypted WebRTC link on the LAN:              │
                 │   iPad → laptop: ink points, pen position, commands   │
                 │   laptop → iPad: low-fps preview of the target area   │
                 │                                                       │
                 │ Output modes:                                         │
                 │   • Overlay: see-through, click-through, topmost      │
                 │     window over one monitor (whole-monitor sharing)   │
                 │   • Compositor window: captured PowerPoint + ink,     │
                 │     shared as a window in Teams (window sharing)      │
                 │   • (later) Pen injection (PowerPoint Live)           │
                 └───────────────────────────────────────────────────────┘
```

### Laptop: Tauri 2

A browser cannot accept network connections, so a small native process is needed for "local only".
[Tauri](https://tauri.app/) uses Windows' built-in WebView2 (the Edge engine), so the exe stays at
about 5–10 MB, and the ink renderer is the same web code as on the iPad. It provides transparent,
click-through windows. Pen injection (`InjectSyntheticPointerInput`) is available to a normal user
process.

Rejected alternatives:
- **Electron:** bundles its own Chromium, so 100 MB or more.
- **.NET/WPF:** framework-dependent builds need a runtime installed with admin rights; self-contained
  builds are tens of MB.
- **Plain C++/Win32:** smallest, but much slower to develop.

### Transport: WebRTC on the LAN, host candidates only

- **Encrypted by design** (DTLS/SRTP), and video comes with hardware encoding and adaptive bitrate.
- **Unordered, no-retransmit data channel for ink:** a late point is useless, and one lost point
  doesn't hold back the points behind it.
- **Outgoing from both ends:** the link itself does not need an inbound firewall rule. ICE checks go
  out from both sides, so the firewall's normal rule for replies lets them through.
- **No STUN/TURN** (`iceServers: []`).
- **mDNS workaround:** browsers hide their LAN IP behind random `.local` names, and resolving those
  needs multicast, which office networks often block. The exe sees both devices' real IPs (the iPad's
  TCP connection gives both ends), so each side also adds a copy of the other's candidate with the
  real IP. This is verified in the test kit.

Only the first page load and the signaling WebSocket need an *inbound* TCP connection to the laptop.
Test 2 of the kit checks whether the firewall allows that without admin rights.

### iPad: plain TypeScript, no framework

- **Pointer Events** for the Pencil (pressure, tilt, coalesced events, hover on supported iPads).
- **Local ink is drawn immediately,** so the stroke never waits for the network. The preview video
  is only for orientation.
- **Letterboxed to the target's aspect ratio,** so coordinates map 1:1. They are normalized to
  0..1 (sent as uint16).
- **Wire format:** 10 bytes per point (`kind, seq, x, y, pressure`).

### Rendering: Canvas 2D

- **Ink:** pressure-varying strokes. In the real app, [perfect-freehand](https://github.com/steveruizok/perfect-freehand)
  (MIT, a few KB) for nicer outlines.
- **On the PC:** a low-latency canvas (`desynchronized: true`), drawn as each point arrives.

## Open questions

1. **Does the firewall allow inbound LAN connections without admin?** If not, the final app needs a
   different way to set up the connection, for example exchanging setup data via QR codes in both
   directions using the laptop webcam.
2. **HTTPS for the iPad page.** Some APIs only work in a secure context (`https`):
   - `getCoalescedEvents`: full Pencil sample rate. *Found while building the kit.*
   - Screen Wake Lock
   - A service worker, for an offline Home Screen app
   - WebCrypto

   Options:
   - **(a)** A per-install self-signed certificate. Safari shows a warning to click through, or the
     user installs a trust profile on the iPad once.
   - **(b)** Stay on `http`, accept the lower sample rate (test kit measures it), and authenticate
     signaling with a pure-JS HMAC.
3. **Signaling authentication.** In the test kit, signaling messages are plain text on the LAN. An
   attacker on the same network could swap the WebRTC fingerprints (man-in-the-middle). The real app
   must authenticate the SDP with the pairing key from the QR code.
4. **Code signing.** [SignPath Foundation](https://signpath.org/) offers free signing for open-source
   projects, which would avoid SmartScreen warnings.

## Roadmap

0. **Test kit** on the real laptop and networks (`spike/`). ← now
1. **MVP:** Tauri app with local server, QR pairing, overlay on one chosen monitor, Pencil ink with
   pressure, clear and undo.
2. **Preview to iPad,** compositor window mode, monitor and window picker.
3. **Polish:** fading ink (disappears after a few seconds), highlighter, colours, global hotkeys,
   code signing.
4. **Pen injection mode** for PowerPoint Live.
