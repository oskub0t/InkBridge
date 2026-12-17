// Code shared by the laptop page (host) and the iPad page (pad).

export const $ = (s) => document.querySelector(s);

/** Serialises async handlers so signaling messages are applied strictly in order. */
export function queue() {
  let chain = Promise.resolve();
  return (fn) => { chain = chain.then(fn).catch((e) => console.error(e)); };
}

/** WebSocket to the local exe, which relays messages to the other page. */
export function signal(role, token, onMessage, onState) {
  let ws;
  const open = () => {
    ws = new WebSocket(`ws://${location.host}/ws?role=${role}&k=${encodeURIComponent(token)}`);
    ws.onopen = () => onState('open');
    ws.onclose = () => { onState('closed'); setTimeout(open, 1500); };
    ws.onmessage = (e) => onMessage(JSON.parse(e.data));
  };
  open();
  return { send: (msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg)) };
}

// Only host candidates on the LAN: no STUN, no TURN, nothing leaves the network.
export const RTC_CONFIG = { iceServers: [] };

/**
 * Browsers hide their real LAN address behind a random "<uuid>.local" name (mDNS).
 * Resolving it needs multicast, which office networks often block. The exe knows both
 * real addresses (it sees the iPad's TCP connection), so we add a copy of each such
 * candidate with the real IP. Whichever works first wins.
 */
export async function addRemoteCandidate(pc, cand, realIp) {
  const tries = [cand];
  const t = (cand.candidate || '').split(' ');
  if (realIp && t.length > 7 && t[4].endsWith('.local')) {
    t[4] = realIp;
    tries.push({ ...cand, candidate: t.join(' ') });
  }
  for (const c of tries) {
    try { await pc.addIceCandidate(c); } catch (e) { console.warn('candidate rejected', c.candidate, e); }
  }
}

/** Summary of the connection path actually in use, without revealing addresses. */
export async function describePath(pc, realIp) {
  if (!pc) return 'no connection';
  const stats = await pc.getStats();
  let pair;
  stats.forEach((s) => {
    if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
  });
  if (!pair) stats.forEach((s) => { if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') pair = s; });
  if (!pair) return 'not connected';
  const side = (c) => {
    if (!c) return '?';
    const a = c.address || c.ip || '';
    const kind = a.endsWith('.local') ? 'mDNS name' : a === realIp ? 'real IP (from exe)' : 'IP';
    return `${c.candidateType}/${c.protocol} via ${kind}`;
  };
  return `local ${side(stats.get(pair.localCandidateId))} <-> remote ${side(stats.get(pair.remoteCandidateId))}`;
}

export function pct(arr, p) {
  if (!arr.length) return NaN;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}
export const ms = (x) => (Number.isFinite(x) ? `${x.toFixed(1)} ms` : '-');

// Ink wire format: 5 x uint16 = 10 bytes per point.
// [kind, seq, x, y, pressure], kind 0 = down, 1 = move, 2 = up; x/y/pressure scaled to 0..65535.
export const DOWN = 0, MOVE = 1, UP = 2;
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
    this.canvas.width = Math.round(r.width * d);
    this.canvas.height = Math.round(r.height * d);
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
