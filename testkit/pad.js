import {
  $, queue, RTC_CONFIG, waitForCandidates, packDescription, unpackDescription, candidateKinds, candidatesOf,
  drawQR, startScanner, describePath, diagnose, linkInfo, failureCause, Timeline, pct, ms, encodePoint, fit, Ink,
  DOWN, MOVE, UP, HOVER, LEAVE, VERSION,
} from './lib.js';
import { installIcons } from './icons.js';

installIcons();
document.querySelectorAll('.ver').forEach((e) => { e.textContent = `v${VERSION}`; });

const st = {
  rtc: 'not paired', path: '-', dcRtt: [], sent: 0, penSeen: false, maxPressure: 0,
  moves: 0, drawMs: 0, video: null, localKinds: '-', camDuringGather: false, diag: '-',
};
const coalesced = typeof PointerEvent !== 'undefined' && 'getCoalescedEvents' in PointerEvent.prototype;
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches;

// Settings, kept on this iPad. Local ink is off by default: the laptop (PowerPoint's own pen, or the
// laptop page) shows the ink, and the screen preview shows it back here.
const pref = (k, d) => { try { const v = localStorage.getItem(`ib.${k}`); return v === null ? d : v === '1'; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(`ib.${k}`, v ? '1' : '0'); } catch { /* private mode */ } };
let showInk = pref('showInk', false);
let finger = pref('finger', false);
$('#showInk').checked = showInk;
$('#finger').checked = finger;

const ink = new Ink($('#canvas'));
let aspect = 16 / 9, targetAspect = 0;
const layout = () => { fit($('#surface'), $('#stage'), aspect); ink.resize(); placeDock(); };
addEventListener('resize', layout);
$('#video').addEventListener('resize', () => {
  const v = $('#video');
  if (v.videoWidth) { aspect = v.videoWidth / v.videoHeight; layout(); hint(); }
});

const tl = new Timeline();
let pc = null, inkDc = null, ctl = null, cam = null, handled = false, seq = 0;
const q = queue();

// ---- Views ------------------------------------------------------------------------------

const VIEWS = ['welcome', 'offer', 'scan', 'connecting', 'failed', 'draw'];
let view = 'welcome', connectAt = 0;

function setView(v) {
  view = v;
  for (const x of VIEWS) document.body.classList.toggle(`v-${x}`, x === v);
  $('#flow').hidden = v === 'draw';
  $('#dock').hidden = v !== 'draw';
  $('#cancel').hidden = !['offer', 'scan', 'connecting'].includes(v);
  if (v !== 'draw') { closeMenu(); $('#lost').hidden = true; $('#bandhint').hidden = true; fsBack(false); }
  route({ welcome: 'start', offer: 'show', scan: 'turn', connecting: 'turn', failed: 'turn', draw: 'done' }[v], v === 'failed');
  if (v === 'draw') { layout(); hint(); }
}

function route(at, failed) {
  const stops = [...document.querySelectorAll('#route li')];
  const i = stops.findIndex((li) => li.dataset.stop === at);
  stops.forEach((li, k) => {
    li.className = k < i ? 'done' : k === i ? (failed ? 'bad' : 'now') : '';
    li.querySelector('.stop use').setAttribute('href', k === i && failed ? '#i-cross' : '#i-check');
    if (k === i) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
  });
}

function toast(text) {
  $('#toastText').textContent = text;
  $('#toast').classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => $('#toast').classList.remove('show'), 2400);
}

