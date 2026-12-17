# Handover: make the README beautiful and comprehensive

Written 2026-12-17 at the end of the UI redesign session, for a fresh session. Delete this file in
the commit that finishes the task.

## The task (owner's words)

> Let's use it [the beautify-github-readme skill] to make the read-me beautiful and comprehensive.
> Let's also add known bugs (when sharing a window, the pointer is off. As the iPad is expecting a
> full screen)

## Start here

1. The work branch for this handover is `claude/exciting-euler-8fh1zt`. It holds the vendored skill
   and this file. `main` already has the UI redesign (commit `4d4ec04`), but not the skill. If your
   session starts on `main` or a new branch, get both with
   `git fetch origin claude/exciting-euler-8fh1zt && git merge FETCH_HEAD`.
2. Invoke the skill: `/beautify-github-readme` (vendored at `.claude/skills/beautify-github-readme/`,
   MIT, upstream `oil-oil/beautify-github-readme` at `ef7d9da`). Read its `SKILL.md` and the
   references it names before designing.
3. Read `README.md` (13 lines today), `PRODUCT.md`, `docs/ARCHITECTURE.md`, `testkit/README.md`,
   `helper/README.md`, and this file.

## How the skill's gates apply here

- **Mode: README mode.** The owner asked for the whole README ("beautiful and comprehensive"), so do
  not ask the README-vs-assets question.
- **Hero: pure SVG.** Hybrid composition needs image generation, which these cloud sessions don't
  have, so there is no real choice to offer. Say so in one line rather than asking.
- **Motion: static.** GIF is opt-in in the skill and nobody asked. Don't make one unasked.
- **Attribution / showcase offer:** only after the owner approves the finished README, once, as the
  skill describes. Never add a backlink or open an upstream PR unasked.
- **Hand-off:** show rendered previews before committing. Commit and push to your session's branch;
  the owner merges to `main`. No PR unless asked.

## Hard constraints (from the owner, all sessions)

- **Public repository: no personal or company details.** No names, emails, employer, internal hosts,
  or real meeting content in text or images.
- **Self-contained:** no external servers, CDNs, remote fonts, badges from shields.io or similar
  services, or analytics. README images are local files under `assets/readme/` (the skill's
  default), SVG with system fonts only. GitHub renders them; Pages only deploys `testkit/`, so the
  assets don't affect the app.
- **Don't invent proof.** No adoption numbers, testimonials, or benchmarks. The only field results are
  in `docs/ARCHITECTURE.md` (connected in about 2.9 s on the managed laptop; delay not noticeable).
- **Don't change the app** for this task (protocol, pages, helper). A README-only task. If you touch
  `testkit/**`, Pages redeploys and the helper re-embeds the files (see below).

## What InkBridge is (for the copy)

Use an iPad and Apple Pencil as a drawing tablet for a locked-down Windows work laptop, to annotate
slides live while presenting (for example in Teams). No admin rights, nothing installed on the iPad,
no server, no cloud, no inbound connection to the laptop.

- **Pairing:** the two pages show each other QR codes. The iPad shows its code, the laptop webcam
  reads it, the laptop shows its answer, the iPad back camera reads it. The devices then talk
  directly over an encrypted WebRTC link on the local network. Why this order: the laptop's firewall
  drops unrequested inbound packets; the laptop sends first so the firewall lets the iPad's replies
  in. Details in `testkit/README.md` ("Why this order", "How pairing works").
- **Two ways to show ink:**
  1. **Web only:** the laptop page draws the ink over a shared screen preview; share that page
     window in Teams.
  2. **With the helper** (`helper/`, an unsigned Windows exe, no admin rights): the Pencil drives the
     real Windows pointer as a pen (or a mouse), so PowerPoint's own pen works, including PowerPoint
     Live in Teams. Monitor and Pen/Mouse/Off controls appear on the laptop page only then.
- **iPad drawing mode:** a corner control with the connection dot and a menu (clear ink, show ink on
  iPad, draw with finger, full screen, connection details, disconnect). The iPad's own ink is off by
  default, as with a pen tablet. Full screen uses the Fullscreen API; Add to Home Screen also works.
- **Privacy:** CSP `connect-src 'none'` on the pages (the helper rewrites it to allow only its own
  local WebSocket). Fonts and icons are served with the pages. The diagnostics report has no IP
  addresses.
- **Live:** https://oskub0t.github.io/InkBridge/ (start page asks laptop or iPad).
- **Licence:** MIT (`LICENSE`). Vendored: jsQR and a QR generator (`testkit/vendor/README.md`),
  Atkinson Hyperlegible Next (OFL, `testkit/fonts/OFL.txt`), the two Claude Code skills
  (`.claude/skills/README.md`).

## Known bugs and limits (put these in the README)

1. **Sharing a window puts the pointer off (helper mode). Reported by the owner.**
   - Cause: the helper maps the Pencil onto the *whole* monitor picked under Windows input
     (`helper/src/main.rs`), but once a preview is shared the iPad's drawing area takes the shape and
     content of the *shared video* (`testkit/pad.js`: the `#video` resize handler sets `aspect`,
     which overrides the monitor `aspect` the laptop sent). Share a window and the iPad shows the
     window, while the touch lands on monitor coordinates. Same if you share a different monitor
     than the one selected.
   - Workaround: in helper mode, share the **whole monitor** you selected under Windows input
     (`helper/README.md` step 4 already says "pick that same monitor").
   - Web-only mode is not affected: the laptop page draws over the same video it sends.
   - Possible fixes, not for this task (note them as such, or leave out): check
     `track.getSettings().displaySurface` in `host.js` and warn when it isn't `monitor` while the
     helper is active; or ask `getDisplayMedia` for `displaySurface: 'monitor'`.
