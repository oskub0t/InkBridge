# InkBridge architecture

Status: **proposed**. Test kit v1 is done; [test kit v2](../testkit/README.md) is pending.

## Goal

Draw with an Apple Pencil on an iPad and have the ink appear on a Windows laptop's screen in real
time, so it is visible when presenting (for example PowerPoint) in a Teams meeting.

## Constraints

- **No admin rights on the laptop.** Nothing may need installing system-wide or changing firewall rules.
- **Nothing to install on the iPad.** It runs in Safari, optionally added to the Home Screen.
- **Local only.** No cloud services, third-party relays or accounts at runtime. Ink and video stay on
  the LAN.
- **Low latency.** Ink should appear on the PC with no noticeable delay. The iPad shows a preview so
  you can see where you draw. The preview may be low frame rate.
- **Small and fast.** Minimal dependencies.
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

## Test results

| Test | Result |
|---|---|
| v1: an unsigned portable exe runs | ✅ yes |
| v1: the iPad can connect *into* the laptop | ❌ no. A managed firewall setting blocks all incoming connections, and the user cannot allow them |
| v2: webcam QR pairing works both ways (laptop read the iPad code 3.4 s after showing its own) | ✅ yes |
| v2: WebRTC link | ❌ the network path came up, then the encryption handshake stalled and the link failed. Edge and Safari both offered real IP addresses |
| v2.2: iPad offers first, cameras stay on until connected | ✅ connected in about 2.9 s, delay not noticeable in use |

Consequence: **nothing on the laptop may listen for connections.** Every connection must start from
the laptop, or be a WebRTC link, where the laptop's own outgoing packets let the replies in.

## Design

```
   iPad Safari (static page)                     Laptop: browser page or InkBridge.exe
   ─────────────────────────                     ─────────────────────────────────────
                     ◀── QR code on laptop screen, read by iPad camera ──
                     ── QR code on iPad screen, read by laptop webcam ──▶
                         (pairing: ~100 bytes each way, once per session)

                     ◀═══════ direct encrypted WebRTC link on the LAN ═══════▶
                       iPad → laptop: ink points, pen position, commands
                       laptop → iPad: low-fps preview of the target area

   Output modes on the laptop:
     • Compositor window: captured PowerPoint + ink, shared as a window in Teams.
       Works in a plain browser tab: nothing to install.
     • Overlay: see-through, click-through, topmost window over one monitor.
       Needs the exe (Tauri). The exe only makes outgoing connections, so no firewall prompt.
     • (later) Pen injection for PowerPoint Live. Needs the exe.
```

### Hosting: static files on GitHub Pages

The iPad needs a page to load, and the laptop cannot serve one. The pages are static files on GitHub
Pages from this repo, served over HTTPS. HTTPS unlocks full-rate Pencil input (`getCoalescedEvents`),
Screen Wake Lock, a service worker for offline use, and WebCrypto.

The pages declare `connect-src 'none'`, so they cannot send anything to any server. GitHub only
serves the code; no runtime data passes through it. After the first load, a service worker can keep
the iPad page working offline. The exe bundles its own copy of the pages.

### Pairing: QR codes in both directions

A WebRTC connection needs one exchange of setup data in each direction ("signaling"). With no server
and no incoming connections, the only channel from the iPad to the laptop is the laptop's webcam.

- **Compact codes:** only the fields a data-channel-only link needs are packed: ICE username and
  password, the DTLS fingerprint, the DTLS role and the candidate addresses. That is about 100 bytes,
  a small QR code that a webcam reads easily. Each side rebuilds a standard SDP from it.
- **Video later:** the preview video is negotiated afterwards over the open data channel.
- **Authenticated by proximity:** the codes travel screen-to-camera, so an attacker on the network
  cannot swap the fingerprints. The encrypted link is authenticated without any extra key.
- **Order: the iPad offers, the laptop answers.** The laptop's firewall drops unsolicited incoming
  packets, so the laptop should be the first to send. The iPad shows its code and stays silent; the
  laptop reads it and immediately starts sending, which opens its firewall for the iPad's replies.
  The laptop is then also the DTLS client.
- **Real addresses while the camera runs:** browsers reveal real LAN addresses instead of `.local`
  mDNS names to pages using the camera, and both sides use their camera during pairing anyway. That
  avoids depending on multicast, which office networks often block. mDNS names are still encoded as
  a fallback.