function fail(title, text, tips, both = true) {
  $('#failTitle').textContent = title;
  $('#failText').textContent = text;
  $('#failTips').replaceChildren(...tips.map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
  $('#failBoth').hidden = !both;
  setView('failed');
  if (!both) route('show', true); // the camera, not the link: it failed at the code step
}

const stopCamera = () => { if (cam) cam.stop(); cam = null; };

function closePeer() {
  if (pc) pc.close();
  pc = inkDc = ctl = null;
}

// ---- Pairing ---------------------------------------------------------------------------

// Pairing order matters behind a firewall that drops unsolicited incoming packets: we show our
// code first and send nothing until we have the laptop's answer. The laptop starts sending to us as
// soon as it has read our code, which opens its firewall for our replies.
$('#scan').onclick = () => q(startPairing);
$('#retry').onclick = () => q(startPairing);
$('#cancel').onclick = () => { stopCamera(); closePeer(); st.rtc = 'not paired'; setView('welcome'); render(); };
// The back camera reads all the time; these only change what the screen shows.
$('#toScan').onclick = () => setView('scan');
$('#backToCode').onclick = () => setView('offer');

async function startPairing() {
  handled = false;
  stopCamera();
  closePeer();
  $('#pairmsg').textContent = '';
  $('#answercap').textContent = 'Preparing your code…';
  $('#toScan').disabled = true;
  setView('offer');
  // Back camera on first: Safari reveals real LAN addresses only to pages using the camera. It keeps
  // reading in the background, so turning the iPad around reads the laptop's code.
  try {
    cam = await startScanner($('#cam'), onScan, 'environment');
  } catch (e) {
    const tips = e.name === 'NotAllowedError'
      ? ['In Safari, tap aA in the address bar, then Website Settings, then Camera: Allow.', 'Or in Settings, Apps, Safari, Camera: Allow.']
      : ['Close other apps that use the camera, then try again.'];
    fail('The camera isn\'t available', `Safari said: ${e.name}. Pairing reads the laptop's code with the back camera.`, tips, false);
    return;
  }
  const me = (pc = new RTCPeerConnection(RTC_CONFIG));
  tl.start();
  tl.watch(me);
  setupPeer(me);
  // We open the channels, so the first offer already covers them.
  inkDc = me.createDataChannel('ink', { ordered: false, maxRetransmits: 0 }); // late points are useless
  inkDc.binaryType = 'arraybuffer';
  wireControl(me, me.createDataChannel('ctl'));
  await me.setLocalDescription();
  await waitForCandidates(me);
  if (me !== pc) return;
  st.camDuringGather = !!cam;
  const sdp = me.localDescription.sdp;
  st.localKinds = candidateKinds(candidatesOf(sdp));
  drawQR($('#qr'), packDescription(sdp, 'offer'));
  $('#answercap').textContent = 'Hold this up to the laptop webcam';
  $('#toScan').disabled = false;
  st.rtc = 'waiting for the laptop';
  render();
}

function onScan(text) {
  if (handled || !pc) return;
  let d = null;
  try { d = unpackDescription(text); } catch { /* not ours or damaged; keep scanning */ }
  if (!d || d.type !== 'answer') return;
  handled = true;
  cam && cam.stopReading(); // camera itself stays on until connected
  connectAt = performance.now();
  setView('connecting');
  q(async () => {
    tl.add('scanned');
    await pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
    st.rtc = pc.connectionState;
    render();
  });
}

function setupPeer(me) {
  st.rtc = 'connecting';
  me.onconnectionstatechange = () => {
    if (me !== pc) return;
    st.rtc = me.connectionState;
    const s = me.connectionState;
    if (s === 'connected') {
      stopCamera();
      $('#lost').hidden = true;
      $('#dot').className = 'dot go';
      $('#dockText').textContent = 'Connected';
      if (view !== 'draw') { setView('draw'); toast(firstHint()); }
      wake(true);
    }
    if (s === 'disconnected' && view === 'draw') lost(false);
    if (s === 'failed' || s === 'closed') {
      stopCamera();
      wake(false);
      if (view === 'draw') lost(true);
      else q(async () => {
        const c = failureCause(await linkInfo(me), 'laptop');
        fail(c.title, c.text, failTips);
      });
    }
    render();
  };
  me.ontrack = (e) => { $('#video').srcObject = e.streams[0] || new MediaStream([e.track]); };
}

/** The link dropped while drawing: say so loudly, keep the canvas usable. */
function lost(final) {
  $('#lost').hidden = false;
  $('#lost').classList.toggle('wait', !final);
  $('#lostText').textContent = final
    ? 'Not reaching the laptop. Your ink isn\'t shown there.'
    : 'Connection interrupted. Trying to recover…';
  $('#dot').className = `dot ${final ? 'stop' : 'wait'}`;
  $('#dockText').textContent = final ? 'Not connected' : 'Reconnecting';
}
$('#lostPair').onclick = () => q(startPairing);

function wireControl(me, ch) {
  ctl = ch;
  ch.onclose = () => { if (me === pc && view === 'draw') lost(true); };
  ch.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === 'pong') keep(st.dcRtt, performance.now() - m.t);
    else if (m.type === 'clear') ink.clear();
    // Shape of the Windows monitor the Pencil drives, used while no preview video is shown.
    else if (m.type === 'aspect') { targetAspect = m.w / m.h; if (!$('#video').videoWidth) { aspect = targetAspect; layout(); hint(); } }
    else if (m.type === 'offer') q(async () => { // the laptop adds the screen preview
      await me.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      await me.setLocalDescription();
      ch.send(JSON.stringify({ type: 'answer', sdp: me.localDescription.sdp }));
    });
  };
}

