import {
  $, queue, RTC_CONFIG, waitForCandidates, packDescription, unpackDescription, candidateKinds, candidatesOf,
  drawQR, startScanner, describePath, diagnose, linkInfo, failureCause, Timeline, ms, decodePoint, fit, Ink, VERSION,
} from './lib.js';
import { installIcons } from './icons.js';

installIcons();

// Set when this page is served by the InkBridge helper exe (Windows pen/mouse input).
const HELPER = window.INKBRIDGE_HELPER || null;
const padUrl = HELPER ? HELPER.padUrl : new URL('pad.html', location.href).href;
$('#version').textContent = `v${VERSION}${HELPER ? ` · helper ${HELPER.version}` : ''}`;

// The low-latency ("desynchronized") canvas can skip the browser's compositor. It saves at most one
// frame, the network delay is far bigger, and on some PCs it is suspected of drawing in the wrong
// place, so it is off unless the address ends in ?lowlatency.
const lowLatency = new URLSearchParams(location.search).has('lowlatency');
const ink = new Ink($('#canvas'), { lowLatency });

// What this page itself shows: the ink and the shared screen. Web only: this page is what viewers
// see, so both start on. With the helper, the app under the pointer draws the ink and nobody needs
// the picture here, so both start off, which also saves drawing and video decoding on the laptop.
// Remembered separately for each.
const prefKey = (k) => `ib.${k}.${HELPER ? 'helper' : 'web'}`;
const pref = (k) => { try { const v = localStorage.getItem(prefKey(k)); return v === null ? !HELPER : v === '1'; } catch { return !HELPER; } };
const save = (k, v) => { try { localStorage.setItem(prefKey(k), v ? '1' : '0'); } catch { /* private mode */ } };
let pageInk = pref('pageInk'), pagePreview = pref('pagePreview');
$('#pageInk').checked = pageInk;
$('#pagePreview').checked = pagePreview;
const inkHint = () => {
  $('#inkHint').textContent = HELPER
    ? (pageInk ? 'Drawn here as a small copy of the monitor, not under the pointer. The app under the pointer draws the real ink.' : 'The app under the pointer draws the ink.')
    : (pageInk ? 'Viewers see this ink when you share this window.' : 'Off: nothing you draw shows on this page.');
};
inkHint();
$('#pageInk').onchange = (e) => {
  pageInk = e.target.checked;
  save('pageInk', pageInk);
  if (!pageInk) ink.clear();
  inkHint();
  if (sharing()) checkShare();
};
let aspect = 16 / 9;
const layout = () => { fit($('#surface'), $('#stage'), aspect); ink.resize(); };
// Follow the stage itself, not only the window, and at most once a frame: a window drag fires many
// resizes, and each one redraws every stroke.
let layoutQueued = false;
const sizes = new ResizeObserver(() => {
  if (layoutQueued) return;
  layoutQueued = true;
  requestAnimationFrame(() => { layoutQueued = false; layout(); });
});
sizes.observe($('#stage'));
// Moving the window to a monitor with other Windows scaling changes the canvas's size in device
// pixels, often without any resize. The ink canvas must then be rebuilt: one whose pixels don't
// match the screen is scaled on the way out, and a low-latency canvas may skip that scaling, which
// puts the ink in the wrong place.
try { sizes.observe($('#canvas'), { box: 'device-pixel-content-box' }); } catch { /* older browser */ }
(function watchPixelRatio() { // the same news by another route, for browsers without the above
  matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { layout(); watchPixelRatio(); }, { once: true });
})();
layout();

const tl = new Timeline();
let st, pc = null, ctl = null, cam = null, answered = false, initialDone = false, stream = null;
const q = queue();

function freshState() {
  st = {
    webcam: 'not tested', camDuringGather: false, localKinds: '-', remoteKinds: '-', scanSec: NaN,
    rtc: 'not started', scannedAt: 0, connectMs: NaN, path: '-', lastPath: '-', diag: '-', answerSetup: '-', inkCount: 0, inkRate: 0,
    capture: st?.capture || 'not tested', captureInfo: st?.captureInfo || '', pad: null, shownAt: 0, ipadSeenAt: 0,
  };
}
freshState();

// ---- Views ------------------------------------------------------------------------------
// The stage shows what the current step needs (welcome, webcam, our code, a failure); the rail
// shows the route of pairing steps, then the connected controls.

