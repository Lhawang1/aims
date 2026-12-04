'use strict';
/** Builds one SVG sprite from the Lucide icons the UI uses; served at /static/icons.svg. */
const fs = require('fs');
const path = require('path');

const NAMES = [
  'layout-dashboard', 'calendar-days', 'bell', 'circle-plus', 'search', 'eye', 'file-text', 'reply', 'user-check',
  'factory', 'landmark', 'clipboard-list', 'network', 'workflow', 'users', 'badge-check', 'shield-check', 'mail',
  'history', 'menu', 'log-out', 'key-round', 'chevron-down', 'upload', 'download', 'paperclip', 'plus', 'arrow-right',
  'user-plus', 'user-cog', 'building-2', 'list-ordered', 'message-square', 'clipboard-check', 'arrow-up', 'arrow-down', 'grip-vertical', 'lock', 'user', 'pencil', 'list-plus',
];
const dir = path.join(path.dirname(require.resolve('lucide-static/package.json')), 'icons');

let sprite = null;
function build() {
  if (sprite) return sprite;
  const symbols = NAMES.map((n) => {
    const svg = fs.readFileSync(path.join(dir, `${n}.svg`), 'utf8');
    const inner = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>')).trim();
    return `<symbol id="i-${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</symbol>`;
  });
  sprite = `<svg xmlns="http://www.w3.org/2000/svg">${symbols.join('')}</svg>`;
  return sprite;
}

// The sprite URL carries a version of the icon list, so browsers fetch the new sprite as soon as an icon is added
// (otherwise a cached sprite from yesterday shows blank icons for the new menu items).
const VERSION = require('crypto').createHash('sha1').update(NAMES.join(',')).digest('hex').slice(0, 8);
const SPRITE = `/static/icons.svg?v=${VERSION}`;
const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="${SPRITE}#i-${name}"/></svg>`;

module.exports = { build, icon, NAMES, SPRITE };