function keep(arr, v) { arr.push(v); if (arr.length > 200) arr.shift(); }

// ---- Screen wake lock: a sleeping iPad drops the link mid-presentation -------------------

let lock = null, wantLock = false;
async function wake(on) {
  wantLock = on;
  try {
    if (on && !lock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; });
    } else if (!on && lock) { await lock.release(); lock = null; }
  } catch { lock = null; }
}
document.addEventListener('visibilitychange', () => { if (wantLock) wake(true); });

// ---- Drawing-mode chrome ------------------------------------------------------------------

function firstHint() {
  return showInk || $('#video').videoWidth ? 'Connected to the laptop' : 'Connected. Your ink appears on the laptop.';
}

function hint() {
  const empty = !$('#video').videoWidth;
  $('#hintText').textContent = showInk
    ? 'Draw with the Pencil.'
    : 'Draw with the Pencil. Your ink appears on the laptop. Share a screen there to see it here.';
  $('#hint').classList.toggle('gone', !!(!empty || hint.drawn));
}

/** Park the dock in the letterbox when there's room, so it never covers the drawing area. */
function placeDock() {
  const dock = $('#dock'), stage = $('#stage'), surf = $('#surface');
  const W = stage.clientWidth, H = stage.clientHeight, w = surf.offsetWidth, h = surf.offsetHeight;
  const side = (W - w) / 2, band = (H - h) / 2;
  const fits = band >= (dock.offsetHeight || 48) + 20 || side >= (dock.offsetWidth || 170) + 20;
  dock.classList.toggle('idle', !fits); // over the drawing area: fade back when not in use
  // Device and drawing area disagree (portrait iPad, landscape monitor): suggest turning.
  const bh = $('#bandhint');
  bh.hidden = view !== 'draw' || !(H > W && aspect > 1.2 && band > 90);
  if (!bh.hidden) { bh.style.left = '0'; bh.style.right = '0'; bh.style.justifyContent = 'center'; bh.style.top = `${band + h + band / 2 - 14}px`; }
}

let fadeTimer = 0;
function wakeDock() {
  $('#dock').classList.remove('idle');
  clearTimeout(fadeTimer);
  fadeTimer = setTimeout(placeDock, 3000);
}