const PANES = ['pWelcome', 'pScan', 'pAnswer', 'pFail', 'pLink'];
let view = 'welcome', tipTimer = 0;

function show(pane) {
  for (const p of PANES) $(`#${p}`).hidden = p !== pane;
  document.body.classList.toggle('answering', pane === 'pAnswer');
}

/** Marks the route: stops before `at` done, `at` current (or failed). */
function route(at, failed = false) {
  const stops = [...document.querySelectorAll('#route li')];
  const i = stops.findIndex((li) => li.dataset.stop === at);
  stops.forEach((li, k) => {
    li.className = k < i ? 'done' : k === i ? (failed ? 'bad' : 'now') : '';
    li.querySelector('.stop use').setAttribute('href', k === i && failed ? '#i-cross' : '#i-check');
    if (k === i) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
  });
}

function setView(v) {
  view = v;
  clearTimeout(tipTimer);
  $('#pairPanel').hidden = v === 'live' || v === 'lost';
  $('#livePanel').hidden = !(v === 'live' || v === 'lost');
  if (v === 'welcome') { show('pWelcome'); route('start'); }
  if (v === 'scan') {
    show('pScan'); route('show');
    $('#tips').hidden = true;
    tipTimer = setTimeout(() => { $('#tips').hidden = false; }, 8000);
  }
  if (v === 'answer') { show('pAnswer'); route('turn'); }
  if (v === 'fail') { show('pFail'); }
  if (v === 'live') {
    show(null);
    $('#dot').className = 'dot go';
    $('#statusText').textContent = 'Connected to the iPad';
    $('#statusSub').textContent = 'Draw with the Pencil.';
    $('#lostActions').hidden = true;
    $('#again').hidden = false;
  }
  if (v === 'lost') {
    show(null);
    $('#dot').className = 'dot stop';
    $('#statusText').textContent = 'iPad disconnected';
    $('#statusSub').textContent = 'The ink stays on screen. Pair again to keep drawing.';
    $('#lostActions').hidden = false;
    $('#again').hidden = true;
  }
}

function toast(text) {
  $('#toastText').textContent = text;
  $('#toast').classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => $('#toast').classList.remove('show'), 2200);
}

