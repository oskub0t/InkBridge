import {
  $, queue, RTC_CONFIG, waitForCandidates, packDescription, unpackDescription, candidateKinds, candidatesOf,
  drawQR, startScanner, describePath, diagnose, Timeline, pct, ms, encodePoint, fit, Ink, DOWN, MOVE, UP, HOVER, LEAVE,
} from './lib.js';

const st = {
  rtc: 'not paired', path: '-', dcRtt: [], sent: 0, penSeen: false, maxPressure: 0,
  moves: 0, drawMs: 0, video: null, localKinds: '-', camDuringGather: false, diag: '-',
};
const coalesced = typeof PointerEvent !== 'undefined' && 'getCoalescedEvents' in PointerEvent.prototype;

const ink = new Ink($('#canvas'));
let aspect = 16 / 9, targetAspect = 0;
const layout = () => { fit($('#surface'), $('#stage'), aspect); ink.resize(); };
addEventListener('resize', layout);
layout();
$('#video').addEventListener('resize', () => {
  const v = $('#video');
  if (v.videoWidth) { aspect = v.videoWidth / v.videoHeight; layout(); }
});

const tl = new Timeline();
let pc = null, inkDc = null, ctl = null, cam = null, handled = false, seq = 0;
const q = queue();

const show = (id) => { for (const s of ['pair', 'answer']) $(`#${s}`).hidden = s !== id; };
const say = (text, cls = 'dim') => { $('#pairmsg').textContent = text; $('#pairmsg').className = cls; };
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

async function startPairing() {
  handled = false;
  stopCamera();
  closePeer();
  $('#answercap').textContent = 'Preparing...';
  show('answer');
  // Back camera on first: Safari reveals real LAN addresses only to pages using the camera. It keeps
  // reading in the background, so turning the iPad around reads the laptop's code.
  try {
    cam = await startScanner($('#cam'), onScan, 'environment');
  } catch (e) {
    show('pair');
    say(`Camera unavailable (${e.name}). Allow camera access for this page in Safari and try again.`, 'bad');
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
  $('#answercap').textContent = 'Hold this screen up to the laptop webcam. When the laptop shows a code, turn the iPad around.';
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
  q(async () => {
    tl.add('scanned');
    await pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
    st.rtc = pc.connectionState;
    $('#answercap').textContent = 'Got the laptop code. Connecting...';
    render();
  });
}

function setupPeer(me) {
  st.rtc = 'connecting';
  me.onconnectionstatechange = () => {
    if (me !== pc) return;
    st.rtc = me.connectionState;
    if (me.connectionState === 'connected') { stopCamera(); show(null); }
    if (me.connectionState === 'failed') {
      stopCamera();
      show('pair');
      say('Connection failed: the devices could not reach each other directly. Copy the report on the laptop.', 'bad');
    }
    render();
  };
  me.ontrack = (e) => { $('#video').srcObject = e.streams[0] || new MediaStream([e.track]); };
}

function wireControl(me, ch) {
  ctl = ch;
  ch.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === 'pong') keep(st.dcRtt, performance.now() - m.t);
    else if (m.type === 'clear') ink.clear();
    // Shape of the Windows monitor the Pencil drives, used while no preview video is shown.
    else if (m.type === 'aspect') { targetAspect = m.w / m.h; if (!$('#video').videoWidth) { aspect = targetAspect; layout(); } }
    else if (m.type === 'offer') q(async () => { // the laptop adds the screen preview
      await me.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      await me.setLocalDescription();
      ch.send(JSON.stringify({ type: 'answer', sdp: me.localDescription.sdp }));
    });
  };
}

function keep(arr, v) { arr.push(v); if (arr.length > 200) arr.shift(); }

$('#repair').onclick = () => { stopCamera(); closePeer(); st.rtc = 'not paired'; say(''); show('pair'); render(); };

// ---- Pencil input --------------------------------------------------------------------

const surf = $('#surface');
let active = null, downAt = 0, finger = false;

const accepts = (e) => {
  if (e.pointerType === 'pen') { st.penSeen = true; return true; }
  return e.pointerType === 'mouse' || finger;
};

function send(kind, x, y, p) {
  if (inkDc && inkDc.readyState === 'open') { inkDc.send(encodePoint(kind, seq++, x, y, p)); st.sent++; }
}

