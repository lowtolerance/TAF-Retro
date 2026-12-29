// Both palettes use dark backgrounds. Keep classic background indices below 8.
import { hex } from '@lowtolerance/taf/term/screen';
import { charWidth, strWidth } from '@lowtolerance/taf/term/width';
import { dim } from './pixels.js';
import { buttonHelp } from './systems.js';

const colors = {
  shell: ['0c1020', 0], panel: ['141c30', 0], dark: ['060913', 0], line: ['303d59', 8],
  text: ['edf3ff', 15], quiet: ['9eafcb', 7], mint: ['53f4cf', 14], red: ['ff846c', 4],
  warm: ['ffcc73', 11], lit: ['060913', 15], select: ['53f4cf', 3], button: ['22314d', 4],
};
import {tier} from './chrome.js'
const indexed = {shell:233,panel:234,dark:232,line:238,text:231,quiet:249,mint:80,red:210,warm:221,lit:232,select:80,button:237}
export const inks = (classic, caps) => ({

  ...Object.fromEntries(Object.entries(colors).map(([name, [color, index]]) => [name, classic ? index : hex(color)])),
  ...(classic ? {} : tier(caps) === 1 ? indexed :
    tier(caps) === 3 ? {mint:hex('89ffdf'),select:hex('89ffdf')} : {}),
  classic,
});

// A file name may include wide glyphs. Clip by cells, preserving the next column.
export function cut(text, width) {
  if (width <= 0) return '';
  if (strWidth(text) <= width) return text;
  const dots = width > 2 ? '..' : '';
  let out = '', remaining = width - dots.length;
  for (const ch of text) {
    remaining -= charWidth(ch);
    if (remaining < 0) break;
    out += ch;
  }
  return out.trimEnd() + dots;
}

/** A window over the picture. Keep the focused command visible even at 20x6. */
export function panel(s, rows, ink, { foot = '', wide = 0, scroll = null } = {}) {
  const w = Math.min(s.cols, Math.max(wide + 2, foot.length + 4, 20));
  const h = Math.min(s.rows, rows.length + 2), x = s.cols - w >> 1, y = s.rows - h >> 1;
  if (!ink.classic) dim(s, 0, 0, s.cols, s.rows, 0.32);
  s.box(x, y, w, h, { fg: ink.mint, bg: ink.panel }, { kind: ink.classic ? 'single' : 'round' });
  const room = Math.max(0, h - 2), on = rows.findIndex(r => r.on);
  const top = Math.max(0, Math.min(rows.length - room, scroll ?? on - Math.floor(room / 2)));
  rows.slice(top, top + room).forEach((r, i) => {
    const at = y + 1 + i, bg = r.on ? ink.select : ink.panel, fg = r.on ? ink.lit : r.quiet ? ink.quiet : ink.text;
    if (r.title) {
      s.center(at, cut(r.text, w - 4), { fg: r.quiet ? ink.quiet : ink.mint, bg }, x, w);
      return;
    }
    if (r.on) {
      s.fill(x + 1, at, w - 2, 1, ' ', { bg });
      s.put(x + 1, at, '>', { fg, bg });
    }
    const value = cut(r.value ?? '', Math.max(w - 6 - strWidth(r.text), Math.floor((w - 6) / 2)));
    s.put(x + 2, at, cut(r.text, w - 4 - (value ? strWidth(value) + 1 : 0)), { fg, bg });
    if (value) s.put(x + w - 2 - strWidth(value), at, value, { fg: r.on ? ink.lit : ink.warm, bg });
  });
  if (scroll !== null && rows.length > room) foot = w < 30 ? 'Up/Dn  Esc' : 'Up/Down scroll  Esc back';
  if (foot) s.center(y + h - 1, ' ' + cut(foot, w - 4) + ' ', { fg: ink.quiet, bg: ink.panel }, x, w);
  return { x, y, w, h, top };
}

export const shelfHelp = [
  { text: 'GAME LIBRARY', title: true },
  { text: 'Choose a game', value: 'Up / Down' }, { text: 'Jump a page', value: 'PgUp / PgDn' },
  { text: 'Change system', value: 'Left / Right' }, { text: 'Play or resume', value: 'Enter' },
  { text: 'Find a game', value: '/' }, { text: 'Clear search', value: 'Esc' },
  { text: 'Favorite', value: 'F' }, { text: 'Favorites', value: '1' }, { text: 'Recently played', value: '2' },
  { text: 'All games', value: '0' }, { text: 'Live previews', value: 'P' },
  { text: 'Game controls', value: 'F1 in game' }, { text: 'Leave', value: 'Q' },
  { text: 'github.com/lowtolerance/TAF-Retro', title: true, quiet: true },
];

/** All the keys. In a game the buttons are the ones that system has. */
export const helpFor = system => [
  { text: system ? `${system.name.toUpperCase()} BUTTONS` : 'BUTTONS', title: true },
  { text: 'Direction pad', value: 'arrows or W A S D' }, ...buttonHelp(system ?? { buttons: [['B'], ['A']] }),
  ...system?.secondPad ? [{ text: 'Right pad', value: 'I J K L' }] : [],
  { text: system?.id === 'min' ? 'A' : 'Start', value: 'Enter' },
  { text: system?.id === 'min' ? 'Power' : 'Select', value: 'Tab or Backspace' },
  ...system?.keypad ? [{ text: 'Keypad', value: '1-4, Q-R, A-F, Z-V' }] : [],
  { text: '', title: true }, { text: 'WHILE PLAYING', title: true },
  { text: 'Menu', value: 'Esc' }, { text: 'Save, load', value: 'F2, F3' }, ...system?.keypad ? [] : [{ text: 'Rewind', value: 'R' }, { text: 'Fast forward', value: 'F' }, { text: 'Closer view', value: 'V' }],
  { text: 'Brightness', value: 'G' }, { text: 'Mute', value: 'M' }, { text: 'Block size', value: 'Ctrl+B' }, { text: 'Leave', value: 'Ctrl+X' },
  { text: '', title: true }, { text: 'github.com/lowtolerance/TAF-Retro', title: true, quiet: true },
];
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const spent = seconds => seconds < 60 ? 'under a minute' : seconds < 5400 ? plural(Math.round(seconds / 60), 'minute') : `${(seconds / 3600).toFixed(1).replace('.0', '')} hours`;
export function ago(then, now = Date.now()) {
  const m = Math.floor((now - then) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${plural(m, 'minute')} ago` : m < 1440 ? `${plural(Math.floor(m / 60), 'hour')} ago` : `${plural(Math.floor(m / 1440), 'day')} ago`;
}