function fail(title, text, tips) {
  $('#failTitle').textContent = title;
  $('#failText').textContent = text;
  $('#failTips').replaceChildren(...tips.map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
  setView('fail');
}

const stopCamera = () => { if (cam) cam.stop(); cam = null; };

$('#link').onclick = () => {
  drawQR($('#linkqr'), padUrl);
  $('#padUrl').textContent = padUrl;
  show('pLink');
};
$('#linkDone').onclick = () => setView('welcome');
$('#start').onclick = () => q(startPairing);
$('#retry').onclick = () => q(startPairing);
$('#restart').onclick = () => q(startPairing);
$('#cancel').onclick = () => { reset(); setView('welcome'); };
$('#again').onclick = () => q(startPairing);
$('#again2').onclick = () => q(startPairing);

function reset() {
  stopCamera();
  if (pc) pc.close();
  pc = ctl = null;
  answered = initialDone = false;
  freshState();
  $('#share').disabled = true;
}

// Pairing order matters behind a firewall that drops unsolicited incoming packets:
// the iPad shows its code first and sends nothing until it has our answer. We read it, answer,
// and start sending to the iPad at once, which opens the firewall for its replies. By the time
// the iPad has read our answer, the path is already open.
async function startPairing() {
  reset();
  setView('scan');
  try {
    cam = await startScanner($('#cam'), onScan, 'user');
    st.webcam = 'allowed';
    st.rtc = 'waiting for the iPad code';
    st.shownAt = performance.now();
  } catch (e) {
    st.webcam = `failed: ${e.name}`;
    route('show', true);
    const tips = {
      NotAllowedError: ['Click the camera icon in the address bar and allow the webcam for this page.', 'If your organisation blocks the webcam in the browser, pairing cannot work on this laptop yet.'],
      NotReadableError: ['Another app is using the webcam. In Teams, turn your camera off, then try again.', 'Close other apps that use the camera.'],
      NotFoundError: ['No webcam was found. Plug one in or open the laptop lid, then try again.'],
    }[e.name] || ['Check that a webcam is connected and allowed for this page.'];
    fail('The webcam isn\'t available', `The browser said: ${e.name}. Pairing reads the iPad's code with the webcam.`, tips);
    $('#failBoth').hidden = true;
  }
  render();
}

function onScan(text) {
  if (answered || pc) return;
  let d = null;
  try { d = unpackDescription(text); } catch { /* not ours or damaged; keep scanning */ }
  if (!d || d.type !== 'offer') return;
  answered = true;
  // Stop decoding but keep the camera on while gathering and until connected: browsers reveal
  // real LAN addresses only to pages using the camera.
  cam && cam.stopReading();
  q(async () => {
    st.scanSec = (performance.now() - st.shownAt) / 1000;
    st.remoteKinds = candidateKinds(d.cands);
    const me = (pc = new RTCPeerConnection(RTC_CONFIG));
    tl.start();
    tl.add('scanned');
    tl.watch(me);
    setupPeer(me);
    await me.setRemoteDescription({ type: 'offer', sdp: d.sdp });
    await me.setLocalDescription();
    await waitForCandidates(me);
    if (me !== pc) return;
    initialDone = true;
    st.camDuringGather = !!cam;
    const sdp = me.localDescription.sdp;
    st.localKinds = candidateKinds(candidatesOf(sdp));
    st.answerSetup = (sdp.match(/a=setup:(\w+)/) || [])[1] || '?';
    drawQR($('#qr'), packDescription(sdp, 'answer'));
    st.scannedAt = performance.now();
    st.rtc = me.connectionState;
    setView('answer');
    render();
  });
}

function setupPeer(me) {
  me.onconnectionstatechange = () => {
    if (me !== pc) return;
    st.rtc = me.connectionState;
    if (me.connectionState === 'connected') {
      if (Number.isNaN(st.connectMs)) st.connectMs = performance.now() - st.scannedAt;
      $('#failBoth').hidden = true;
      $('#share').disabled = false;
      stopCamera();
      route('done');
      setView('live');
      toast('iPad connected');
    }
    if (me.connectionState === 'failed') {
      stopCamera();
      ctl = null;
      if (view === 'live' || view === 'lost') setView('lost');
      else q(async () => {
        const c = failureCause(await linkInfo(me), 'iPad');
        route('turn', true);
        fail(c.title, c.text, [
          'Put both devices on the same Wi-Fi. Guest networks often keep devices apart.',
          'Turn the VPN off on the laptop, or try with it on if it was off.',
          'Keep the iPad unlocked, with Safari in front.',
        ]);
        $('#failBoth').hidden = false;
        $('#details').open = true;
      });
    }
    if ((me.connectionState === 'disconnected' || me.connectionState === 'closed') && view === 'live') setView('lost');
    render();
  };
  // Later changes (adding the screen preview) are negotiated over the open data channel.
  me.onnegotiationneeded = () => q(async () => {
    if (me !== pc || !initialDone || me.signalingState !== 'stable' || !ctl || ctl.readyState !== 'open') return;
    await me.setLocalDescription();
    ctl.send(JSON.stringify({ type: 'offer', sdp: me.localDescription.sdp }));
  });

  // The iPad opens the channels: 'ink' (unordered, no retransmits) and 'ctl' (reliable).
  me.ondatachannel = (e) => {
    const ch = e.channel;
    if (ch.label === 'ink') {
      ch.binaryType = 'arraybuffer';
      ch.onmessage = (ev) => {
        if (bridge) bridge.point(ev.data); // raw 10-byte point straight to the helper
        const p = decodePoint(ev.data);
        if (pageInk && p.kind <= 2) ink.point(p.kind, p.x, p.y, p.p);
        st.inkCount++;
      };
    }
    if (ch.label === 'ctl') {
      ctl = ch;
      ch.onopen = () => sendAspect();
      ch.onclose = () => { if (me === pc && view === 'live') setView('lost'); };
      ch.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.type === 'ping') ch.send(JSON.stringify({ ...m, type: 'pong' }));
        else if (m.type === 'clear') ink.clear();
        else if (m.type === 'padstats') st.pad = m;
        else if (m.type === 'answer') q(() => me.setRemoteDescription({ type: 'answer', sdp: m.sdp }));
      };
    }
  };
}

// ---- Windows input through the helper exe --------------------------------------------