Fallback if the webcam is unavailable: an end-to-end encrypted signaling relay. It would see only
ciphertext, but it is an external service, so it would be opt-in only.

### Transport: WebRTC on the LAN, host candidates only

- **Encrypted by design** (DTLS/SRTP), and video comes with hardware encoding and adaptive bitrate.
- **Unordered, no-retransmit data channel for ink:** a late point is useless, and one lost point
  doesn't hold back the points behind it.
- **A reliable channel** for control messages and renegotiation.
- **No STUN/TURN** (`iceServers: []`).
- **Through the firewall:** ICE checks go out from both sides. The laptop's outgoing packets let the
  iPad's replies back in under the firewall's normal rule for replies, so no inbound rule is needed.
  Test kit v2 verifies this on the managed laptop.

### Laptop app: browser first, Tauri for the overlay

- **Compositor mode:** a plain Edge tab. It captures PowerPoint with `getDisplayMedia`, draws the ink
  over it, and that window is shared in Teams. With 2–3 monitors, the compositor sits on a monitor
  where it isn't covered.
- **Overlay mode and pen injection:** these need a native window. [Tauri](https://tauri.app/) uses
  WebView2, so the exe is about 5–10 MB and reuses the same web code. It opens no listening sockets.
  Test kit v1 showed that an unsigned exe can run.

### iPad: plain TypeScript, no framework

- **Pointer Events** for the Pencil (pressure, tilt, coalesced events, hover on supported iPads).
- **Local ink is drawn immediately,** so the stroke never waits for the network.
- **Letterboxed to the target's aspect ratio,** so coordinates map 1:1. They are normalized to
  0..1 (sent as uint16).
- **Wire format:** 10 bytes per point (`kind, seq, x, y, pressure`).

### Rendering: Canvas 2D

- **Ink:** pressure-varying strokes. In the real app, [perfect-freehand](https://github.com/steveruizok/perfect-freehand)
  (MIT, a few KB) for nicer outlines.
- **On the PC:** a low-latency canvas (`desynchronized: true`), drawn as each point arrives.

### Windows input: the helper exe

A web page can't move the Windows pointer, so a small native helper (`helper/`, about 0.5–0.8 MB) does
it.

- **Local only:** it listens on `127.0.0.1` only, so there is no firewall prompt.
- **Serves the laptop page itself,** so the page talks to the helper from the same origin and Edge
  shows no local network access prompt.
- **Pen input:** the page forwards each Pencil point unchanged over a local WebSocket. The helper
  injects pen input with `InjectSyntheticPointerInput`, which needs no admin rights; mouse input is the
  fallback.
- **Covers all three sharing modes:** injected pen input also works in Teams' PowerPoint Live, so this
  replaces the planned "pen injection mode". The single Tauri app remains the long-term packaging.

## Open questions

1. **Does WebRTC get through the managed firewall** with no inbound rule? (Test kit v2.)
2. **Is the laptop webcam usable from the browser?** Policy might block it, and Teams may be using
   it during a meeting; pairing before the meeting avoids the second problem. (Test kit v2.)
3. **QR decoder size.** The test kit uses jsQR (~250 KB unminified). The real app could use a smaller
   decoder, or the `BarcodeDetector` API where available (not in Edge on Windows today).
4. **Reconnecting** after Wi-Fi drops or sleep without re-pairing. Possible with stored certificates,
   but the iPad's address and port change, so some re-pairing is likely.
5. **Code signing for the exe.** [SignPath Foundation](https://signpath.org/) offers free signing for
   open-source projects.

## Roadmap

0. **Test kits.** v1 is done (removed; in the git history); v2 is now (`testkit/`).
1. **MVP (web only):** iPad page and laptop compositor page, QR pairing, Pencil ink with pressure,
   clear and undo, preview on the iPad. ✅ working (`testkit/`); v3 is the redesigned guided UI with an
   iPad full-screen drawing mode.
   Next: **helper exe for Windows pen input** (`helper/`). ← now
2. **Tauri exe:** overlay mode on a chosen monitor, global hotkeys.
3. **Polish:** fading ink (disappears after a few seconds), highlighter, colours, offline iPad app,
   code signing.
4. **Pen injection mode** for PowerPoint Live.
