// Injected before page scripts. Replaces the cameras and screen capture with canvases, so a test can
// "hold up" a QR image to a camera (window.__setCam(dataUrl)) and share a fake slide.
(() => {
  const cam = document.createElement('canvas');
  cam.width = 1280; cam.height = 720;
  const g = cam.getContext('2d');
  let img = null, f = 0;
  window.__setCam = (url) => new Promise((ok) => { const i = new Image(); i.onload = () => { img = i; ok(); }; i.src = url; });
  window.__clearCam = () => { img = null; };
  setInterval(() => {
    g.fillStyle = `hsl(${(f++ * 3) % 360} 10% 30%)`;
    g.fillRect(0, 0, cam.width, cam.height);
    if (img) {
      const s = Math.min(cam.width / img.width, cam.height / img.height) * 0.8;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, cam.width, cam.height);
      g.drawImage(img, (cam.width - img.width * s) / 2, (cam.height - img.height * s) / 2, img.width * s, img.height * s);
    }
  }, 50);
  const slide = document.createElement('canvas');
  slide.width = 1920; slide.height = 1080;
  const s = slide.getContext('2d');
  setInterval(() => {
    s.fillStyle = '#f4f1ea'; s.fillRect(0, 0, 1920, 1080);
    s.fillStyle = '#223'; s.font = 'bold 96px sans-serif'; s.fillText('Q3 roadmap', 140, 220);
    s.font = '54px sans-serif';
    ['Ship pairing redesign', 'Pen input on Windows', 'Fullscreen iPad mode'].forEach((t, i) => s.fillText(`• ${t}`, 160, 400 + i * 110));
  }, 100);
  const md = navigator.mediaDevices;
  if (!md) return;
  const realGUM = md.getUserMedia.bind(md);
  md.getUserMedia = async (c) => {
    if (window.__camDenied) throw new DOMException('Permission denied', 'NotAllowedError');
    // Ask for the real (fake-device) camera too: Chromium reveals real LAN addresses only to pages
    // that hold a camera permission, as a real browser would.
    try { (await realGUM({ video: true })).getTracks().forEach((t) => t.stop()); } catch {}
    return cam.captureStream(20);
  };
  // A real capture reports what was shared; window.__surface picks it ('monitor' by default).
  md.getDisplayMedia = async () => {
    const st = slide.captureStream(15);
    const t = st.getVideoTracks()[0], get = t.getSettings.bind(t);
    t.getSettings = () => ({ ...get(), width: 1920, height: 1080, displaySurface: window.__surface || 'monitor' });
    return st;
  };
})();