let bridge = null, monitors = [];
const mode = () => document.querySelector('input[name="mode"]:checked').value;
const sharing = () => !!(stream && stream.active);

/** "Main", "Left", "Right", "Above", "Below": where each monitor sits relative to the main one. */
function monitorLabels(list) {
  const main = list.find((m) => m.primary) || list[0];
  const cx = (m) => m.x + m.w / 2, cy = (m) => m.y + m.h / 2;
  const names = list.map((m) => {
    if (m === main) return 'Main';
    if (m.x === undefined) return 'Other';
    const dx = cx(m) - cx(main), dy = cy(m) - cy(main);
    return Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'Left' : 'Right') : (dy < 0 ? 'Above' : 'Below');
  });
  // Two monitors on the same side: number them from left to right (the list is in that order).
  return names.map((n, i) => (names.filter((x) => x === n).length > 1 ? `${n} ${names.slice(0, i + 1).filter((x) => x === n).length}` : n));
}

/** Without a preview, the drawing area takes the shape of the monitor the Pencil drives. */
function monitorAspect() {
  const m = monitors[+$('#monitor').value];
  if (m && !sharing()) { aspect = m.w / m.h; layout(); }
}

function sendAspect() {
  const m = monitors[+$('#monitor').value];
  if (m && ctl && ctl.readyState === 'open') ctl.send(JSON.stringify({ type: 'aspect', w: m.w, h: m.h }));
}

function connectHelper() {
  $('#win').hidden = false;
  let ws = null;
  const controls = (on) => {
    $('#monitor').disabled = !on;
    document.querySelectorAll('input[name="mode"]').forEach((r) => { r.disabled = !on; });
  };
  controls(false);
  const sendConfig = () => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'config', monitor: +$('#monitor').value || 0, mode: mode() }));
    sendAspect();
    monitorAspect();
  };
  const open = () => {
    ws = new WebSocket(`ws://${location.host}/bridge?k=${encodeURIComponent(HELPER.token)}`);
    ws.binaryType = 'arraybuffer';
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'monitors') {
        monitors = m.list;
        const prev = $('#monitor').value;
        const names = monitorLabels(m.list);
        $('#monitor').replaceChildren(...m.list.map((x, i) => {
          const o = document.createElement('option');
          o.value = i;
          o.textContent = `${names[i]}: ${x.w} × ${x.h}`;
          return o;
        }));
        if (prev !== '' && +prev < m.list.length) $('#monitor').value = prev;
        else $('#monitor').value = Math.max(0, m.list.findIndex((x) => x.primary));
        controls(true);
        sendConfig();
        if (sharing()) checkShare();
      } else if (m.type === 'status') {
        $('#winstat').className = `small ${m.error ? 'bad' : 'muted'}`;
        $('#winstat').textContent = m.error
          ? `Input failed: ${m.error}`
          : m.mode === 'off' ? 'Off: the Pencil only draws here.' : `Sending ${m.mode} input · ${m.injected} events so far.`;
      }
    };
    ws.onclose = () => {
      controls(false);
      $('#winstat').className = 'small bad';
      $('#winstat').textContent = 'Reconnecting to the helper… If you closed inkbridge-helper.exe, start it again.';
      setTimeout(open, 1500);
    };
  };
  // Picking a monitor moves the pointer to its middle, so you see which screen it is.
  const locate = () => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'locate' })); };
  $('#monitor').onchange = () => { sendConfig(); locate(); if (sharing()) checkShare(); };
  document.querySelectorAll('input[name="mode"]').forEach((r) => { r.onchange = sendConfig; });
  open();
  return { point: (buf) => ws && ws.readyState === 1 && ws.send(buf), config: sendConfig };
}
if (HELPER) {
  bridge = connectHelper();
  // The helper maps the iPad onto the whole monitor picked above, so a shared window would put the
  // pointer off (the iPad would show the window).
  $('#cap').textContent = 'Share a whole monitor, so your Pencil lands where you see it. The monitor above then follows it.';
}

/**
 * Checks what was shared against what the Pencil drives, and says what to fix. Two things go wrong:
 * - Helper: the Pencil is mapped onto a whole monitor. A shared window, or another monitor, puts the
 *   pointer somewhere else than the iPad shows. A shared monitor is matched to the helper's list by
 *   its size, and picked for you when the match is unique.
 * - Either mode: sharing the screen this page is on. The page then shows up inside the preview, and
 *   the ink this page draws shows up there as a small copy, away from where you pressed.
 */