2. **The laptop page waits indefinitely** if the link never forms; the iPad gives up after 25 s and
   shows the failure card. Not a bug as such, but worth a line under troubleshooting.
3. **One cursor:** the Pencil moves the Windows pointer; don't use the mouse at the same time
   (`helper/README.md`).
4. **Camera in Home Screen web apps** has a history of iPadOS bugs; pair in a Safari tab
   (`testkit/README.md`).
5. **Teams holding the webcam** blocks the laptop's pairing camera; turn the camera off in Teams first.

**Check with the owner:** `helper/README.md` still says "Untested on real hardware: this version has
not run on real Windows yet." The owner's bug report (the pointer is off when sharing a window) means
they *have* run the helper on real Windows. Ask how it went (does Pen mode work in PowerPoint? did
security software block it?) before writing the README's status line, and update that line in
`helper/README.md` too.

## Real proof you can use

`e2e/pair.mjs` pairs two Chromium pages and saves real screenshots of every step at iPad
(1180×820) and laptop (1440×900) sizes:

```bash
SCALE=2 node e2e/pair.mjs /tmp/shots
HELPER=1 SHARE=0 SCALE=2 node e2e/pair.mjs /tmp/shots-helper
PORTRAIT=1 SHARE=0 SCALE=2 node e2e/pair.mjs /tmp/shots-portrait
```

Files are `host-1..7-*.png` and `pad-1..10-*.png` (offer, scan, connected, drawn, menu, shared slide,
details, confirm, disconnected). The shared "Q3 roadmap" slide is a fake canvas from
`e2e/fakemedia.js`, which is fine to show but label it as a demo. Optimise any PNG you commit
(they are 300–600 KB at SCALE=2; crop or use SCALE=1 where it reads well).

Chromium and Playwright are preinstalled in the cloud container; `require('playwright')` works.
`e2e/pair.mjs` loads it with `createRequire`.

## Visual identity to reuse (from the UI redesign)

The pages use a "wayfinding" look: pairing as signage with a shared route. Reuse it so the README
looks native to the project (the skill's main quality bar):

- Sign blue: `#081a31` (deepest), `#0b2340`, `#123058`, `#1d4373`, light `#9db6d6`, `#dce7f5`.
- Signal yellow `#ffcd00`: only for "you are here" and the primary action.
- Go green `#3ccf7f`, stop red `#ff6b5e`; paper white for QR codes; graphite `#121417` stage.
- Ink colour: `#ff3b6b` (`testkit/lib.js`, `Ink`).
- Mark: a yellow ink stroke bridging two white dots on `#0b2340` (`testkit/icons/icon-512.png`).
- Pictograms: 24-grid, 2 px stroke (`testkit/icons.js`): iPad, laptop, webcam, arrow, check, pen.
- Font on the pages: Atkinson Hyperlegible Next. **In README SVGs use system fonts** (the skill's
  rule; GitHub strips web fonts in SVG).
- A natural project-native hero motif: the four-stop route (Start on both, show the iPad's code to
  the webcam, turn the iPad around, draw), or the two QR codes crossing between the devices.
- Design brief and direction: `.impeccable/surfaces/testkit-host-html.md`; product context:
  `PRODUCT.md`.

## Suggested README outline (the skill's default order, adapted)

1. Hero (SVG): name, plain value line, the pairing route or devices motif.
2. Proof: screenshots (iPad drawing over a shared slide; laptop panel).
3. What it is, and who it's for (locked-down work laptop, no admin rights).
4. How it works: the four-step pairing and why the order beats the firewall; diagram as SVG.
5. Quick start: open the link on both devices; the helper as an optional step.
6. Web only vs helper: a short comparison.
7. Privacy and security.
8. Known bugs and limits (above), troubleshooting.
9. Development: repo layout, `node e2e/pair.mjs`, `cargo test` in `helper/`, Pages deploy.
10. Licence and third-party credits.

Keep commands, links and details in Markdown, not in images. Check the result at 900 px and 360 px,
and in GitHub's light and dark themes. Run
`python3 .claude/skills/beautify-github-readme/scripts/audit_readme.py README.md`.

## Repo facts that may bite

- `helper/src/main.rs` embeds `testkit/` files with `include_bytes!` and rewrites `host.html`.
  `cargo test` (in `helper/`) checks every file the laptop page loads is embedded. CI
  (`.github/workflows/helper.yml`) runs that test plus the Windows build on pushes touching
  `helper/**` or `testkit/**`.
- `.github/workflows/pages.yml` deploys `testkit/` on pushes to `main` that touch `testkit/**`. It
  also still lists the old branch `claude/focused-cerf-79na8c` (stale; the owner knows). A README-only
  change does not redeploy Pages.
- If a Pages deploy fails with "Fetching artifact metadata failed", don't re-run the same run
  (deploy-pages then finds two artifacts); start a fresh run with `workflow_dispatch`.
- Docs style in this repo: short sentences, plain words, bold step labels, no marketing tone.
