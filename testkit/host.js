import {
  $, queue, RTC_CONFIG, waitForCandidates, packDescription, unpackDescription, candidateKinds, candidatesOf,
  drawQR, startScanner, describePath, pct, ms, decodePoint, fit, Ink,
} from './lib.js';

const padUrl = new URL('pad.html', location.href).href;

const ink = new Ink($('#canvas'), { lowLatency: true });
let aspect = 16 / 9;
const layout = () => { fit($('#surface'), $('#stage'), aspect); ink.resize(); };
addEventListener('resize', layout);
layout();

let st, pc = null, ctl = null, stopCam = null, answered = false, initialDone = false, stream = null;
const q = queue();

function freshState() {
  st = {
    webcam: 'not tested', camDuringGather: false, localKinds: '-', remoteKinds: '-', scanSec: NaN,
    rtc: 'not started', scannedAt: 0, connectMs: NaN, path: '-', inkCount: 0, inkRate: 0,
    capture: st?.capture || 'not tested', captureInfo: st?.captureInfo || '', pad: null, shownAt: 0,
  };
}
freshState();

const say = (text, cls = 'dim') => { $('#pairmsg').textContent = text; $('#pairmsg').className = cls; };
const showQR = (text, caption) => { drawQR($('#qr'), text); $('#qrcap').textContent = caption; $('#qrbox').hidden = false; };
const hideQR = () => { $('#qrbox').hidden = true; };
const stopCamera = () => { if (stopCam) stopCam(); stopCam = null; $('#cam').hidden = true; };

$('#link').onclick = () => showQR(padUrl, 'First time: scan with the iPad Camera app to open the test kit');
$('#start').onclick = () => q(startPairing);

function reset() {
  stopCamera();
  hideQR();
  if (pc) pc.close();
  pc = ctl = null;
  answered = initialDone = false;
  freshState();
  $('#share').disabled = true;
}

async function startPairing() {
  reset();
  say('Starting the webcam...');
  // Camera first: browsers reveal real LAN addresses (not just mDNS names) to pages with camera access.
  try {
    stopCam = await startScanner($('#cam'), onScan, 'user');
    $('#cam').hidden = false;
    st.webcam = 'allowed';
  } catch (e) {
    st.webcam = `failed: ${e.name}`;
    say(`Webcam unavailable (${e.name}). Is it blocked by policy, or in use by Teams? Pairing cannot finish without it.`, 'bad');
  }
  const me = (pc = new RTCPeerConnection(RTC_CONFIG));
  setupPeer(me);
  await me.setLocalDescription();
  await waitForCandidates(me);
  if (me !== pc) return;
  st.camDuringGather = !!stopCam;
  const sdp = me.localDescription.sdp;
  st.localKinds = candidateKinds(candidatesOf(sdp));
  const code = packDescription(sdp, 'offer');
  showQR(code, `Scan this in the iPad test kit (${code.length} characters)`);
  st.shownAt = performance.now();
  st.rtc = 'waiting for the iPad code';
  if (stopCam) say('Waiting: hold the iPad code up to the webcam.', 'warn');
  render();
}

function onScan(text) {
  if (answered || !pc) return;
  let d = null;
  try { d = unpackDescription(text); } catch { /* not ours or damaged; keep scanning */ }
  if (!d || d.type !== 'answer') return;
  answered = true;
  q(async () => {
    st.scanSec = (performance.now() - st.shownAt) / 1000;
    st.remoteKinds = candidateKinds(d.cands);
    stopCamera();
    hideQR();
    await pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
    initialDone = true;
    st.scannedAt = performance.now();
    st.rtc = 'connecting';
    say('Got the iPad code. Connecting...', 'warn');
    render();
  });
}

