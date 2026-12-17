// Shared by the laptop page (host.js) and the iPad page (pad.js).
import qrcode from './vendor/qrcode.mjs';

export const $ = (s) => document.querySelector(s);

/** Serialises async work so negotiation steps never interleave. */
export function queue() {
  let chain = Promise.resolve();
  return (fn) => { chain = chain.then(fn).catch((e) => console.error(e)); };
}

// Only host candidates on the LAN: no STUN, no TURN, nothing leaves the network.
export const RTC_CONFIG = { iceServers: [] };

export function waitForCandidates(pc, timeoutMs = 3000) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { if (pc.iceGatheringState === 'complete') { pc.removeEventListener('icegatheringstatechange', done); resolve(); } };
    pc.addEventListener('icegatheringstatechange', done);
    setTimeout(resolve, timeoutMs);
  });
}

// ---- Compact connection codes ----------------------------------------------------------
//
// A WebRTC session description is several kB, too much for a QR code the webcam can read.
// For a data-channel-only connection the other side needs just: ICE username and password,
// the DTLS certificate fingerprint, the DTLS role and the candidate addresses. That packs
// into ~70-110 bytes; the receiver rebuilds a standard SDP around it. Video is negotiated
// later over the open data channel, so it never has to fit in a QR code.
//
// The QR codes travel screen-to-camera, so an attacker on the network cannot swap the
// fingerprints: the encrypted link is authenticated by physical proximity.

const PREFIX = 'IB1:';
const SETUP = ['actpass', 'active', 'passive'];
const enc = new TextEncoder(), dec = new TextDecoder();
const hex = (x) => x.toString(16).padStart(2, '0');