function checkShare() {
  const warn = [];
  const set = stream.getVideoTracks()[0].getSettings();
  const surface = set.displaySurface;
  if (HELPER) {
    if (surface && surface !== 'monitor') {
      warn.push('You shared a window, but the Pencil drives a whole monitor, so the pointer lands away from what the iPad shows. Stop sharing and share the whole monitor instead.');
    } else if (surface === 'monitor' && monitors.length) {
      const near = (a, b) => Math.abs(a - b) <= 2;
      const hits = monitors.map((m, i) => (near(m.w, set.width) && near(m.h, set.height) ? i : -1)).filter((i) => i >= 0);
      const cur = +$('#monitor').value;
      if (hits.length === 1 && hits[0] !== cur) {
        $('#monitor').value = hits[0];
        bridge.config();
        toast(`Pencil now drives the ${$('#monitor').selectedOptions[0].textContent.split(':')[0].toLowerCase()} monitor`);
      } else if (!hits.length) {
        warn.push(`The shared screen (${set.width} × ${set.height}) matches none of the monitors above. Check that the monitor above is the one you shared.`);
      } else if (hits.length > 1 && !hits.includes(cur)) {
        warn.push('Several monitors have this size. Pick the one you shared above.');
      }
    }
  }
  // This page's screen, in device pixels. Only a monitor share can contain it.
  const dpr = devicePixelRatio || 1;
  const close = (a, b) => Math.abs(a - b) <= 0.03 * b;
  // With the helper reporting a single monitor, there is no doubt: it is this page's screen.
  const onlyScreen = HELPER && surface === 'monitor' && monitors.length === 1;
  const ownScreen = onlyScreen || (surface === 'monitor' && close(screen.width * dpr, set.width) && close(screen.height * dpr, set.height));
  const inkMisplaced = HELPER && ownScreen && pageInk;
  if (ownScreen && (pageInk || !HELPER)) {
    warn.push(HELPER
      ? `${onlyScreen ? 'This laptop has one screen, so you shared' : 'You probably shared'} the screen this page is on. The pointer lands in the right place, but the ink this page draws stays in its own small preview, so it shows up away from the pointer. Turn ink on this page off, and keep this page behind PowerPoint: PowerPoint's pen draws the ink under the pointer.`
      : 'You probably shared the screen this page is on. The iPad then sees this page inside itself, and your ink shows up away from where you pressed. Share PowerPoint\'s window instead.');
  }
  $('#cap').className = warn.length ? 'small' : 'small ok'; // no green "all good" above a warning
  $('#capWarn').hidden = !warn.length;
  $('#capWarnText').textContent = warn.join(' ');
  $('#inkOff').hidden = !inkMisplaced;
}
$('#inkOff').onclick = () => {
  $('#pageInk').checked = false;
  $('#pageInk').dispatchEvent(new Event('change')); // saves it and re-checks the share
  toast('Ink on this page is off');
};

// ---- Screen preview to the iPad -------------------------------------------------------

