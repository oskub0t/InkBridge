import { installIcons } from './icons.js';

installIcons();
// Point at the likely device: iPads report a touch-capable Mac, laptops a fine pointer.
const touch = navigator.maxTouchPoints > 1 && !matchMedia('(pointer: fine)').matches;
const mine = document.getElementById(touch ? 'roleIpad' : 'roleLaptop');
mine.classList.add('mine');
mine.parentElement.prepend(mine);
