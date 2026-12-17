import {
  $, queue, RTC_CONFIG, waitForCandidates, packDescription, unpackDescription, candidateKinds, candidatesOf,
  drawQR, startScanner, describePath, diagnose, Timeline, pct, ms, decodePoint, fit, Ink,
} from './lib.js';

// Set when this page is served by the InkBridge helper exe (Windows pen/mouse input).
const HELPER = window.INKBRIDGE_HELPER || null;
const padUrl = HELPER ? HELPER.padUrl : new URL('pad.html', location.href).href;

const ink = new Ink($('#canvas'), { lowLatency: true });
let aspect = 16 / 9;
const layout = () => { fit($('#surface'), $('#stage'), aspect); ink.resize(); };
addEventListener('resize', layout);
layout();

const tl = new Timeline();
let st, pc = null, ctl = null, cam = null, answered = false, initialDone = false, stream = null;
const q = queue();

function freshState() {
  st = {
    webcam: 'not tested', camDuringGather: false, localKinds: '-', remoteKinds: '-', scanSec: NaN,
    rtc: 'not started', scannedAt: 0, connectMs: NaN, path: '-', lastPath: '-', diag: '-', answerSetup: '-', inkCount: 0, inkRate: 0,
    capture: st?.capture || 'not tested', captureInfo: st?.captureInfo || '', pad: null, shownAt: 0,
  };
}
freshState();

const say = (text, cls = 'dim') => { $('#pairmsg').textContent = text; $('#pairmsg').className = cls; };
const showQR = (text, caption) => { drawQR($('#qr'), text); $('#qrcap').textContent = caption; $('#qrbox').hidden = false; };
const hideQR = () => { $('#qrbox').hidden = true; };
const stopCamera = () => { if (cam) cam.stop(); cam = null; $('#cam').hidden = true; };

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

// Pairing order matters behind a firewall that drops unsolicited incoming packets:
// the iPad shows its code first and sends nothing until it has our answer. We read it, answer,
// and start sending to the iPad at once, which opens the firewall for its replies. By the time
// the iPad has read our answer, the path is already open.
async function startPairing() {
  reset();
  say('Starting the webcam...');
  try {
    cam = await startScanner($('#cam'), onScan, 'user');
    $('#cam').hidden = false;
    st.webcam = 'allowed';
    st.rtc = 'waiting for the iPad code';
    st.shownAt = performance.now();
    say('Hold the iPad code up to the webcam.', 'warn');
  } catch (e) {
    st.webcam = `failed: ${e.name}`;
    say(`Webcam unavailable (${e.name}). Is it blocked by policy, or in use by Teams? Pairing cannot work without it.`, 'bad');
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
    const code = packDescription(sdp, 'answer');
    showQR(code, 'Now turn the iPad around: its back camera reads this code');
    st.scannedAt = performance.now();
    st.rtc = me.connectionState;
    say('Got the iPad code. Now let the iPad back camera see the code on this screen.', 'warn');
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
      hideQR();
      $('#share').disabled = false;
      stopCamera();
    }
    if (me.connectionState === 'failed') {
      stopCamera();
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

  // The iPad opens the channels: 'ink' (unordered, no retransmits) and 'ctl' (reliable).
  me.ondatachannel = (e) => {
    const ch = e.channel;
    if (ch.label === 'ink') {
      ch.binaryType = 'arraybuffer';
      ch.onmessage = (ev) => {
        if (bridge) bridge.point(ev.data); // raw 10-byte point straight to the helper
        const p = decodePoint(ev.data);
        if (p.kind <= 2) ink.point(p.kind, p.x, p.y, p.p);
        st.inkCount++;
        $('#hint').hidden = true;
      };
    }
    if (ch.label === 'ctl') {
      ctl = ch;
      ch.onopen = () => sendAspect();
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

function sendAspect() {
  const m = monitors[+$('#monitor').value];
  if (m && ctl && ctl.readyState === 'open') ctl.send(JSON.stringify({ type: 'aspect', w: m.w, h: m.h }));
}

function connectHelper() {
  $('#win').hidden = false;
  let ws = null;
  const sendConfig = () => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'config', monitor: +$('#monitor').value || 0, mode: $('#mode').value }));
    sendAspect();
  };
  const open = () => {
    ws = new WebSocket(`ws://${location.host}/bridge?k=${encodeURIComponent(HELPER.token)}`);
    ws.binaryType = 'arraybuffer';
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === 'monitors') {
        monitors = m.list;
        const prev = $('#monitor').value;
        $('#monitor').replaceChildren(...m.list.map((x, i) => {
          const o = document.createElement('option');
          o.value = i;
          o.textContent = `${i + 1}: ${x.w}x${x.h}${x.primary ? ' (main)' : ''}`;
          return o;
        }));
        if (prev && +prev < m.list.length) $('#monitor').value = prev;
        else $('#monitor').value = Math.max(0, m.list.findIndex((x) => x.primary));
        sendConfig();
      } else if (m.type === 'status') {
        $('#winstat').className = m.error ? 'bad' : 'ok';
        $('#winstat').textContent = m.error
          ? `Input failed: ${m.error}`
          : `${m.mode === 'off' ? 'Off' : `Sending ${m.mode} input`}. ${m.injected} events so far.`;
      }
    };
    ws.onclose = () => {
      $('#winstat').className = 'bad';
      $('#winstat').textContent = 'Helper not reachable. Is InkBridge helper still running?';
      setTimeout(open, 1500);
    };
  };
  $('#monitor').onchange = sendConfig;
  $('#mode').onchange = sendConfig;
  open();
  return { point: (buf) => ws && ws.readyState === 1 && ws.send(buf) };
}
if (HELPER) bridge = connectHelper();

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
  if (!/^(no connection|not connected)$/.test(st.path)) st.lastPath = st.path;
  st.diag = await diagnose(pc);
  render();
}, 1000);

const yes = (b) => (b === undefined ? '-' : b ? 'yes' : 'no');

function rtcText() {
  const waiting = st.rtc === 'connecting' || st.rtc === 'new';
  const secs = st.scannedAt && waiting ? ` (${Math.round((performance.now() - st.scannedAt) / 1000)} s)` : '';
  return st.rtc + secs + (Number.isFinite(st.connectMs) ? ` (in ${Math.round(st.connectMs)} ms)` : '');
}

function render() {
  $('#rtc').textContent = rtcText();
  $('#rtc').className = st.rtc === 'connected' ? 'ok' : st.rtc === 'failed' ? 'bad' : '';
  $('#path').textContent = st.path;
  $('#inkrx').textContent = `${st.inkCount} points (${st.inkRate}/s now)`;

  const p = st.pad;
  const sent = p ? p.sent : 0;
  const loss = sent ? `${(100 * (1 - Math.min(st.inkCount, sent) / sent)).toFixed(2)} %` : '-';
  $('#report').value = [
    `InkBridge test kit v2.2 report (${new Date().toISOString().slice(0, 10)})`,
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
    `   iPad timeline:             ${p ? p.timeline : '- (shown on the iPad screen)'}`,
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
