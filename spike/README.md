# InkBridge test kit v1 (local server)

> **Superseded by [test kit v2](../testkit/README.md).** Result on the work laptop: the exe runs, but
> a managed firewall setting blocks all incoming connections, so the iPad cannot reach it. Kept for
> reference and for testing other machines.

A throwaway feasibility test, to run before the real app is built. It answers three questions on
the actual work laptop and network:

1. **Does an unsigned portable exe run?** (SmartScreen, AppLocker, antivirus)
2. **Can the iPad reach a port on the laptop?** (Windows firewall without admin rights, VPN, Wi-Fi client isolation)
3. **Does a direct WebRTC link come up between iPad Safari and the laptop browser, and how fast is it?**

It also measures Pencil input rate and pressure, ink packet loss and round-trip times. Optionally it
tests whether screen capture is allowed and streams a low-fps preview to the iPad.

Everything stays on the local network. There are no STUN, TURN or cloud servers. The exe serves two
pages and passes connection setup messages between them.

## Get the exe

GitHub → **Actions** → **Build test kit** → latest run → download the artifact
`inkbridge-test-kit-windows` (a zip containing `inkbridge-spike.exe`, about 0.5 MB).

Or build it yourself with Rust: `cargo build --release` in this folder.

## Run the test

Do this once in each place you would use the tool, for example **at home with the VPN off**, **at home
with the VPN on**, and **at the office**.

1. **Laptop:** unzip and double-click `inkbridge-spike.exe`.
   - If SmartScreen says *"Windows protected your PC"*, the choice is **More info → Run anyway**.
     If your IT rules forbid running unapproved software, don't override it. Write down that it was
     blocked: that is the answer to test 1.
   - If Windows Firewall asks whether to allow network access, note **exactly** what it shows (whether
     the Allow button needs an admin password), then close it. This is the core of test 2.
   - A console window opens and the laptop page opens in your browser (`http://localhost:8787/host`).
2. **iPad:** scan the QR code on the laptop page with the Camera app. If the laptop lists several
   networks (for example Wi-Fi and VPN), use the one the iPad is on.
3. **iPad:** draw on the page with the Pencil for about 20 seconds. Ink should appear on the laptop page.
4. **Laptop (optional):** click **Share a window or screen** and pick, for example, PowerPoint. The
   iPad should show a preview. Don't pick the browser window itself.
5. **Laptop:** click **Copy report** and paste the report into the chat. It contains no IP addresses.

To run on a different port: `inkbridge-spike.exe --port 9000`.

## Reading the results

| Report line | Good | What a bad result means |
|---|---|---|
| 2. iPad reached laptop | `yes` | The firewall, VPN or network blocks incoming connections. The final app would need another way to connect the two devices. |
| 3. WebRTC state | `connected` | `failed` with test 2 passing: the network passes TCP but not UDP between devices. |
| Data channel round trip | under 10 ms median | Wi-Fi congestion or power saving. Half of the round trip is the delay from Pencil to the PC. |
| Ink loss | under 1 % | Busy Wi-Fi. The final app could resend lost points. |
| Pencil points/s | 120 or more | Under plain http the iPad may give fewer samples. See "secure context". |
| Screen capture | `allowed` | `failed: NotAllowedError` without cancelling the dialog means a policy blocks it. |

## Security notes

- The pairing code in the QR is random for each run. It is kept in the URL fragment (`#k=`), so the
  browser never sends it over the network. Without it, the server refuses connections.
- The laptop page and its QR codes are only served to the laptop itself.
- The test pages use plain `http` on the LAN. The ink and video link is still encrypted, because
  WebRTC always encrypts (DTLS/SRTP). The connection setup messages are not; this is acceptable for
  a test kit but not for the final app (see `docs/ARCHITECTURE.md`).
- Close the console window to stop the server.
