// End-to-end pairing test: two Chromium pages (laptop and iPad) on one machine, with the cameras
// replaced by canvases that "see" the other page's QR code. Takes screenshots of each stage.
//   node e2e/pair.mjs [outdir]        (serves testkit/ itself on a free port)
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../testkit');
const out = path.resolve(process.argv[2] || 'e2e-shots');
fs.mkdirSync(out, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/manifest+json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://localhost:${server.address().port}`;

const scale = +(process.env.SCALE || 1);
const errors = [];
const browser = await chromium.launch({
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'],
});
const init = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fakemedia.js'), 'utf8');
async function open(file, viewport, extra = {}, before = '') {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: scale, ...extra });
  await ctx.grantPermissions(['camera', 'clipboard-read', 'clipboard-write'], { origin: base });
  await ctx.addInitScript(init);
  if (before) await ctx.addInitScript(before);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${file}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${file}: ${e.message}`));
  await page.goto(`${base}/${file}`);
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const shot = (page, name) => page.screenshot({ path: path.join(out, `${name}.png`) });
const qrData = (page, sel) => page.$eval(sel, (c) => c.toDataURL());
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) process.exitCode = 1; };

// Optional: pretend the page is served by the Windows helper. A stand-in WebSocket answers like
// the helper does (monitor list, status), so the Windows input controls can be checked.
const fakeHelper = `
  window.INKBRIDGE_HELPER = { token: 't', version: '0.0-test', padUrl: '${'${base}'}/pad.html' };
  window.__helperSent = [];
  window.WebSocket = class {
    constructor() { this.readyState = 1; setTimeout(() => {
      this.onmessage?.({ data: JSON.stringify({ type: 'monitors', list: [{ x: -1920, y: 0, w: 1920, h: 1080, primary: false }, { x: 0, y: 0, w: 2560, h: 1600, primary: true }] }) });
      this.onmessage?.({ data: JSON.stringify({ type: 'status', mode: 'pen', monitor: 0, injected: 0, error: null }) });
    }, 50); }
    send(d) { window.__helperSent.push(typeof d === 'string' ? d : d.byteLength); }
    close() {}
  };`;
const helper = process.env.HELPER === '1';
const portrait = process.env.PORTRAIT === '1';

// REAL_HELPER=http://localhost:PORT/ opens the laptop page from a running helper binary instead.
const realHelper = process.env.REAL_HELPER;
const host = realHelper
  ? await (async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: scale });
    await ctx.grantPermissions(['camera'], { origin: new URL(realHelper).origin });
    await ctx.addInitScript(init);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`helper page: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`helper page: ${m.text()}`); });
    await page.goto(realHelper);
    return page;
  })()
  : await open('host.html', { width: 1440, height: 900 }, {}, helper ? fakeHelper.replace('${base}', base) : '');
const pad = await open('pad.html', portrait ? { width: 820, height: 1180 } : { width: 1180, height: 820 }, { hasTouch: true });
await shot(host, 'host-1-idle');
await shot(pad, 'pad-1-idle');

await host.click('#start');
await pad.click('#scan');
await pad.waitForFunction(() => { const c = document.querySelector('#qr'); return c && c.width > 100 && !document.querySelector('#toScan').disabled; });
await host.waitForTimeout(400);
await shot(host, 'host-2-scanning');
await shot(pad, 'pad-2-offer');

await host.evaluate((u) => window.__setCam(u), await qrData(pad, '#qr'));
await host.waitForSelector('#pAnswer:not([hidden])', { timeout: 15000 });
await host.waitForTimeout(300);
await shot(host, 'host-3-answer');

await pad.click('#toScan');
await pad.waitForTimeout(300);
await shot(pad, 'pad-3-scan');

await pad.evaluate((u) => window.__setCam(u), await qrData(host, '#qr'));
const t0 = Date.now();
await Promise.all([
  pad.waitForFunction(() => document.body.classList.contains('v-draw'), null, { timeout: 20000 }),
  host.waitForSelector('#livePanel:not([hidden])', { timeout: 20000 }),
]);
console.log(`connected ${Date.now() - t0} ms after the iPad camera saw the laptop code`);
await pad.waitForTimeout(400);
await shot(pad, 'pad-4-connected');
await shot(host, 'host-4-connected');

