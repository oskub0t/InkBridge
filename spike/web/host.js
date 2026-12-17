import { $, queue, signal, RTC_CONFIG, addRemoteCandidate, describePath, pct, ms, decodePoint, fit, Ink } from './shared.js';

const C = window.SPIKE;
$('#ver').textContent = `v${C.version}`;

for (const a of C.addrs) {
  const f = document.createElement('figure');
  const img = document.createElement('img');
  img.src = a.qr;
  img.alt = `QR code for ${a.ip}`;
  const cap = document.createElement('figcaption');
  cap.textContent = `${a.name}: ${a.ip}`;
  f.append(img, cap);
  $('#qrs').append(f);
}
if (!C.addrs.length) $('#qrs').innerHTML = '<div class="bad">No network address found. Is the laptop on Wi-Fi or Ethernet?</div>';

const ink = new Ink($('#canvas'), { lowLatency: true });
let aspect = 16 / 9;
const layout = () => { fit($('#surface'), $('#stage'), aspect); ink.resize(); };
addEventListener('resize', layout);
layout();

const st = {
  padSeen: false, rtc: 'waiting for iPad', startedAt: 0, connectMs: NaN, path: '-',
  inkCount: 0, inkRate: 0, capture: 'not tested', captureInfo: '', pad: null,
};

let pc = null, ctl = null, stream = null, peerIp = '';
const q = queue();
const sig = signal('host', C.token, (m) => q(() => onSignal(m)), () => {});

async function onSignal(m) {
  switch (m.type) {
    case 'welcome':
      if (m.peerPresent) { peerIp = m.peerIp; padArrived(); await startPeer(); }
      break;
    case 'peer-joined':
      peerIp = m.peerIp; padArrived(); await startPeer();
      break;
    case 'peer-left':
      closePeer(); st.rtc = 'iPad page closed';
      $('#lan').className = 'warn';
      $('#lan').textContent = 'iPad page closed. Reopen it from the QR code to test again.';
      break;
    case 'answer':
      if (pc) await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
      break;
    case 'cand':
      if (pc) await addRemoteCandidate(pc, m.c, peerIp);
      break;
    case 'padstats':
      st.pad = m;
      break;
  }
  render();
}

function padArrived() {
  st.padSeen = true;
  $('#lan').className = 'ok';
  $('#lan').textContent = `Test 2 passed: the iPad reached this laptop (from ${peerIp}).`;
}

function closePeer() {
  if (pc) pc.close();
  pc = null; ctl = null;
}

async function startPeer() {
  closePeer();
  sig.send({ type: 'reset' });
  const me = (pc = new RTCPeerConnection(RTC_CONFIG));
  st.startedAt = performance.now(); st.connectMs = NaN; st.rtc = 'connecting';
  me.onicecandidate = (e) => e.candidate && sig.send({ type: 'cand', c: e.candidate.toJSON() });
  me.onconnectionstatechange = () => {
    if (me !== pc) return;
    st.rtc = me.connectionState;
    if (me.connectionState === 'connected' && Number.isNaN(st.connectMs)) st.connectMs = performance.now() - st.startedAt;
    render();
  };
  me.onnegotiationneeded = () => q(async () => {
    if (me !== pc || me.signalingState !== 'stable') return;
    await me.setLocalDescription();
    sig.send({ type: 'offer', sdp: me.localDescription.sdp });
  });

  // Ink: unordered and no retransmits. A late point is useless, a lost one is barely visible.
  const inkDc = me.createDataChannel('ink', { ordered: false, maxRetransmits: 0 });
  inkDc.binaryType = 'arraybuffer';
  inkDc.onmessage = (e) => {
    const p = decodePoint(e.data);
    ink.point(p.kind, p.x, p.y, p.p);
    st.inkCount++;
    $('#hint').hidden = true;
  };

  // Control: reliable and ordered. Pings for latency, clear commands.
  ctl = me.createDataChannel('ctl');
  ctl.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'ping') ctl.send(JSON.stringify({ ...m, type: 'pong' }));
    if (m.type === 'clear') ink.clear();
  };

  if (stream) for (const t of stream.getTracks()) me.addTrack(t, stream);
}