function openMenu(open) {
  $('#menu').hidden = !open;
  $('#menuBtn').setAttribute('aria-expanded', String(open));
  $('#dock').classList.toggle('open', open);
  document.body.classList.toggle('menu-open', open);
  if (open) wakeDock();
}
function closeMenu() { openMenu(false); }
$('#menuBtn').onclick = () => openMenu($('#menu').hidden);
document.addEventListener('pointerdown', (e) => { if (!$('#menu').hidden && !$('#dock').contains(e.target)) closeMenu(); }, true);

$('#clear').onclick = () => {
  ink.clear();
  if (ctl && ctl.readyState === 'open') ctl.send(JSON.stringify({ type: 'clear' }));
  closeMenu();
  toast('Ink cleared');
};
$('#showInk').onchange = (e) => {
  showInk = e.target.checked;
  save('showInk', showInk);
  if (!showInk) ink.clear();
  hint();
};
$('#finger').onchange = (e) => { finger = e.target.checked; save('finger', finger); };

// Full screen: the Fullscreen API in a Safari tab (iPad supports it on any element); hidden when
// the page already runs from the Home Screen without browser chrome.
const root = document.documentElement;
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
const canFs = !standalone && !!(root.requestFullscreen || root.webkitRequestFullscreen);
$('#fullscreen').hidden = !canFs;
const fsLabel = () => {
  $('#fsText').textContent = fsEl() ? 'Exit full screen' : 'Full screen';
  $('#fullscreen use').setAttribute('href', fsEl() ? '#i-shrink' : '#i-expand');
};
const enterFs = async () => {
  try { await (root.requestFullscreen || root.webkitRequestFullscreen).call(root); } catch { toast('Full screen is not available here. Add InkBridge to the Home Screen instead.'); }
};
let wasFs = false, leavingFs = false, fsBackTimer = 0;
const fsBack = (show) => {
  $('#fsBack').hidden = !show;
  clearTimeout(fsBackTimer);
  if (show) fsBackTimer = setTimeout(() => { $('#fsBack').hidden = true; }, 12000);
};
$('#fullscreen').onclick = async () => {
  closeMenu();
  if (!fsEl()) return enterFs();
  leavingFs = true; // asked for: no "Back to full screen" offer
  try { await (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch { leavingFs = false; }
};
// Safari closes full screen on its own gestures (swipe down, pinch, its close button), which a hand
// on the glass can trigger mid-stroke. A page can't block those for sure, so it offers the way back:
// re-entering needs a tap, and the button is that tap.
const onFsChange = () => {
  const now = !!fsEl();
  if (now === wasFs) return; // Safari fires both the prefixed and the standard event
  wasFs = now;
  fsLabel(); layout();
  fsBack(!now && !leavingFs && view === 'draw');
  leavingFs = false;
};
document.addEventListener('fullscreenchange', onFsChange);
document.addEventListener('webkitfullscreenchange', onFsChange);
$('#fsReturn').onclick = () => { fsBack(false); enterFs(); };
$('#fsDismiss').onclick = () => fsBack(false);

const openPanel = (open) => { $('#panel').hidden = !open; $('#scrim').hidden = !open; if (open) render(); };
$('#stats').onclick = () => { closeMenu(); openPanel(true); };
$('#panelClose').onclick = () => openPanel(false);
$('#scrim').onclick = () => { openPanel(false); $('#confirm').hidden = true; };

$('#repair').onclick = () => { closeMenu(); $('#confirm').hidden = false; $('#scrim').hidden = false; };
$('#keep').onclick = () => { $('#confirm').hidden = true; $('#scrim').hidden = true; };
$('#doDisconnect').onclick = () => {
  $('#confirm').hidden = true; $('#scrim').hidden = true;
  stopCamera(); closePeer(); wake(false); st.rtc = 'not paired'; setView('welcome'); render();
};

const copyText = async (text) => {
  try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Copy failed: select the text instead'); }
};
$('#copyDiag').onclick = () => copyText(detailsText());
$('#copyFail').onclick = () => copyText(detailsText());

// No zooming or scrolling anywhere: pinch, double tap, rubber band.
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });

