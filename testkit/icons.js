// Pictograms in one family: 24 x 24 grid, 2 px rounded strokes, drawn for this app.
// Installed once as an inline sprite; pages use <svg class="i"><use href="#i-name"/></svg>.
const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const icons = {
  // An iPad on its side, with its front camera dot.
  ipad: `<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><circle cx="12" cy="7.4" r=".6" fill="currentColor"/>`,
  // An iPad showing a code.
  'ipad-code': `<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M8 9h3v3H8zM13 9h3v3h-3zM8 14h3M13 14h1v1M16 14v1"/>`,
  // The back of an iPad: its camera.
  'ipad-back': `<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><rect x="4.8" y="7.2" width="4.2" height="4.2" rx="1.2"/><circle cx="6.9" cy="9.3" r=".6" fill="currentColor"/>`,
  laptop: `<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>`,
  // A laptop with its webcam lit.
  webcam: `<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/><circle cx="12" cy="8" r="1.4" fill="currentColor" stroke="none"/>`,
  'laptop-code': `<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20M8.5 8h2.5v2.5H8.5zM13 8h2.5v2.5H13zM8.5 12.8h2.5M13 12.8h1"/>`,
  arrow: `<path d="M5 12h14M13 6l6 6-6 6"/>`,
  check: `<path d="M5 12.5l4.5 4.5L19 7"/>`,
  cross: `<path d="M6 6l12 12M18 6L6 18"/>`,
  retry: `<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v5h-5"/>`,
  pen: `<path d="M4 20l4.2-1L19 8.2a2.1 2.1 0 0 0-3-3L5.2 15.8z"/><path d="M14.5 6.7l3 3"/>`,
  eye: `<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>`,
  finger: `<path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V11m0-1.5a1.5 1.5 0 0 1 3 0V11m0-.5a1.5 1.5 0 0 1 3 0v3.5c0 4-2.5 6.5-6 6.5-2.6 0-4.2-1.4-5.6-3.6L4.6 13a1.5 1.5 0 0 1 2.4-1.8L9 13.5"/>`,
  expand: `<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>`,
  shrink: `<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>`,
  info: `<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.2"/>`,
  erase: `<path d="M8.5 19.5h11M5 15.5l8.5-8.5a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L12 18.5a3.5 3.5 0 0 1-2.5 1H8.2L5 16.3a.6.6 0 0 1 0-.8z"/>`,
  unlink: `<path d="M9.5 14.5l-2 2a3 3 0 0 1-4.2-4.2l2-2M14.5 9.5l2-2a3 3 0 0 1 4.2 4.2l-2 2M4 4l16 16"/>`,
  link: `<path d="M10 14a3.5 3.5 0 0 0 5 0l3.5-3.5a3.5 3.5 0 0 0-5-5L12 7"/><path d="M14 10a3.5 3.5 0 0 0-5 0l-3.5 3.5a3.5 3.5 0 0 0 5 5L12 17"/>`,
  monitor: `<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 16v4"/>`,
  copy: `<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>`,
  more: `<circle cx="5.5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="18.5" cy="12" r="1.4" fill="currentColor"/>`,
  rotate: `<rect x="3" y="9" width="13" height="11" rx="2"/><path d="M13 3.5a7 7 0 0 1 7 7M20 6.5v4h-4"/>`,
};

export function installIcons() {
  if (document.getElementById('i-sprite')) return;
  const sym = Object.entries(icons).map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 24 24" ${S}>${v}</symbol>`).join('');
  const holder = document.createElement('div');
  holder.innerHTML = `<svg id="i-sprite" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" class="sprite">${sym}</svg>`;
  document.body.prepend(holder.firstChild);
}