$('#share').disabled = true;
$('#share').onclick = async () => {
  let s;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({
      // With the helper, a whole monitor is what works, so the picker opens on monitors.
      video: { frameRate: { ideal: 15, max: 15 }, ...(HELPER ? { displaySurface: 'monitor' } : {}) },
      audio: false,
      selfBrowserSurface: 'exclude', // this tab would show itself forever
      monitorTypeSurfaces: 'include',
    });
  } catch (e) {
    st.capture = `failed: ${e.name}`;
    $('#cap').className = 'small bad';
    $('#cap').textContent = e.name === 'NotAllowedError'
      ? 'Sharing was cancelled or blocked. If you did not cancel it, a policy probably blocks screen capture.'
      : `Screen capture failed (${e.name}).`;
    render();
    return;
  }
  const track = s.getVideoTracks()[0];
  track.contentHint = 'detail';
  const set = track.getSettings();
  aspect = set.width / set.height || 16 / 9;
  layout();
  stream = s;
  $('#video').srcObject = pagePreview ? s : null;
  st.capture = 'allowed';
  st.captureInfo = `${set.width}x${set.height}, ${set.displaySurface || 'unknown surface'}`;
  $('#cap').className = 'small ok';
  $('#cap').textContent = 'Showing your screen on the iPad.';
  $('#share').hidden = true;
  $('#stopshare').hidden = false;
  checkShare();
  track.onended = () => {
    $('#cap').className = 'small';
    $('#cap').textContent = 'Sharing stopped. The iPad keeps the last picture.';
    $('#capWarn').hidden = true;
    monitorAspect();
    $('#share').hidden = false;
    $('#stopshare').hidden = true;
  };
  if (pc) {
    let sender = pc.getSenders().find((x) => x.track && x.track.kind === 'video');
    if (sender) await sender.replaceTrack(track);
    else sender = pc.addTrack(track, s);
    // Slides are text: keep the resolution and drop frames when the network is short, not the
    // other way round.
    try {
      const p = sender.getParameters();
      p.degradationPreference = 'maintain-resolution';
      await sender.setParameters(p);
    } catch { /* not supported: the browser's default */ }
  }
  render();
};
// The iPad gets the stream either way; this only decides whether this page shows it too.
$('#pagePreview').onchange = (e) => {
  pagePreview = e.target.checked;
  save('pagePreview', pagePreview);
  $('#video').srcObject = pagePreview && stream && stream.active ? stream : null;
};
$('#stopshare').onclick = () => {
  if (stream) stream.getTracks().forEach((t) => { t.stop(); t.onended && t.onended(); });
};

$('#clear').onclick = () => {
  ink.clear();
  if (ctl && ctl.readyState === 'open') ctl.send(JSON.stringify({ type: 'clear' }));
  toast('Ink cleared');
};

$('#details').addEventListener('toggle', () => render());
$('#copy').onclick = async () => {
  $('#report').value = report();
  try { await navigator.clipboard.writeText($('#report').value); }
  catch { $('#report').select(); document.execCommand('copy'); }
  $('#copied').textContent = 'Copied.';
  setTimeout(() => { $('#copied').textContent = ''; }, 2000);
};

// The laptop can't see the iPad read its code, but it sees the iPad's first connection checks.
// From then on it gives the link as long as the iPad does; with no sign of the iPad at all, it gives
// up after a few minutes. A link that comes up later still switches to drawing.
const IPAD_GIVE_UP_S = 25, NO_IPAD_GIVE_UP_S = 180;
let lastInk = 0;
setInterval(async () => {
  st.inkRate = st.inkCount - lastInk;
  lastInk = st.inkCount;
  const me = pc;
  let stats = null; // one stats call for everything below
  try { stats = me ? await me.getStats() : null; } catch { return; } // closed meanwhile
  const info = await linkInfo(me, stats);
  st.path = await describePath(me, stats);
  if (!/^(no connection|not connected)$/.test(st.path)) st.lastPath = st.path;
  st.diag = await diagnose(me, info);
  if (me && me === pc && view === 'answer') {
    const now = performance.now();
    if (info.reqIn > 0 && !st.ipadSeenAt) st.ipadSeenAt = now;
    const tooLong = st.ipadSeenAt ? now - st.ipadSeenAt > IPAD_GIVE_UP_S * 1000 : now - st.scannedAt > NO_IPAD_GIVE_UP_S * 1000;
    if (tooLong) {
      stopCamera();
      const c = failureCause(info, 'iPad');
      route('turn', true);
      fail(st.ipadSeenAt ? c.title : 'The iPad didn\'t read this code', st.ipadSeenAt ? c.text : `Nothing came from the iPad for ${NO_IPAD_GIVE_UP_S / 60} minutes.`, [
        'Tap "The laptop shows a code: scan it" on the iPad and point its back camera at this screen.',
        'Put both devices on the same Wi-Fi. Guest networks often keep devices apart.',
        'Turn the VPN off on the laptop, or try with it on if it was off.',
      ]);
      $('#failBoth').hidden = false;
    }
  }
  render();
}, 1000);

const yes = (b) => (b === undefined ? '-' : b ? 'yes' : 'no');

function rtcText() {
  const waiting = st.rtc === 'connecting' || st.rtc === 'new';
  const secs = st.scannedAt && waiting ? ` (${Math.round((performance.now() - st.scannedAt) / 1000)} s)` : '';
  return st.rtc + secs + (Number.isFinite(st.connectMs) ? ` (in ${Math.round(st.connectMs)} ms)` : '');
}