export function packDescription(sdp, type) {
  const get = (re) => {
    const m = sdp.match(re);
    if (!m) throw new Error(`session description lacks ${re}`);
    return m[1];
  };
  const out = [type === 'offer' ? 1 : 2, Math.max(0, SETUP.indexOf(get(/a=setup:(\w+)/)))];
  const str = (s) => { const b = enc.encode(s); out.push(b.length, ...b); };
  str(get(/a=ice-ufrag:(\S+)/));
  str(get(/a=ice-pwd:(\S+)/));
  out.push(...get(/a=fingerprint:sha-256 ([0-9A-Fa-f:]+)/).split(':').map((h) => parseInt(h, 16)));

  const cands = [];
  for (const m of sdp.matchAll(/a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gi)) {
    const c = { addr: m[1], port: +m[2] };
    const usable = /^\d+\.\d+\.\d+\.\d+$/.test(c.addr) || c.addr.endsWith('.local');
    if (usable && cands.length < 8 && !cands.some((x) => x.addr === c.addr && x.port === c.port)) cands.push(c);
  }
  out.push(cands.length);
  for (const c of cands) {
    const v4 = c.addr.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    const uuid = c.addr.match(/^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/i);
    if (v4) out.push(4, ...v4.slice(1).map(Number));
    else if (uuid) out.push(1, ...uuid.slice(1).join('').match(/../g).map((h) => parseInt(h, 16)));
    else { out.push(0); str(c.addr); }
    out.push(c.port >> 8, c.port & 255);
  }
  const b64 = btoa(String.fromCharCode(...out)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return PREFIX + b64;
}

/** Returns { type, sdp, cands } or null if the text is not one of our codes. */
export function unpackDescription(text) {
  if (!text || !text.startsWith(PREFIX)) return null;
  const bin = atob(text.slice(PREFIX.length).replace(/-/g, '+').replace(/_/g, '/'));
  const b = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  let i = 0;
  const take = (n) => { if (i + n > b.length) throw new Error('truncated code'); return b.slice(i, (i += n)); };
  const u8 = () => take(1)[0];
  const str = () => dec.decode(take(u8()));

  const type = u8() === 1 ? 'offer' : 'answer';
  const setup = SETUP[u8()] || 'actpass';
  const ufrag = str(), pwd = str();
  const fp = [...take(32)].map((x) => hex(x).toUpperCase()).join(':');
  const cands = [];
  for (let n = u8(), k = 0; k < n; k++) {
    const kind = u8();
    let addr;
    if (kind === 4) addr = [...take(4)].join('.');
    else if (kind === 1) {
      const h = [...take(16)].map(hex).join('');
      addr = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`;
    } else addr = str();
    const port = (u8() << 8) | u8();
    cands.push({ addr, port });
  }
  const sdp = [
    'v=0',
    `o=- ${Math.floor(Math.random() * 1e15)} 2 IN IP4 127.0.0.1`,
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    ...cands.map((c, k) => `a=candidate:${k + 1} 1 udp ${2122260223 - k} ${c.addr} ${c.port} typ host generation 0`),
    'a=end-of-candidates',
    `a=ice-ufrag:${ufrag}`,
    `a=ice-pwd:${pwd}`,
    'a=ice-options:trickle',
    `a=fingerprint:sha-256 ${fp}`,
    `a=setup:${setup}`,
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    '',
  ].join('\r\n');
  return { type, sdp, cands, setup };
}

/** "2 IP, 1 mDNS name" - what kind of addresses a side offered, without revealing them. */
export function candidateKinds(cands) {
  const ip = cands.filter((c) => !c.addr.endsWith('.local')).length;
  const mdns = cands.length - ip;
  return `${ip} IP, ${mdns} mDNS name${mdns === 1 ? '' : 's'}`;
}
export function candidatesOf(sdp) {
  return [...sdp.matchAll(/a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gi)].map((m) => ({ addr: m[1], port: +m[2] }));
}

// ---- QR codes ----------------------------------------------------------------------------

export function drawQR(canvas, text) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount(), quiet = 4, size = n + 2 * quiet, scale = 8;
  canvas.width = canvas.height = size * scale;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (q.isDark(r, c)) g.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
  }
}

/**
 * Reads QR codes from a camera. jsQR is loaded as a classic script.
 * Returns { stopReading, stop }: stopReading() ends decoding but keeps the camera on, because
 * browsers (Safari in particular) may treat a page differently once its camera stops.
 */
export async function startScanner(video, onText, facingMode) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });
  video.srcObject = stream;
  await video.play().catch(() => {});
  const c = document.createElement('canvas');
  const g = c.getContext('2d', { willReadFrequently: true });
  let reading = true, stopped = false;
  const tick = () => {
    if (stopped || !reading) return;
    if (video.videoWidth) {
      const s = Math.min(1, 960 / video.videoWidth);
      const w = Math.round(video.videoWidth * s), h = Math.round(video.videoHeight * s);
      // Setting a canvas size, even to the same value, clears and may reallocate it: only on change.
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      g.drawImage(video, 0, 0, c.width, c.height);
      const r = window.jsQR(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'dontInvert' });
      if (r && r.data) onText(r.data);
    }
    setTimeout(tick, 100);
  };
  tick();
  return {
    stopReading: () => { reading = false; },
    stop: () => { stopped = true; stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; },
  };
}

// ---- Measurements ------------------------------------------------------------------------

/** Records ICE, DTLS and connection state changes with times relative to start(). */
export class Timeline {
  constructor() { this.events = []; this.t0 = performance.now(); }
  start() { this.events = []; this.t0 = performance.now(); }
  add(what) { this.events.push(`${what} +${((performance.now() - this.t0) / 1000).toFixed(1)}s`); }
  watch(pc) {
    pc.addEventListener('iceconnectionstatechange', () => this.add(`ice:${pc.iceConnectionState}`));
    pc.addEventListener('connectionstatechange', () => this.add(`conn:${pc.connectionState}`));
    pc.addEventListener('icegatheringstatechange', () => this.add(`gather:${pc.iceGatheringState}`));
    const watchDtls = () => {
      const t = pc.sctp && pc.sctp.transport;
      if (t && !t.__watched) { t.__watched = true; this.add(`dtls:${t.state}`); t.addEventListener('statechange', () => this.add(`dtls:${t.state}`)); }
    };
    pc.addEventListener('signalingstatechange', watchDtls);
    pc.addEventListener('connectionstatechange', watchDtls);
  }
  toString() { return this.events.join(', ') || '-'; }
}

/** Connectivity-check counts, used to name a likely cause when a link fails. */
export async function linkInfo(pc, stats) {
  const info = { req: 0, resp: 0, reqIn: 0, respOut: 0, pairs: {}, t: null };
  if (!pc) return info;
  stats = stats || await pc.getStats();
  stats.forEach((s) => {
    if (s.type === 'transport') info.t = s;
    if (s.type === 'candidate-pair') {
      info.pairs[s.state] = (info.pairs[s.state] || 0) + 1;
      info.req += s.requestsSent || 0; info.resp += s.responsesReceived || 0;
      info.reqIn += s.requestsReceived || 0; info.respOut += s.responsesSent || 0;
    }
  });
  info.dtls = (pc.sctp && pc.sctp.transport && pc.sctp.transport.state) || (info.t && info.t.dtlsState) || '?';
  return info;
}

/** Low-level connection details, without addresses. `info` is a linkInfo() result, if at hand. */
export async function diagnose(pc, info) {
  if (!pc) return 'no connection';
  const { req, resp, reqIn, respOut, pairs, t, dtls } = info || await linkInfo(pc);
  return [
    `ice ${pc.iceConnectionState}${t && t.iceRole ? ` (${t.iceRole})` : ''}`,
    `dtls ${dtls}${t && t.dtlsRole ? ` (${t.dtlsRole})` : ''}`,
    `pairs ${Object.entries(pairs).map(([k, v]) => `${v} ${k}`).join(' / ') || 'none'}`,
    `checks sent ${req} answered ${resp}, received ${reqIn} answered ${respOut}`,
    `bytes out ${t ? t.bytesSent ?? '?' : '?'} in ${t ? t.bytesReceived ?? '?' : '?'}`,
  ].join('; ');
}

/**
 * A plain-language reason for a failed link, from the check counts. `peer` names the other device.
 * Returns { title, text }.
 */
export function failureCause(info, peer) {
  if (info.reqIn === 0 && info.resp === 0) {
    return {
      title: `Nothing arrived from the ${peer}`,
      text: `The two devices could not reach each other on this network. Did the ${peer} read the code? Are both on the same Wi-Fi?`,
    };
  }
  if (info.dtls === 'failed' || info.dtls === 'connecting') {
    return {
      title: 'The secure link could not be set up',
      text: 'The devices reached each other, then the encryption handshake failed.',
    };
  }
  return { title: 'The connection failed', text: `The link to the ${peer} could not be kept up.` };
}

export const VERSION = '3.2';

/** Summary of the connection path in use, without revealing addresses. */
export async function describePath(pc, stats) {
  if (!pc) return 'no connection';
  stats = stats || await pc.getStats();
  let pair;
  stats.forEach((s) => { if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId); });
  if (!pair) stats.forEach((s) => { if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') pair = s; });
  if (!pair) return 'not connected';
  const side = (c) => {
    if (!c) return '?';
    const a = c.address || c.ip || '';
    return `${c.candidateType}/${c.protocol} via ${a.endsWith('.local') ? 'mDNS name' : 'IP'}`;
  };
  return `local ${side(stats.get(pair.localCandidateId))} <-> remote ${side(stats.get(pair.remoteCandidateId))}`;
}

export function pct(arr, p) {
  if (!arr.length) return NaN;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}
export const ms = (x) => (Number.isFinite(x) ? `${x.toFixed(1)} ms` : '-');

// ---- Ink -----------------------------------------------------------------------------------

// Wire format: 5 x uint16 = 10 bytes per point.
// [kind, seq, x, y, pressure]; x/y/pressure scaled to 0..65535.
// kind 0 = down, 1 = move, 2 = up, 3 = hover (Pencil near the screen), 4 = leave (Pencil gone).
export const DOWN = 0, MOVE = 1, UP = 2, HOVER = 3, LEAVE = 4;
const U = 65535;
export function encodePoint(kind, seq, x, y, p) {
  const c = (v) => Math.max(0, Math.min(U, Math.round(v * U)));
  return new Uint16Array([kind, seq & 0xffff, c(x), c(y), c(p)]).buffer;
}
export function decodePoint(buf) {
  const a = new Uint16Array(buf);
  return { kind: a[0], seq: a[1], x: a[2] / U, y: a[3] / U, p: a[4] / U };
}

/** Places a w:h box inside the parent, letterboxed, so both ends map coordinates 1:1. */
export function fit(surface, parent, aspect) {
  const W = parent.clientWidth, H = parent.clientHeight;
  let w = W, h = W / aspect;
  if (h > H) { h = H; w = H * aspect; }
  Object.assign(surface.style, { left: `${(W - w) / 2}px`, top: `${(H - h) / 2}px`, width: `${w}px`, height: `${h}px` });
}

/** Pressure-sensitive ink on a canvas, kept as strokes so it survives resizes. */
export class Ink {
  constructor(canvas, { color = '#ff3b6b', width = 4, lowLatency = false } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', lowLatency ? { desynchronized: true } : undefined);
    this.color = color;
    this.width = width;
    this.strokes = [];
    this.cur = null;
  }
  resize() {
    const r = this.canvas.getBoundingClientRect();
    const d = devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(r.width * d));
    this.canvas.height = Math.max(1, Math.round(r.height * d));
    this.redraw();
  }
  point(kind, x, y, p) {
    if (kind === DOWN || !this.cur) { this.cur = [{ x, y, p }]; this.strokes.push(this.cur); this.dot(x, y, p); }
    else { const last = this.cur[this.cur.length - 1]; this.cur.push({ x, y, p }); this.seg(last, { x, y, p }); }
    if (kind === UP) this.cur = null;
  }
  clear() { this.strokes = []; this.cur = null; this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height); }
  redraw() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const s of this.strokes) { this.dot(s[0].x, s[0].y, s[0].p); for (let i = 1; i < s.length; i++) this.seg(s[i - 1], s[i]); }
  }
  lw(p) { return this.width * (devicePixelRatio || 1) * (0.25 + 1.5 * p); }
  dot(x, y, p) {
    const c = this.ctx; c.fillStyle = this.color; c.beginPath();
    c.arc(x * this.canvas.width, y * this.canvas.height, this.lw(p) / 2, 0, Math.PI * 2); c.fill();
  }
  seg(a, b) {
    const c = this.ctx, W = this.canvas.width, H = this.canvas.height;
    c.strokeStyle = this.color; c.lineCap = 'round'; c.lineWidth = this.lw((a.p + b.p) / 2);
    c.beginPath(); c.moveTo(a.x * W, a.y * H); c.lineTo(b.x * W, b.y * H); c.stroke();
  }
}