function setupPeer(me) {
  me.onconnectionstatechange = () => {
    if (me !== pc) return;
    st.rtc = me.connectionState;
    if (me.connectionState === 'connected') {
      if (Number.isNaN(st.connectMs)) st.connectMs = performance.now() - st.scannedAt;
      say('Connected.', 'ok');
      $('#share').disabled = false;
    }
    if (me.connectionState === 'failed') {
      say('Connection failed: the devices could not reach each other directly. Copy the report.', 'bad');
    }
    render();
  };
  // Later changes (adding the screen preview) are negotiated over the open data channel.
  me.onnegotiationneeded = () => q(async () => {
    if (me !== pc || !initialDone || me.signalingState !== 'stable' || !ctl || ctl.readyState !== 'open') return;
    await me.setLocalDescription();
    ctl.send(JSON.stringify({ type: 'offer', sdp: me.localDescription.sdp }));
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

  // Control: reliable and ordered. Pings, clear, stats from the iPad, renegotiation.
  const c = (ctl = me.createDataChannel('ctl'));
  c.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'ping') c.send(JSON.stringify({ ...m, type: 'pong' }));
    else if (m.type === 'clear') ink.clear();
    else if (m.type === 'padstats') st.pad = m;
    else if (m.type === 'answer') q(() => me.setRemoteDescription({ type: 'answer', sdp: m.sdp }));
  };
}

$('#share').onclick = async () => {
  let s;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 15 } }, audio: false });
  } catch (e) {
    st.capture = `failed: ${e.name}`;
    $('#cap').className = 'bad';
    $('#cap').textContent = `Screen capture failed (${e.name}). If you did not cancel it, a policy probably blocks it.`;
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
  $('#cap').textContent = `Capturing ${st.captureInfo}.`;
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
  try { await navigator.clipboard.writeText($('#report').value); }
  catch { $('#report').select(); document.execCommand('copy'); }
  $('#copied').textContent = 'Copied.';
};

let lastInk = 0;
setInterval(async () => {
  st.inkRate = st.inkCount - lastInk;
  lastInk = st.inkCount;
  st.path = await describePath(pc);
  if (st.rtc === 'connecting' && st.scannedAt) st.rtc = `connecting (${Math.round((performance.now() - st.scannedAt) / 1000)} s)`;
  render();
}, 1000);

const yes = (b) => (b ? 'yes' : 'no');

function render() {
  $('#rtc').textContent = st.rtc + (Number.isFinite(st.connectMs) ? ` (in ${Math.round(st.connectMs)} ms)` : '');
  $('#rtc').className = st.rtc === 'connected' ? 'ok' : st.rtc === 'failed' ? 'bad' : '';
  $('#path').textContent = st.path;
  $('#inkrx').textContent = `${st.inkCount} points (${st.inkRate}/s now)`;

  const p = st.pad;
  const sent = p ? p.sent : 0;
  const loss = sent ? `${(100 * (1 - Math.min(st.inkCount, sent) / sent)).toFixed(2)} %` : '-';
  $('#report').value = [
    `InkBridge test kit v2 report (${new Date().toISOString().slice(0, 10)})`,
    `Laptop browser: ${navigator.userAgent}`,
    `iPad browser:   ${p ? p.ua : '-'}`,
    '',
    `1. Laptop webcam:             ${st.webcam}`,
    `   Laptop addresses offered:  ${st.localKinds} (camera on while gathering: ${yes(st.camDuringGather)})`,
    `   iPad addresses offered:    ${st.remoteKinds}`,
    `   Laptop code -> iPad code:  ${Number.isFinite(st.scanSec) ? `${st.scanSec.toFixed(1)} s` : '-'}`,
    `2. WebRTC state:              ${st.rtc}${Number.isFinite(st.connectMs) ? `, connected ${Math.round(st.connectMs)} ms after scan` : ''}`,
    `   Path (laptop view):        ${st.path}`,
    `   Path (iPad view):          ${p ? p.path : '-'}`,
    `   Data channel round trip:   median ${ms(p?.dc.med)}, p95 ${ms(p?.dc.p95)} (n=${p?.dc.n ?? 0})`,
    `   => Pencil-to-PC estimate:  ~${ms(p?.dc.med / 2)} network + up to one frame to draw`,
    `   Ink points sent/received:  ${sent} / ${st.inkCount} (loss ${loss})`,
    `3. Pencil:                    pen seen ${yes(p?.penSeen)}, max pressure ${p ? p.maxPressure.toFixed(2) : '-'}, ` +
      `${p ? p.rateHz : '-'} points/s while drawing, coalesced events ${yes(p?.coalesced)}`,
    `   iPad page secure (https):  ${yes(p?.secure)}`,
    `4. Screen capture on laptop:  ${st.capture}${st.captureInfo ? ` (${st.captureInfo})` : ''}`,
    `   Preview shown on iPad:     ${p?.video ? `${p.video.w}x${p.video.h} at ${p.video.fps} fps` : 'no'}`,
  ].join('\n');
}
render();
