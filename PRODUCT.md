# Product

<!-- impeccable:product-schema 1 -->

> Status: drafted from the owner's brief and the repository docs (README, docs/ARCHITECTURE.md,
> testkit/README.md, helper/README.md), confirmed by the owner.

## Platform

web

## Users

One presenter at a time: an office worker who presents PowerPoint in Teams meetings from a
locked-down Windows work laptop, and owns an iPad with an Apple Pencil. They set InkBridge up a few
minutes before a meeting, or in a hurry during one, often with the meeting already on screen. During
pairing they hold the iPad up to the laptop webcam, then turn it around to the laptop screen. While
presenting, their attention is on the audience and the slide, not on InkBridge.

Secondary: the developer (the repository owner) testing on real hardware, who needs the connection
diagnostics when pairing fails.

## Product Purpose

Use the iPad and Apple Pencil as a drawing tablet for the Windows laptop, so the presenter can draw
over slides live and viewers see the ink. Success: pairing takes well under a minute without reading
instructions twice, and the ink feels immediate.

## Positioning

Works where other tablet apps can't: no admin rights, nothing installed on the iPad, no server, no
cloud, no inbound connection to the laptop. The two devices pair by showing QR codes to each other's
cameras and then talk directly over an encrypted WebRTC link on the LAN.

## Operating Context

- iPad page: Safari (optionally added to the Home Screen), landscape or portrait, held up to a
  webcam during pairing, then laid flat for drawing. Used next to the laptop.
- Laptop page: Edge on Windows, a browser tab (GitHub Pages), or served by the optional helper exe at
  `http://localhost:8787/`. Often on a 2–3 monitor setup, next to Teams and PowerPoint.
- Sharing modes: whole monitor, one window (the laptop page itself is shared as a compositor), or
  PowerPoint Live (only reachable through the helper's injected pen input).

## Capabilities and Constraints

- Pairing order is fixed and proven on real hardware: the iPad shows its code first, the laptop
  webcam reads it, the laptop shows its answer, the iPad back camera reads it, the cameras stay on
  until connected. The look and copy may change; the protocol may not.
- Latency is the top priority: coalesced pointer events, the unordered ink data channel and the
  desynchronized canvas stay; nothing is added to the pointer path.
- Pages are self-contained: no external servers, CDNs, fonts or analytics; CSP `connect-src 'none'`
  (the helper rewrites it to allow its local WebSocket only). Vendored assets must be small and
  licensed.
- Wire formats stay: 10-byte ink packets, `ctl` JSON messages, the helper's WebSocket and config
  messages.
- The helper embeds the laptop page's files at build time (`include_bytes!`) and rewrites host.html;
  file changes must keep `cargo test` and the Windows build passing.
- Helper controls (target monitor; pen, mouse or off) appear only when the helper serves the page.
- The iPad is the drawing surface, not the display: the ink shows on the laptop side (the laptop
  page, or PowerPoint's pen through the helper), as with a pen tablet. The iPad's own ink is off by
  default, with a switch to show it.
- Diagnostics (path, ICE/DTLS details, timeline, report) stay available behind a details toggle.
- Terminology: "laptop", "iPad", "Pencil", "pair", "code". The UI is becoming the real app; drop the
  "test kit" framing in the UI.

## Brand Commitments

Name: InkBridge. The mark (a yellow ink stroke bridging two dots) lives in testkit/icons. Public repository: no personal or company details.

## Evidence on Hand

Field results in docs/ARCHITECTURE.md (connected in about 2.9 s on the managed laptop, delay not
noticeable). No testimonials, users or metrics beyond that; do not invent any.

## Product Principles

1. The ink is the product: nothing gets between the Pencil and the stroke.
2. Point, don't read: pairing says what to hold up to what, one step at a time.
3. Quiet while presenting: chrome recedes during drawing and never appears on a shared screen
   uninvited.
4. Local and honest: say plainly that nothing leaves the network, and say plainly when it failed.

## Accessibility & Inclusion

No formal standard set. Large touch targets on the iPad; readable status text at arm's length during
pairing; colour never the only signal of state.
