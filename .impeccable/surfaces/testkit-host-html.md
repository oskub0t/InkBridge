---
version: 1
slug: "testkit-host-html"
primary_target: "testkit/host.html"
related_targets: ["testkit/pad.html","testkit/index.html"]
---

# Surface brief: InkBridge pairing flow, laptop page, iPad page

Scope: testkit/index.html (role picker), testkit/host.html (laptop), testkit/pad.html (iPad), shared style.css.
Mode: operate. Audience and constraints: PRODUCT.md.
Job: pair two devices by camera in under a minute, then draw with nothing in the way.

Confirmed answers (2026-12-17):
- Direction: Wayfinding.
- Camera-free pairing: not now (typed-code fallback analysed; a PIN needs a server).
- The laptop page is never shared in Teams: no stage-only mode.
- iPad local ink is hidden by default (PowerPoint draws the ink on the laptop); a switch shows it.

## Direction contract

THESIS: Pairing is wayfinding. Two devices are guided by one shared route of stops, each screen telling you what to point at what, readable at arm's length. Refuses the category default: a dark debug panel with a stepper and logs.

OWN-WORLD: Sign-panel blue (#0e2a47 family) for rails, bands and pairing screens; white type; signal yellow (#ffcd00) with black text only for "you are here" and the one primary action; green/red only for link state; paper white for every QR; graphite drawing stage. Atkinson Hyperlegible Next, big step headlines, tabular numbers. Pictograms: one 2px rounded stroke family (iPad, laptop, webcam, code, arrow).

STORY: The presenter opens each device, taps Start, holds the iPad to the webcam, turns it to the laptop's code, sees Connected on both, and draws. Failure says why and offers Try again; Details keeps every diagnostic.

FIRST VIEWPORT: Laptop: 360px blue rail with wordmark, the vertical route (current stop yellow, instruction under it), Details at the foot; the stage is the pairing surface (welcome + Start, then a large mirrored viewfinder with a yellow frame, then the answer code on white). iPad: full-screen blue pairing screen, horizontal route band on top, centred headline and pictogram, 56px yellow Start.

FORM: seed: 73171447f6df76c5, degraded roll (no challengers), grounded candidate 3 of 7 (airport and rail wayfinding signage). Signature move: the shared pairing route with "You are here" on each device.

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