$('#share').onclick = async () => {
  let s;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 15 } }, audio: false });
  } catch (e) {
    st.capture = `failed: ${e.name}`;
    $('#cap').className = 'bad';
    $('#cap').textContent = `Screen capture failed (${e.name}). If you did not cancel it, it is probably blocked by policy.`;
    render();
    return;
  }
  const track = s.getVideoTracks()[0];
  track.contentHint = 'detail';
  const set = track.getSettings();
  aspect = set.width / set.height || 16 / 9;
  layout();
  stream = s;
  $('#video').srcObject = s;
  st.capture = 'allowed';
  st.captureInfo = `${set.width}x${set.height}, ${set.displaySurface || 'unknown surface'}`;
  $('#cap').className = 'ok';
  $('#cap').textContent = `Capturing ${st.captureInfo}. Do not pick this browser window itself (endless mirror).`;
  track.onended = () => { $('#cap').textContent = 'Capture stopped.'; $('#cap').className = 'dim'; };
  if (pc) {
    const sender = pc.getSenders().find((x) => x.track && x.track.kind === 'video');
    if (sender) await sender.replaceTrack(track);
    else pc.addTrack(track, s);
  }
  render();
};

$('#clear').onclick = () => {
  ink.clear();
  if (ctl && ctl.readyState === 'open') ctl.send(JSON.stringify({ type: 'clear' }));
};

$('#copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('#report').value); $('#copied').textContent = 'Copied.'; }
  catch { $('#report').select(); document.execCommand('copy'); $('#copied').textContent = 'Copied.'; }
};

let lastInk = 0;
setInterval(async () => {
  st.inkRate = st.inkCount - lastInk;
  lastInk = st.inkCount;
  st.path = await describePath(pc, peerIp);
  render();
}, 1000);

function yes(b) { return b ? 'yes' : 'no'; }

function render() {
  $('#rtc').textContent = st.rtc + (Number.isFinite(st.connectMs) ? ` (in ${Math.round(st.connectMs)} ms)` : '');
  $('#rtc').className = st.rtc === 'connected' ? 'ok' : st.rtc === 'failed' ? 'bad' : '';
  $('#path').textContent = st.path;
  $('#inkrx').textContent = `${st.inkCount} points (${st.inkRate}/s now)`;

  const p = st.pad;
  const sent = p ? p.sent : 0;
  const loss = sent ? (100 * (1 - Math.min(st.inkCount, sent) / sent)).toFixed(2) + ' %' : '-';
  const lines = [
    `InkBridge test kit report v${C.version} (${new Date().toISOString().slice(0, 10)})`,
    `Laptop browser: ${navigator.userAgent}`,
    `iPad browser:   ${p ? p.ua : '-'}`,
    '',
    `1. Exe runs:                  yes`,
    `2. iPad reached laptop (LAN): ${yes(st.padSeen)}`,
    `   TCP round trip iPad<->PC:  median ${ms(p?.ws.med)}, p95 ${ms(p?.ws.p95)} (n=${p?.ws.n ?? 0})`,
    `3. WebRTC state:              ${st.rtc}${Number.isFinite(st.connectMs) ? `, connected in ${Math.round(st.connectMs)} ms` : ''}`,
    `   Path (laptop view):        ${st.path}`,
    `   Path (iPad view):          ${p ? p.path : '-'}`,
    `   Data channel round trip:   median ${ms(p?.dc.med)}, p95 ${ms(p?.dc.p95)} (n=${p?.dc.n ?? 0})`,
    `   => Pencil-to-PC estimate:  ~${ms(p?.dc.med / 2)} network + up to one frame to draw`,
    `   Ink points sent/received:  ${sent} / ${st.inkCount} (loss ${loss})`,
    `   Pencil:                    pen seen ${yes(p?.penSeen)}, max pressure ${p ? p.maxPressure.toFixed(2) : '-'}, ` +
      `${p ? p.rateHz : '-'} points/s while drawing, coalesced events ${yes(p?.coalesced)}`,
    `   iPad page secure context:  ${yes(p?.secure)} (coalesced events and wake lock need one)`,
    `4. Screen capture on laptop:  ${st.capture}${st.captureInfo ? ` (${st.captureInfo})` : ''}`,
    `   Preview shown on iPad:     ${p?.video ? `${p.video.w}x${p.video.h} at ${p.video.fps} fps` : 'no'}`,
  ];
  $('#report').value = lines.join('\n');
}
render();