// ---- Pencil input --------------------------------------------------------------------

const surf = $('#surface');
let active = null, downAt = 0;

const accepts = (e) => {
  if (e.pointerType === 'pen') { st.penSeen = true; return true; }
  return e.pointerType === 'mouse' || finger;
};

function send(kind, x, y, p) {
  if (inkDc && inkDc.readyState === 'open') { inkDc.send(encodePoint(kind, seq++, x, y, p)); st.sent++; }
}

function emit(kind, e, r = surf.getBoundingClientRect()) {
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  const p = e.pointerType === 'pen' ? e.pressure : 0.5;
  if (e.pointerType === 'pen') st.maxPressure = Math.max(st.maxPressure, p);
  if (showInk && kind <= UP) ink.point(kind, x, y, p); // local ink first, when shown: zero delay
  send(kind, x, y, p);
  lastX = x; lastY = y;
}

// Pencil hover (iPads that support it) lets the Windows pointer follow the Pencil before it touches.
// Without hover, a "leave" shortly after lifting the Pencil releases the Windows pointer.
let lastX = 0, lastY = 0, lastPenAt = 0, leaveTimer = 0;
const penActivity = () => { lastPenAt = performance.now(); clearTimeout(leaveTimer); };
const leaveSoon = () => {
  clearTimeout(leaveTimer);
  const at = lastPenAt;
  leaveTimer = setTimeout(() => { if (lastPenAt === at && active === null) send(LEAVE, lastX, lastY, 0); }, 400);
};
surf.addEventListener('pointerleave', (e) => {
  if (e.pointerType === 'pen' && active === null) { penActivity(); send(LEAVE, lastX, lastY, 0); }
});

surf.addEventListener('pointerdown', (e) => {
  if (active !== null || !accepts(e)) return;
  e.preventDefault();
  active = e.pointerId;
  surf.setPointerCapture(e.pointerId);
  downAt = performance.now();
  penActivity();
  if (!hint.drawn) { hint.drawn = true; $('#hint').classList.add('gone'); }
  emit(DOWN, e);
});
surf.addEventListener('pointermove', (e) => {
  if (active === null && e.pointerType === 'pen') { penActivity(); emit(HOVER, e); return; }
  if (e.pointerId !== active) return;
  const evs = coalesced ? e.getCoalescedEvents() : [];
  const r = surf.getBoundingClientRect(); // once per event, not once per coalesced point
  for (const ev of evs.length ? evs : [e]) { emit(MOVE, ev, r); st.moves++; }
});
const end = (e) => {
  if (e.pointerId !== active) return;
  emit(UP, e);
  st.drawMs += performance.now() - downAt;
  active = null;
  penActivity();
  leaveSoon();
};
surf.addEventListener('pointerup', end);
surf.addEventListener('pointercancel', end);
// Stop iOS from turning a held stroke, or a palm resting anywhere on the screen (the letterbox
// included), into a text-selection, zoom or swipe gesture. The dock and banners sit outside the stage,
// so their buttons still get taps.
for (const t of ['touchstart', 'touchmove', 'gesturestart', 'gesturechange']) {
  $('#stage').addEventListener(t, (e) => e.preventDefault(), { passive: false });
}

// ---- Measurements --------------------------------------------------------------------

setInterval(() => {
  if (ctl && ctl.readyState === 'open') ctl.send(JSON.stringify({ type: 'ping', t: performance.now() }));
}, 250);

