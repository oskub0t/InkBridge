# InkBridge test kit v2 (web only)

Test kit v1 (`spike/`) showed that the work laptop blocks **all incoming connections** (a managed
firewall setting), so the laptop cannot host anything. v2 needs no server and no exe: both ends are
static web pages, and the devices pair by showing each other QR codes.

**Open it:** https://oskub0t.github.io/InkBridge/

## What it tests

1. **Laptop webcam:** can the browser use it (policy, or in use by Teams)?
2. **Direct WebRTC link without any server or incoming connection:** this is the main question. The
   laptop sends first, so the firewall should let the replies through.
3. **Pencil over HTTPS:** sample rate with `getCoalescedEvents`, which needs a secure page.
4. **Screen capture** policy and a low-fps preview on the iPad (optional).

## Run the test

1. **Laptop:** open the link above in Edge, click **I'm the laptop**, then **Start pairing**, and allow
   the webcam. A big code appears.
   - First time on the iPad: click **Show iPad page link** and scan it with the iPad Camera app, or just
     type the address.
2. **iPad:** open the link, tap **I'm the iPad**, then **Scan laptop code**, allow the camera, and point
   it at the big code.
3. **iPad:** it now shows its own code. Hold it up to the laptop webcam, about 20–40 cm away.
4. **iPad:** once connected, draw with the Pencil for about 20 seconds.
5. **Laptop (optional):** click **Share a window or screen** and pick PowerPoint.
6. **Laptop:** click **Copy report** and paste it in the chat. It contains no IP addresses.

Run it at home (VPN off and on) and at the office, if you can. If Teams is using the webcam, turn your
camera off in Teams first.

## How pairing works

A WebRTC session description is several kB, too much for a QR code. For a data-channel-only link, the
other side needs just the ICE username and password, the DTLS certificate fingerprint and the candidate
addresses, which pack into about 100 bytes. Each side rebuilds a standard description from that
(`lib.js`). The video preview is negotiated afterwards over the open link.

Because the codes travel from screen to camera, nobody on the network can tamper with them. The
encrypted link is authenticated by physical proximity.

## Privacy

- **No network requests:** the pages contain `connect-src 'none'`, so they cannot send anything to
  any server, including GitHub.
- **What GitHub Pages serves:** only these static files.
- **No addresses in the report:** it shows only the *kinds* of addresses used.
- **Third-party code:** vendored, unmodified QR libraries. See `vendor/README.md`.