function render() {
  if (st.inkCount) $('#hint').classList.add('gone');
  if (view === 'answer') {
    const s = Math.round((performance.now() - st.scannedAt) / 1000);
    $('#answerWait').textContent = s < 15
      ? `Waiting for the iPad… ${s} s`
      : `Still waiting (${s} s). Point the iPad's back camera at this code. If the iPad says Connecting, check both are on the same network.`;
  }
  $('#rtc').textContent = rtcText();
  $('#rtc').className = st.rtc === 'connected' ? 'ok' : st.rtc === 'failed' ? 'bad' : '';
  $('#path').textContent = st.path;
  $('#inkrx').textContent = `${st.inkCount} points (${st.inkRate}/s now)`;
  // The report is only read when Details is open (Copy report builds it then too). Rewriting it every
  // second would also wipe a selection in it.
  if ($('#details').open) $('#report').value = report();
}

/** Sizes that must agree for the ink to sit on the preview; a mismatch here explains an offset. */
function drawingInfo() {
  const r = $('#surface').getBoundingClientRect(), c = $('#canvas'), v = $('#video');
  return [
    `${Math.round(r.width)}x${Math.round(r.height)} css px at ${devicePixelRatio} px/css px`,
    `ink canvas ${c.width}x${c.height}`,
    `preview ${v.videoWidth ? `${v.videoWidth}x${v.videoHeight}` : 'not shown'}`,
    `low-latency ${lowLatency ? 'on' : 'off'}`,
  ].join(', ');
}

function report() {
  const p = st.pad;
  const sent = p ? p.sent : 0;
  const loss = sent ? `${(100 * (1 - Math.min(st.inkCount, sent) / sent)).toFixed(2)} %` : '-';
  return [
    `InkBridge v${VERSION} report (${new Date().toISOString().slice(0, 10)})${HELPER ? `, helper ${HELPER.version}` : ''}`,
    `Laptop browser: ${navigator.userAgent}`,
    `iPad browser:   ${p ? p.ua : '-'}`,
    '',
    `1. Laptop webcam:             ${st.webcam}`,
    `   Laptop addresses offered:  ${st.localKinds} (camera on while gathering: ${yes(st.camDuringGather)})`,
    `   iPad addresses offered:    ${st.remoteKinds}`,
    `   Webcam read iPad code in:  ${Number.isFinite(st.scanSec) ? `${st.scanSec.toFixed(1)} s` : '-'}`,
    `   DTLS setup:                iPad actpass, laptop ${st.answerSetup}`,
    `2. WebRTC state:              ${rtcText()}`,
    `   Path (laptop view):        ${st.path}${st.path !== st.lastPath ? ` (last working: ${st.lastPath})` : ''}`,
    `   Path (iPad view):          ${p ? p.path : '-'}`,
    `   Laptop details:            ${st.diag}`,
    `   Laptop timeline:           ${tl}`,
    `   iPad timeline:             ${p ? p.timeline : '- (shown on the iPad under Details)'}`,
    `   Data channel round trip:   median ${ms(p?.dc.med)}, p95 ${ms(p?.dc.p95)} (n=${p?.dc.n ?? 0})`,
    `   => Pencil-to-PC estimate:  ~${ms(p?.dc.med / 2)} network + up to one frame to draw`,
    `   Ink points sent/received:  ${sent} / ${st.inkCount} (loss ${loss})`,
    `3. Pencil:                    pen seen ${yes(p?.penSeen)}, max pressure ${p ? p.maxPressure.toFixed(2) : '-'}, ` +
      `${p ? p.rateHz : '-'} points/s while drawing, coalesced events ${yes(p?.coalesced)}`,
    `   iPad page secure (https):  ${yes(p?.secure)}, display ${p?.display ?? '-'}, ink shown on iPad ${yes(p?.showInk)}`,
    `4. Screen capture on laptop:  ${st.capture}${st.captureInfo ? ` (${st.captureInfo})` : ''}`,
    `   Laptop drawing area:       ${drawingInfo()}`,
    `   Preview shown on iPad:     ${p?.video ? `${p.video.w}x${p.video.h} at ${p.video.fps} fps` : 'no'}`,
  ].join('\n');
}
setView('welcome');
render();
