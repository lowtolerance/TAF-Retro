// The systems TAF-Retro knows. To add one: compile a libretro core into cores/, then describe it here.
import { PAD } from './engine.js';

const TWO = [['B', PAD.b], ['A', PAD.a]];
// shape: width over height on the screen it was made for. lines: how many the picture has. trim: rows a TV hid.
// buttons: from left to right, [label, bit, keys]. Without keys they get Z, X, C, B, Q, E in that order.
export const SYSTEMS = {
  gb: { name: 'Game Boy', short: 'GB', core: 'gambatte', files: ['gb'], shape: 10 / 9, lines: 144, buttons: TWO },
  gbc: { name: 'Game Boy Color', short: 'GBC', core: 'gambatte', files: ['gbc', 'cgb'], shape: 10 / 9, lines: 144, buttons: TWO },
  gba: { name: 'Game Boy Advance', short: 'GBA', core: 'mgba', files: ['gba'], shape: 3 / 2, lines: 160, buttons: [...TWO, ['L', PAD.l, 'q'], ['R', PAD.r, 'e']] },
  nes: { name: 'NES', short: 'NES', core: 'fceumm', files: ['nes'], shape: 256 * 8 / 7 / 224, lines: 224, trim: 8, buttons: TWO },
  snes: { name: 'Super NES', short: 'SNES', core: 'lakesnes', files: ['sfc', 'smc'], shape: 256 * 8 / 7 / 224, lines: 224, trim: 8, buttons: [...TWO, ['Y', PAD.y], ['X', PAD.x], ['L', PAD.l], ['R', PAD.r]] },
  sms: { name: 'Master System', short: 'SMS', core: 'smsplus', files: ['sms', 'sg'], shape: 4 / 3, lines: 192, buttons: [['1', PAD.b], ['2', PAD.a]] },
  gg: { name: 'Game Gear', short: 'GG', core: 'smsplus', files: ['gg'], shape: 4 / 3, lines: 144, buttons: [['1', PAD.b], ['2', PAD.a]] },
  md: { name: 'Genesis', short: 'GEN', core: 'clownmdemu', files: ['gen', 'md', 'bin'], shape: 4 / 3, lines: 224, buttons: [['A', PAD.y], ['B', PAD.b], ['C', PAD.a], ['X', PAD.l, 'q'], ['Y', PAD.x, 'e'], ['Z', PAD.r, 'b']] },
  pce: { name: 'PC Engine', short: 'PCE', core: 'pcefast', files: ['pce'], shape: 4 / 3, lines: 232, buttons: [['II', PAD.b], ['I', PAD.a]] },
  a26: { name: 'Atari 2600', short: '2600', core: 'stella2014', files: ['a26', 'bin'], shape: 4 / 3, lines: 210, buttons: [['Fire', PAD.b, 'zjxk ']] },
  a78: { name: 'Atari 7800', short: '7800', core: 'prosystem', files: ['a78'], shape: 4 / 3, lines: 223, buttons: [['1', PAD.b], ['2', PAD.a]] },
  ngp: { name: 'Neo Geo Pocket', short: 'NGP', core: 'ngp', files: ['ngp', 'ngc'], shape: 160 / 152, lines: 152, buttons: [['A', PAD.b], ['B', PAD.a]] },
  ws: { name: 'WonderSwan', short: 'WS', core: 'wswan', files: ['ws', 'wsc'], shape: 224 / 144, lines: 144, buttons: TWO },
  // Sixteen keys, laid out as 1234 QWER ASDF ZXCV. Its big pixels are worth keeping square.
  chip8: { name: 'CHIP-8', short: 'CHIP', core: 'chip8', files: ['ch8', 'sc8', 'xo8'], shape: 2, lines: 64, buttons: [['4', PAD.b, 'j'], ['6', PAD.a, 'k ']], keypad: 'x123qweasdzc4rfv', slack: 1.6 },
};
for (const [id, system] of Object.entries(SYSTEMS)) system.id = id;

const PLACES = ['zj', 'xk ', 'cl', 'b', 'q', 'e'];
/** Which key presses which button of this system: a Map from key names to bits. */
export function keysFor(system) {
  const map = new Map([['up', PAD.up], ['w', PAD.up], ['down', PAD.down], ['s', PAD.down], ['left', PAD.left], ['a', PAD.left], ['right', PAD.right], ['d', PAD.right], ['enter', PAD.start], ['tab', PAD.select], ['backspace', PAD.select]]);
  system.buttons.forEach(([, bit, keys], i) => { for (const key of keys ?? PLACES[i]) map.set(key, bit); });
  return map;
}
const spell = keys => { const all = [...keys].map(k => k === ' ' ? 'Space' : k.toUpperCase()); return all.length > 1 ? `${all.slice(0, -1).join(', ')} or ${all.at(-1)}` : all[0]; };
/** The same as lines of text, for people. */
export const buttonHelp = system => system.buttons.map(([name, , keys], i) => ({ text: name, value: spell(keys ?? PLACES[i]) }));

/** What the four grays of a plain Game Boy look like. */
export const SHADES = [
  { name: 'Gray', options: { gambatte_gb_colorization: 'disabled' } },
  { name: 'Pocket', options: { gambatte_gb_colorization: 'internal', gambatte_gb_internal_palette: 'GB - Pocket' } },
  { name: 'Pea green', options: { gambatte_gb_colorization: 'internal', gambatte_gb_internal_palette: 'GB - DMG' } },
  { name: 'Backlight', options: { gambatte_gb_colorization: 'internal', gambatte_gb_internal_palette: 'GB - Light' } },
  { name: 'As on a Color', options: { gambatte_gb_colorization: 'GBC' } },
];

const says = (bytes, at, text) => [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));
/** Which system a file is for, or null. Where the name could mean several things, the file itself decides. */
export function systemOf(file, bytes) {
  const ending = file.toLowerCase().split('.').at(-1), system = Object.values(SYSTEMS).find(s => s.files.includes(ending));
  if (!system || !bytes) return system ?? null;
  if (system.core === 'gambatte' && bytes.length > 0x143) return bytes[0x143] & 0x80 ? SYSTEMS.gbc : SYSTEMS.gb;
  if (system === SYSTEMS.md) { // .md is also Markdown, and .bin is anything
    if (says(bytes, 0x100, 'SEGA') || says(bytes, 0x101, 'SEGA')) return SYSTEMS.md;
    return ending === 'bin' && [2048, 4096, 8192, 12288, 16384, 32768, 65536].includes(bytes.length) ? SYSTEMS.a26 : null;
  }
  return system;
}

/** What the emulator should call a game. Several look at the ending. */
export const nameFor = game => `${game.id}.${game.ending ?? SYSTEMS[game.system].files[0]}`;

/** "Some Game, The (USA) (Rev 1).gb" is "The Some Game". */
export function titleOf(file) {
  let name = file.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s*[([][^)\]]*[)\]]/g, '').trim();
  const the = name.match(/^(.*), (The|A|An)( - .*)?$/); if (the) name = `${the[2]} ${the[1]}${the[3] ?? ''}`;
  return name || file;
}
