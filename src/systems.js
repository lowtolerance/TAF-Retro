// The systems TAF-Retro knows. To add one: compile a libretro core into cores/, then describe it here.
import { PAD } from './engine.js';

const TWO = [['B', PAD.b], ['A', PAD.a]];
// shape: width over height on the screen it was made for. lines: how many the picture has. trim: rows a TV hid.
// buttons: from left to right, [label, bit, keys]. Without keys they get Z, X, C, B, Q, E in that order.
export const SYSTEMS = {
  gb: { name: 'Game Boy', short: 'GB', core: 'gambatte', files: ['gb'], shape: 10 / 9, lines: 144, buttons: TWO },
  gbc: { name: 'Game Boy Color', short: 'GBC', core: 'gambatte', files: ['gbc', 'cgb'], shape: 10 / 9, lines: 144, buttons: TWO },
  sgb: { name: 'Super Game Boy', short: 'SGB', core: 'mgba', files: ['sgb'], shape: 256 * 8 / 7 / 224, lines: 224,
    buttons: TWO, options: { mgba_gb_model: 'Super Game Boy', mgba_sgb_borders: 'ON', mgba_use_bios: 'OFF' } },
  gba: { name: 'Game Boy Advance', short: 'GBA', core: 'mgba', files: ['gba'], shape: 3 / 2, lines: 160, buttons: [...TWO, ['L', PAD.l, 'q'], ['R', PAD.r, 'e']] },
  nes: { name: 'NES', short: 'NES', core: 'fceumm', files: ['nes'], shape: 256 * 8 / 7 / 224, lines: 224, trim: 8, buttons: TWO },
  snes: { name: 'Super NES', short: 'SNES', core: 'lakesnes', files: ['sfc', 'smc'], shape: 256 * 8 / 7 / 224, lines: 224, trim: 8, buttons: [...TWO, ['Y', PAD.y], ['X', PAD.x], ['L', PAD.l], ['R', PAD.r]] },
  vb: { name: 'Virtual Boy', short: 'VB', core: 'vb', files: ['vb', 'vboy'], shape: 384 / 224, lines: 224,
    buttons: [['B', PAD.b, 'z'], ['A', PAD.a, 'x '], ['L', PAD.l, 'q'], ['R', PAD.r, 'e']], secondPad: 'ijkl' },
  min: { name: 'Pokémon mini', short: 'MIN', core: 'pokemini', files: ['min'], shape: 96 / 64, lines: 64,
    buttons: [...TWO, ['C', PAD.r], ['Shake', PAD.l, 'q']], options: { pokemini_video_scale: '1x' } },
  sms: { name: 'Master System', short: 'SMS', core: 'smsplus', files: ['sms', 'sg'], shape: 4 / 3, lines: 192, buttons: [['1', PAD.b], ['2', PAD.a]] },
  gg: { name: 'Game Gear', short: 'GG', core: 'smsplus', files: ['gg'], shape: 4 / 3, lines: 144, buttons: [['1', PAD.b], ['2', PAD.a]] },
  md: { name: 'Genesis', short: 'GEN', core: 'clownmdemu', files: ['gen', 'md', 'bin'], shape: 4 / 3, lines: 224, buttons: [['A', PAD.y], ['B', PAD.b], ['C', PAD.a], ['X', PAD.l, 'q'], ['Y', PAD.x, 'e'], ['Z', PAD.r, 'b']] },
  pce: { name: 'PC Engine', short: 'PCE', core: 'pcefast', files: ['pce'], shape: 4 / 3, lines: 232, buttons: [['II', PAD.b], ['I', PAD.a]] },
  sgx: { name: 'SuperGrafx', short: 'SGX', core: 'supergrafx', files: ['sgx'], shape: 4 / 3, lines: 243,
    buttons: [['II', PAD.b], ['I', PAD.a]], options: { sgx_forcesgx: 'enabled' } },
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
  if (system.secondPad) [...system.secondPad].forEach((key, i) => map.set(key, [PAD.l2, PAD.r2, PAD.l3, PAD.r3][i]));
  if (system.id === 'min') map.set('enter', PAD.a);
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
  if (system === SYSTEMS.min)
    return bytes.length <= 0x200000 && says(bytes, 0x2100, 'MN') ? system : null;
  if (system === SYSTEMS.vb)
    return bytes.length >= 256 && bytes.length <= 1 << 24 && !(bytes.length & (bytes.length - 1)) ? system : null;
  if (system === SYSTEMS.sgb)
    return bytes.length >= 0x150 && bytes.length <= (8 << 20) + 64 ? system : null;
  if (system === SYSTEMS.sgx)
    return bytes.length >= 8192 && bytes.length <= (2 << 20) + 512 && [0, 512].includes(bytes.length % 8192) ? system : null;
  if (system.core === 'gambatte' && bytes.length > 0x143) return bytes[0x143] & 0x80 ? SYSTEMS.gbc : SYSTEMS.gb;
  if (system === SYSTEMS.md) { // .md is also Markdown, and .bin is anything
    if (says(bytes, 0x100, 'SEGA') || says(bytes, 0x101, 'SEGA')) return SYSTEMS.md;
    return ending === 'bin' && [2048, 4096, 8192, 12288, 16384, 32768, 65536].includes(bytes.length) ? SYSTEMS.a26 : null;
  }
  return system;
}

// The same cartridge may be intentionally imported for a second core.
// Preserve all existing save names and keep incompatible states apart.
export const gameId = (hash, system) => hash.slice(0, 16) + (['sgb', 'sgx', 'vb', 'min'].includes(system.id) ? '_' + system.id : '');

/** What the emulator should call a game. Several look at the ending. */
export const nameFor = game => `${game.id}.${game.ending ?? SYSTEMS[game.system].files[0]}`;

/** "Some Game, The (USA) (Rev 1).gb" is "The Some Game". */
export function titleOf(file) {
  let name = file.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s*[([][^)\]]*[)\]]/g, '').trim();
  const the = name.match(/^(.*), (The|A|An)( - .*)?$/); if (the) name = `${the[2]} ${the[1]}${the[3] ?? ''}`;
  return name || file;
}
