import {
  $, queue, RTC_CONFIG, waitForCandidates, packDescription, unpackDescription, candidateKinds, candidatesOf,
  drawQR, startScanner, describePath, pct, ms, encodePoint, fit, Ink, DOWN, MOVE, UP,
} from './lib.js';

const st = {
  rtc: 'not paired', path: '-', dcRtt: [], sent: 0, penSeen: false, maxPressure: 0,
  moves: 0, drawMs: 0, video: null, localKinds: '-', camDuringGather: false,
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

let pc = null, inkDc = null, ctl = null, stopCam = null, handled = false, seq = 0;
const q = queue();

const show = (id) => { for (const s of ['pair', 'scanner', 'answer']) $(`#${s}`).hidden = s !== id; };
const say = (text, cls = 'dim') => { $('#pairmsg').textContent = text; $('#pairmsg').className = cls; };
const stopCamera = () => { if (stopCam) stopCam(); stopCam = null; };

function closePeer() {
  if (pc) pc.close();
  pc = inkDc = ctl = null;
}

// ---- Pairing ---------------------------------------------------------------------------

$('#scan').onclick = async () => {
  handled = false;
  stopCamera();
  try {
    stopCam = await startScanner($('#cam'), onScan, 'environment');
    show('scanner');
  } catch (e) {
    say(`Camera unavailable (${e.name}). Allow camera access for this page in Safari and try again.`, 'bad');
  }
};

function onScan(text) {
  if (handled) return;
  let d = null;
  try { d = unpackDescription(text); } catch { /* not ours or damaged; keep scanning */ }
  if (!d || d.type !== 'offer') return;
  handled = true;
  q(async () => {
    closePeer();
    const me = (pc = new RTCPeerConnection(RTC_CONFIG));
    setupPeer(me);
    await me.setRemoteDescription({ type: 'offer', sdp: d.sdp });
    await me.setLocalDescription();
    // Keep the camera on while gathering: Safari reveals real LAN addresses only to pages using it.
    await waitForCandidates(me);
    st.camDuringGather = !!stopCam;
    stopCamera();
    const sdp = me.localDescription.sdp;
    st.localKinds = candidateKinds(candidatesOf(sdp));
    const code = packDescription(sdp, 'answer');
    drawQR($('#qr'), code);
    $('#answercap').textContent = `Hold this screen up to the laptop webcam. (${st.localKinds})`;
    show('answer');
    st.rtc = 'waiting for the laptop to scan';
    render();
  });
}

function setupPeer(me) {
  st.rtc = 'connecting';
  me.onconnectionstatechange = () => {
    if (me !== pc) return;
    st.rtc = me.connectionState;
    if (me.connectionState === 'connected') show(null);
    if (me.connectionState === 'failed') {
      show('pair');
      say('Connection failed: the devices could not reach each other directly. Copy the report on the laptop.', 'bad');
    }
    render();
  };
  me.ondatachannel = (e) => {
    const ch = e.channel;
    if (ch.label === 'ink') { ch.binaryType = 'arraybuffer'; inkDc = ch; }
    if (ch.label === 'ctl') {
      ctl = ch;
      ch.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.type === 'pong') keep(st.dcRtt, performance.now() - m.t);
        else if (m.type === 'clear') ink.clear();
        else if (m.type === 'offer') q(async () => {
          await me.setRemoteDescription({ type: 'offer', sdp: m.sdp });
          await me.setLocalDescription();
          ch.send(JSON.stringify({ type: 'answer', sdp: me.localDescription.sdp }));
        });
      };
    }
  };
  me.ontrack = (e) => { $('#video').srcObject = e.streams[0] || new MediaStream([e.track]); };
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

setInterval(async () => {
  st.path = await describePath(pc);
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
      sent: st.sent, penSeen: st.penSeen, maxPressure: st.maxPressure, coalesced, secure: isSecureContext,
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