function emit(kind, e) {
  const r = surf.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  const p = e.pointerType === 'pen' ? e.pressure : 0.5;
  if (e.pointerType === 'pen') st.maxPressure = Math.max(st.maxPressure, p);
  if (kind <= UP) ink.point(kind, x, y, p); // local ink first: you see your stroke with zero delay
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
  $('#hint').hidden = true;
  emit(DOWN, e);
});
surf.addEventListener('pointermove', (e) => {
  if (active === null && e.pointerType === 'pen') { penActivity(); emit(HOVER, e); return; }
  if (e.pointerId !== active) return;
  const evs = coalesced ? e.getCoalescedEvents() : [];
  for (const ev of evs.length ? evs : [e]) { emit(MOVE, ev); st.moves++; }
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
// Stop iOS from turning a held stroke into a text-selection or zoom gesture.
for (const t of ['touchstart', 'touchmove', 'gesturestart']) {
  surf.addEventListener(t, (e) => e.preventDefault(), { passive: false });
}

$('#finger').onclick = () => { finger = !finger; $('#finger').textContent = `Finger: ${finger ? 'on' : 'off'}`; };
$('#clear').onclick = () => {
  ink.clear();
  if (ctl && ctl.readyState === 'open') ctl.send(JSON.stringify({ type: 'clear' }));
};
$('#stats').onclick = () => $('#panel').classList.toggle('open');

// ---- Measurements --------------------------------------------------------------------

setInterval(() => {
  if (ctl && ctl.readyState === 'open') ctl.send(JSON.stringify({ type: 'ping', t: performance.now() }));
}, 250);

setInterval(async () => {
  st.path = await describePath(pc);
  st.diag = await diagnose(pc);
  $('#answerdiag').textContent = `${st.diag}\n${tl}`;
  $('#faildiag').textContent = pc ? `${st.diag}\n${tl}` : '';
  st.video = null;
  if (pc) {
    (await pc.getStats()).forEach((s) => {
      if (s.type === 'inbound-rtp' && s.kind === 'video' && s.frameWidth) {
        st.video = { w: s.frameWidth, h: s.frameHeight, fps: Math.round(s.framesPerSecond || 0) };
      }
    });
  }
  if (ctl && ctl.readyState === 'open') {
    const sum = (a) => ({ med: pct(a, 50), p95: pct(a, 95), n: a.length });
    ctl.send(JSON.stringify({
      type: 'padstats', ua: navigator.userAgent, dc: sum(st.dcRtt), path: st.path,
      timeline: String(tl), sent: st.sent, penSeen: st.penSeen, maxPressure: st.maxPressure, coalesced, secure: isSecureContext,
      rateHz: st.drawMs > 0 ? Math.round((st.moves * 1000) / st.drawMs) : 0, video: st.video,
    }));
  }
  render();
}, 2000);

function render() {
  const rtt = st.dcRtt.length ? ` · ${ms(pct(st.dcRtt.slice(-20), 50))} round trip` : '';
  $('#status').textContent = `WebRTC: ${st.rtc}${rtt}`;
  const rows = [
    ['WebRTC', st.rtc],
    ['My addresses', `${st.localKinds} (camera on: ${st.camDuringGather ? 'yes' : 'no'})`],
    ['Path', st.path],
    ['Details', st.diag],
    ['Timeline', String(tl)],
    ['Round trip', `${ms(pct(st.dcRtt, 50))} median, ${ms(pct(st.dcRtt, 95))} p95`],
    ['Points sent', st.sent],
    ['Pencil', st.penSeen ? `seen, max pressure ${st.maxPressure.toFixed(2)}` : 'not seen yet'],
    ['Input rate', st.drawMs ? `${Math.round((st.moves * 1000) / st.drawMs)} points/s` : '-'],
    ['Coalesced events', coalesced ? 'yes' : 'no'],
    ['Preview', st.video ? `${st.video.w}x${st.video.h} at ${st.video.fps} fps` : 'none'],
  ];
  $('#kv').replaceChildren(...rows.map(([k, v]) => {
    const tr = document.createElement('tr');
    const a = document.createElement('td'); a.textContent = k;
    const b = document.createElement('td'); b.textContent = v;
    tr.append(a, b);
    return tr;
  }));
}
render();
