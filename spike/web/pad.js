import {
  $, queue, signal, RTC_CONFIG, addRemoteCandidate, describePath, pct, ms,
  encodePoint, fit, Ink, DOWN, MOVE, UP,
} from './shared.js';

const token = new URLSearchParams(location.hash.slice(1)).get('k');

const st = {
  ws: 'connecting', rtc: 'waiting for laptop page', path: '-', peerPresent: false,
  wsRtt: [], dcRtt: [], sent: 0, penSeen: false, maxPressure: 0,
  moves: 0, drawMs: 0, video: null,
};
const coalesced = typeof PointerEvent !== 'undefined' && 'getCoalescedEvents' in PointerEvent.prototype;

const ink = new Ink($('#canvas'));
let aspect = 16 / 9;
const layout = () => { fit($('#surface'), $('#stage'), aspect); ink.resize(); };
addEventListener('resize', layout);
layout();
$('#video').addEventListener('resize', () => {
  const v = $('#video');
  if (v.videoWidth) { aspect = v.videoWidth / v.videoHeight; layout(); }
});

let pc = null, inkDc = null, ctl = null, peerIp = '', seq = 0, sig = null;
const q = queue();

if (!token) {
  $('#status').textContent = 'Open this page by scanning the QR code on the laptop.';
} else {
  sig = signal('pad', token, (m) => q(() => onSignal(m)), (s) => { st.ws = s; render(); });
}

async function onSignal(m) {
  switch (m.type) {
    case 'welcome':
      peerIp = m.peerIp; st.peerPresent = m.peerPresent;
      break;
    case 'peer-joined':
      peerIp = m.peerIp; st.peerPresent = true; closePeer();
      break;
    case 'peer-left':
      st.peerPresent = false; closePeer(); st.rtc = 'laptop page closed';
      break;
    case 'reset':
      closePeer();
      break;
    case 'offer':
      if (!pc) createPeer();
      await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      await pc.setLocalDescription();
      sig.send({ type: 'answer', sdp: pc.localDescription.sdp });
      break;
    case 'cand':
      if (pc) await addRemoteCandidate(pc, m.c, peerIp);
      break;
    case 'echo':
      keep(st.wsRtt, performance.now() - m.t);
      break;
  }
  render();
}

function keep(arr, v) { arr.push(v); if (arr.length > 200) arr.shift(); }

function closePeer() {
  if (pc) pc.close();
  pc = inkDc = ctl = null;
  st.rtc = st.peerPresent ? 'waiting for offer' : 'waiting for laptop page';
}

function createPeer() {
  const me = (pc = new RTCPeerConnection(RTC_CONFIG));
  st.rtc = 'connecting';
  me.onicecandidate = (e) => e.candidate && sig.send({ type: 'cand', c: e.candidate.toJSON() });
  me.onconnectionstatechange = () => { if (me === pc) { st.rtc = me.connectionState; render(); } };
  me.ondatachannel = (e) => {
    const ch = e.channel;
    if (ch.label === 'ink') { ch.binaryType = 'arraybuffer'; inkDc = ch; }
    if (ch.label === 'ctl') {
      ctl = ch;
      ch.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.type === 'pong') keep(st.dcRtt, performance.now() - m.t);
        if (m.type === 'clear') ink.clear();
      };
    }
  };
  me.ontrack = (e) => { $('#video').srcObject = e.streams[0] || new MediaStream([e.track]); };
}

// ---- Pencil input --------------------------------------------------------------------

const surf = $('#surface');
let active = null, downAt = 0, finger = false;

const accepts = (e) => {
  if (e.pointerType === 'pen') { st.penSeen = true; return true; }
  return e.pointerType === 'mouse' || finger;
};

function emit(kind, e) {
  const r = surf.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  const p = e.pointerType === 'pen' ? e.pressure : 0.5;
  if (e.pointerType === 'pen') st.maxPressure = Math.max(st.maxPressure, p);
  ink.point(kind, x, y, p); // local ink first: you see your stroke with zero delay
  if (inkDc && inkDc.readyState === 'open') { inkDc.send(encodePoint(kind, seq++, x, y, p)); st.sent++; }
}

surf.addEventListener('pointerdown', (e) => {
  if (active !== null || !accepts(e)) return;
  e.preventDefault();
  active = e.pointerId;
  surf.setPointerCapture(e.pointerId);
  downAt = performance.now();
  $('#hint').hidden = true;
  emit(DOWN, e);
});
surf.addEventListener('pointermove', (e) => {
  if (e.pointerId !== active) return;
  const evs = coalesced ? e.getCoalescedEvents() : [];
  for (const ev of evs.length ? evs : [e]) { emit(MOVE, ev); st.moves++; }
});
const end = (e) => {
  if (e.pointerId !== active) return;
  emit(UP, e);
  st.drawMs += performance.now() - downAt;
  active = null;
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
setInterval(() => sig && sig.send({ type: 'echo', t: performance.now() }), 1000);

setInterval(async () => {
  if (!sig) return;
  st.path = await describePath(pc, peerIp);
  st.video = null;
  if (pc) {
    (await pc.getStats()).forEach((s) => {
      if (s.type === 'inbound-rtp' && s.kind === 'video' && s.frameWidth) {
        st.video = { w: s.frameWidth, h: s.frameHeight, fps: Math.round(s.framesPerSecond || 0) };
      }
    });
  }
  const sum = (a) => ({ med: pct(a, 50), p95: pct(a, 95), n: a.length });
  sig.send({
    type: 'padstats', ua: navigator.userAgent, ws: sum(st.wsRtt), dc: sum(st.dcRtt), path: st.path,
    sent: st.sent, penSeen: st.penSeen, maxPressure: st.maxPressure, coalesced, secure: isSecureContext,
    rateHz: st.drawMs > 0 ? Math.round((st.moves * 1000) / st.drawMs) : 0, video: st.video,
  });
  render();
}, 2000);

function render() {
  const laptop = st.ws === 'open' ? 'laptop reached' : 'cannot reach laptop';
  const rtt = st.dcRtt.length ? ` · ${ms(pct(st.dcRtt.slice(-20), 50))} round trip` : '';
  $('#status').textContent = `${laptop} · WebRTC: ${st.rtc}${rtt}`;
  const rows = [
    ['Laptop (TCP)', st.ws === 'open' ? 'reached' : 'not reached'],
    ['TCP round trip', `${ms(pct(st.wsRtt, 50))} median, ${ms(pct(st.wsRtt, 95))} p95`],
    ['WebRTC', st.rtc],
    ['Path', st.path],
    ['Data channel round trip', `${ms(pct(st.dcRtt, 50))} median, ${ms(pct(st.dcRtt, 95))} p95`],
    ['Points sent', st.sent],
    ['Pencil', st.penSeen ? `seen, max pressure ${st.maxPressure.toFixed(2)}` : 'not seen yet'],
    ['Input rate', st.drawMs ? `${Math.round((st.moves * 1000) / st.drawMs)} points/s` : '-'],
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
