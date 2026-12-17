# InkBridge helper (Windows)

Lets the Apple Pencil drive real Windows input, so you can draw with PowerPoint's own pen, in a slide
show, in Teams' PowerPoint Live, or in any other app.

It is a single small exe. It needs no admin rights and no installation.

## How it works

```
iPad (GitHub Pages page) ══ direct WebRTC link ══▶ laptop page (served by the helper)
                                                     │ local WebSocket, 127.0.0.1 only
                                                     ▼
                                           inkbridge-helper.exe ──▶ Windows pen / mouse input
```

- **Serves the laptop page.** It is InkBridge's laptop page, embedded in the exe, at
  `http://localhost:8787/`. Pairing and the WebRTC link work exactly as on the web page.
- **Pen mode (default):** `InjectSyntheticPointerInput` creates a virtual pen, so apps see a real pen with
  pressure, as with a Surface Pen. On iPads with Pencil hover, the Windows pointer follows the Pencil
  before it touches the screen.
- **Mouse mode:** the fallback for apps that ignore pen input. It presses the left button while the Pencil
  touches.
- **Target monitor:** the iPad maps to one monitor that you pick, and its drawing area takes that
  monitor's shape. For accurate aim, share that same monitor as the iPad preview.

## Security

- **Local only:** it listens on `127.0.0.1`, so no other machine can connect, and Windows Firewall is not
  involved.
- **Only its own page can send input:** that page must present a random code made fresh at each start,
  and the request's origin must be the helper's own `localhost` page. Other websites can't fake that origin.
- **Pages only under a localhost name:** other hostnames get a 403, which blocks DNS-rebinding tricks.
- **No stuck pen:** if the laptop page closes mid-stroke, the pen is lifted.
- **What it cannot do:** inject into apps running as administrator. Windows blocks that.

## Get it

GitHub → **Actions** → **Build helper** → latest run → artifact `inkbridge-helper-windows`.
Or build it yourself: `cargo build --release` in this folder.

## Use it

1. Run `inkbridge-helper.exe`. The laptop page opens in your browser.
2. Pair the iPad as on the web page (see `testkit/README.md`). The iPad page is at https://oskub0t.github.io/InkBridge/.
3. Under **Windows input**, pick the monitor where PowerPoint runs, and keep **Pen** selected. The
   numbers may not match Windows' Display settings: draw a short stroke to check which screen it is.
4. Optional: **Share a screen…** → pick that same monitor, so the iPad shows what you draw on.
5. Draw. In PowerPoint, choose a pen in the slide show, or on the **Draw** tab.

`--port 9000` picks another port. Close the console window to stop.

## Known limits (first version)

- **One cursor:** the Pencil moves the Windows pointer. Don't use the mouse at the same time.
- **Whole monitor only:** the iPad maps to a whole monitor, not to a single window. The laptop page
  matches a shared monitor to the list by its size and warns when a window is shared.
- **Monitors are named by position** (Main, Left, Right, Above, Below), not by Windows' numbers.
  Picking one moves the pointer to its middle.
- **Pen mode not tested on real hardware yet:** the helper works on real Windows with finger drawing
  on the iPad. Pen mode, the Apple Pencil and PowerPoint's pen are still to be tried. Corporate
  security software might block synthetic pen input.