async function stroke(page) {
  const box = await page.$eval('#surface', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await page.mouse.move(box.x + box.w * 0.2, box.y + box.h * 0.5);
  await page.mouse.down();
  for (let i = 0; i <= 40; i++) await page.mouse.move(box.x + box.w * (0.2 + i * 0.015), box.y + box.h * (0.5 + 0.2 * Math.sin(i / 6)));
  await page.mouse.up();
}
const padInk = () => pad.$eval('#canvas', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
await stroke(pad);
await host.waitForTimeout(1200);
const rx = +(await host.$eval('#inkrx', (e) => e.textContent.match(/(\d+) points/)?.[1] || 0));
check(rx > 10, `laptop received ${rx} ink points`);
check((await padInk()) === 0, 'iPad shows no local ink by default');
await shot(pad, 'pad-5-drawn');
await shot(host, 'host-5-drawn');

await pad.click('#menuBtn');
await pad.waitForTimeout(200);
await shot(pad, 'pad-6-menu');
await pad.click('#showInk + .knob');
await pad.click('#menuBtn');
await stroke(pad);
check((await padInk()) > 0, 'iPad draws local ink once "Show ink on iPad" is on');

if (realHelper) {
  await host.waitForTimeout(800);
  const stat = await host.$eval('#winstat', (e) => e.textContent);
  const n = +(stat.match(/(\d+) events/)?.[1] || 0);
  check(n > 10, `real helper injected ${n} pen events (${stat})`);
  check(await host.$eval('#monitor', (e) => e.options.length) === 2, 'real helper listed its monitors');
}
if (helper) {
  const sent = await host.evaluate(() => window.__helperSent);
  check(sent.some((x) => typeof x === 'string' && x.includes('"type":"config"')), 'laptop sent the helper a config message');
  check(sent.some((x) => x === 10), 'laptop forwarded 10-byte ink packets to the helper');
  await host.check('#mode input[value="mouse"]');
  const last = (await host.evaluate(() => window.__helperSent)).filter((x) => typeof x === 'string').pop();
  check(last.includes('"mode":"mouse"'), 'Mouse mode reaches the helper');
}

if (process.env.SHARE !== '0') {
  await host.click('#share');
  await host.waitForTimeout(2500);
  await shot(host, 'host-6-shared');
  await shot(pad, 'pad-7-shared');
  if (helper) {
    // The shared 1920x1080 monitor is the left one, not the main one picked by default.
    check(await host.$eval('#monitor', (e) => e.selectedOptions[0].textContent) === 'Left: 1920 × 1080', 'shared monitor picked by its size');
    const cfg = (await host.evaluate(() => window.__helperSent)).filter((x) => typeof x === 'string' && x.includes('"config"')).pop();
    check(cfg.includes('"monitor":0'), 'helper told to drive the shared monitor');
    check(await host.$eval('#capWarn', (e) => e.hidden), 'no warning for a matching monitor share');
    await host.click('#stopshare');
    await host.evaluate(() => { window.__surface = 'window'; });
    await host.click('#share');
    await host.waitForTimeout(500);
    check(await host.$eval('#capWarn', (e) => !e.hidden && /window/.test(e.textContent)), 'warns when a window is shared in helper mode');
    await shot(host, 'host-6b-window-warning');
    // One-screen laptop: the share contains this page, so its own ink lands away from the pointer.
    await host.click('#stopshare');
    await host.evaluate(() => {
      window.__surface = 'monitor';
      Object.defineProperty(screen, 'width', { get: () => 1920 });
      Object.defineProperty(screen, 'height', { get: () => 1080 });
    });
    await host.click('#pageInk + .knob');
    await host.click('#share');
    await host.waitForTimeout(500);
    check(await host.$eval('#capWarn', (e) => !e.hidden && /this page is on/.test(e.textContent)), 'warns when this page\'s own screen is shared with page ink on');
    await shot(host, 'host-6c-own-screen');
    await host.click('#inkOff');
    check(await host.$eval('#pageInk', (e) => !e.checked) && await host.$eval('#capWarn', (e) => e.hidden), '"Turn off ink on this page" clears the warning');
  }
}

// Full screen closed by Safari (not from the menu) while drawing: offer the way back.
await pad.click('#menuBtn');
await pad.click('#fullscreen');
await pad.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 5000 }).catch(() => {});
if (await pad.evaluate(() => !!document.fullscreenElement)) {
  await pad.evaluate(() => document.exitFullscreen());
  await pad.waitForTimeout(300);
  check(await pad.$eval('#fsBack', (e) => !e.hidden), 'offers "Back to full screen" when full screen closes by itself');
  await shot(pad, 'pad-7b-fullscreen-closed');
  await pad.click('#fsReturn');
  await pad.waitForTimeout(300);
  check(await pad.evaluate(() => !!document.fullscreenElement) && await pad.$eval('#fsBack', (e) => e.hidden), '"Back to full screen" returns to full screen');
  await pad.click('#menuBtn');
  await pad.click('#fullscreen');
  await pad.waitForTimeout(300);
  check(await pad.$eval('#fsBack', (e) => e.hidden), 'no offer when full screen is closed from the menu');
} else console.log('skip full-screen checks: not available in this browser');
await pad.click('#menuBtn');
await pad.click('#stats');
await pad.waitForTimeout(300);
await shot(pad, 'pad-8-details');
await pad.click('#panelClose');

// Disconnect from the iPad: the laptop must notice and offer to pair again.
await pad.click('#menuBtn');
await pad.click('#repair');
await shot(pad, 'pad-9-confirm');
await pad.click('#doDisconnect');
await host.waitForFunction(() => /disconnected/i.test(document.querySelector('#statusText').textContent), null, { timeout: 15000 })
  .then(() => check(true, 'laptop shows "iPad disconnected"'), () => check(false, 'laptop shows "iPad disconnected"'));
await shot(host, 'host-7-lost');
await shot(pad, 'pad-10-after-disconnect');

if (errors.length) console.log('page errors:\n' + errors.join('\n'));
await browser.close();
server.close();
console.log(process.exitCode ? 'FAILED' : 'OK');
