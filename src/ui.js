// The look: a gray plastic shell, a dark screen lens, dark red buttons and blue lettering.
import { rgb } from '@lowtolerance/taf/term/screen';
import { dim } from './pixels.js';
import { buttonHelp } from './systems.js';

const paint = (color, index) => ({ color, index });
const INK = {
  shell: paint(rgb(200, 196, 188), 7), text: paint(rgb(44, 42, 52), 0), quiet: paint(rgb(112, 108, 112), 8), blue: paint(rgb(42, 48, 134), 4),
  red: paint(rgb(150, 24, 78), 5), lit: paint(rgb(255, 255, 255), 15), lens: paint(rgb(70, 70, 82), 0), dark: paint(rgb(22, 22, 28), 0),
  lamp: paint(rgb(255, 60, 60), 9), off: paint(rgb(120, 60, 66), 1), pale: paint(rgb(190, 188, 200), 7),
};
/** Colors for this terminal: exact, or one of the classic 16. */
export const inks = classic => ({ ...Object.fromEntries(Object.entries(INK).map(([k, v]) => [k, classic ? v.index : v.color])), classic });

export const cut = (text, n) => text.length <= n ? text : n < 3 ? text.slice(0, Math.max(0, n)) : `${text.slice(0, n - 2).trimEnd()}..`;

/** A window over the picture. rows: { text, value, title, on, quiet } */
export function panel(s, rows, ink, { foot = '', wide = 0, scroll = null } = {}) {
  const inner = Math.min(s.cols - 2, Math.max(wide, foot.length + 2, ...rows.map(r => r.text.length + (r.value !== undefined ? r.value.length + 3 : 0) + (r.title ? 2 : 5))));
  const w = inner + 2, h = Math.min(s.rows, rows.length + 2), x = s.cols - w >> 1, y = Math.max(0, s.rows - h >> 1);
  if (!ink.classic) dim(s, x + 1, y + 1, w, h, 0.4);
  s.box(x, y, w, h, { fg: ink.quiet, bg: ink.shell }, { kind: ink.classic ? 'single' : 'round' });
  const room = h - 2, on = rows.findIndex(r => r.on), top = Math.max(0, Math.min(rows.length - room, scroll ?? on - room + 2));
  rows.slice(top, top + room).forEach((r, i) => {
    const at = y + 1 + i, bg = r.on ? ink.red : ink.shell, fg = r.on ? ink.lit : r.quiet ? ink.quiet : ink.text;
    if (r.on) s.fill(x + 1, at, inner, 1, ' ', { bg });
    if (r.title) return void s.put(x + 1 + (inner - r.text.length >> 1), at, r.text, { fg: r.quiet ? ink.quiet : ink.blue, bg });
    s.put(x + 3, at, cut(r.text, inner - 4), { fg, bg });
    if (r.value !== undefined) s.put(x + inner - r.value.length, at, r.value, { fg: r.on ? ink.lit : ink.blue, bg });
  });
  if (foot) s.put(x + (w - foot.length - 2 >> 1), y + h - 1, ` ${foot} `, { fg: ink.quiet, bg: ink.shell });
  return { x, y, w, h, top };
}

/** All the keys. In a game the buttons are the ones that system has. */
export const helpFor = system => [
  { text: system ? `${system.name.toUpperCase()} BUTTONS` : 'BUTTONS', title: true },
  { text: 'Direction pad', value: 'arrows or W A S D' }, ...buttonHelp(system ?? { buttons: [['B'], ['A']] }), { text: 'Start', value: 'Enter' }, { text: 'Select', value: 'Tab or Backspace' },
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