// A link that can't form may stay "checking" for good, so the screen gives up after a while. The
// connection itself stays open: if it does come up later, drawing starts anyway.
const GIVE_UP_S = 25;
const failTips = [
  'Put both devices on the same Wi-Fi. Guest networks often keep devices apart.',
  'Turn the VPN off on the laptop, or try with it on if it was off.',
  'Keep this iPad unlocked, with Safari in front.',
];
setInterval(() => {
  if (view !== 'connecting') return;
  const s = Math.round((performance.now() - connectAt) / 1000);
  if (s >= GIVE_UP_S) {
    const me = pc;
    q(async () => {
      if (me !== pc || view !== 'connecting') return;
      const c = failureCause(await linkInfo(me), 'laptop');
      fail(c.title, c.text, failTips);
    });
    return;
  }
  $('#elapsed').textContent = `${s} s`;
  $('#connText').textContent = s < 10
    ? 'Got the laptop\'s code.'
    : 'Taking longer than usual. Are both devices on the same Wi-Fi? Is the laptop\'s VPN off?';
}, 1000);

setInterval(async () => {
  let stats = null; // one stats call for everything below
  try { stats = pc ? await pc.getStats() : null; } catch { /* closed meanwhile */ }
  st.path = stats ? await describePath(pc, stats) : 'no connection';
  st.diag = stats ? await diagnose(pc, await linkInfo(pc, stats)) : 'no connection';
  if (view !== 'draw') { // pairing screens only; nobody sees these while drawing
    $('#answerdiag').textContent = `${st.diag}\n${tl}`;
    $('#faildiag').textContent = detailsText();
  }
  st.video = null;
  stats?.forEach((s) => {
    if (s.type === 'inbound-rtp' && s.kind === 'video' && s.frameWidth) {
      st.video = { w: s.frameWidth, h: s.frameHeight, fps: Math.round(s.framesPerSecond || 0) };
    }
  });
  if (ctl && ctl.readyState === 'open') {
    const sum = (a) => ({ med: pct(a, 50), p95: pct(a, 95), n: a.length });
    ctl.send(JSON.stringify({
      type: 'padstats', ua: navigator.userAgent, dc: sum(st.dcRtt), path: st.path,
      timeline: String(tl), sent: st.sent, penSeen: st.penSeen, maxPressure: st.maxPressure, coalesced, secure: isSecureContext,
      rateHz: st.drawMs > 0 ? Math.round((st.moves * 1000) / st.drawMs) : 0, video: st.video,
      display: standalone ? 'home screen' : fsEl() ? 'full screen' : 'tab', showInk,
    }));
  }
  render();
}, 2000);

function rows() {
  return [
    ['Link', st.rtc],
    ['Round trip', `${ms(pct(st.dcRtt, 50))} median, ${ms(pct(st.dcRtt, 95))} p95`],
    ['My addresses', `${st.localKinds} (camera on: ${st.camDuringGather ? 'yes' : 'no'})`],
    ['Path', st.path],
    ['Details', st.diag],
    ['Timeline', String(tl)],
    ['Points sent', st.sent],
    ['Pencil', st.penSeen ? `seen, max pressure ${st.maxPressure.toFixed(2)}` : 'not seen yet'],
    ['Input rate', st.drawMs ? `${Math.round((st.moves * 1000) / st.drawMs)} points/s` : '-'],
    ['Coalesced events', coalesced ? 'yes' : 'no'],
    ['Preview', st.video ? `${st.video.w}x${st.video.h} at ${st.video.fps} fps` : 'none'],
    ['Screen stays on', lock ? 'yes' : 'wakeLock' in navigator ? 'no' : 'not supported: set Auto-Lock to Never'],
    ['Display', standalone ? 'Home Screen app' : fsEl() ? 'full screen' : 'Safari tab'],
    ['Version', `InkBridge v${VERSION}`],
  ];
}
const detailsText = () => rows().map(([k, v]) => `${k}: ${v}`).join('\n');

function render() {
  if (!$('#panel').hidden) {
    $('#kv').replaceChildren(...rows().map(([k, v]) => {
      const tr = document.createElement('tr');
      const a = document.createElement('td'); a.textContent = k;
      const b = document.createElement('td'); b.textContent = v;
      tr.append(a, b);
      return tr;
    }));
  }
}
setView('welcome');
layout();
render();
