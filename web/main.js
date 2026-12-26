// The browser host. The app is the same one that runs in a terminal. Here TAF hands over its cell
// grid, and this file paints it, feeds in keys and touches, and plays the sound.
import { TerminalSession } from '@lowtolerance/taf/session';
import { runApp } from '@lowtolerance/taf/runtime';
import { EventEmitter } from 'node:events';
import { createRetro } from './app/app.js';
import { Keyboard } from './app/keyboard.js';
import { keysFor, systemOf, titleOf } from './app/systems.js';

const $ = id => document.getElementById(id), canvas = $('screen'), ctx = canvas.getContext('2d', { alpha: false });
const touch = matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('touch', touch);

// ---- painting ----
const pack = c => 0xff000000 | (c & 255) << 16 | c & 0xff00 | c >> 16 & 255; // to the canvas byte order
const SHELL = 0xc8c4bc, INK = 0x2c2a34, color = (c, base) => c < 0 ? base : c & 0xffffff;
// Every block character as a 2 by 6 grid, which holds halves, quarters and sixths exactly.
const BLOCKS = new Map([[' ', 0]]), LINES = new Map([['─', 3], ['│', 12], ['╭', 10], ['╮', 9], ['╰', 6], ['╯', 5]]); // left 1, right 2, up 4, down 8
[...' ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█'].forEach((ch, m) => { let bits = 0; for (let y = 0; y < 6; y++) for (let x = 0; x < 2; x++) if (m >> (y < 3 ? 0 : 2) + x & 1) bits |= 1 << 2 * y + x; BLOCKS.set(ch, bits); });
for (let i = 0; i < 60; i++) { let m = i + 1; if (m >= 21) m++; if (m >= 42) m++; let bits = 0; for (let y = 0; y < 6; y++) for (let x = 0; x < 2; x++) if (m >> 2 * (y >> 1) + x & 1) bits |= 1 << 2 * y + x; BLOCKS.set(String.fromCodePoint(0x1fb00 + i), bits); }
const small = document.createElement('canvas'), sctx = small.getContext('2d', { alpha: false });
let image, px, grid = null;
function paint() {
  if (!grid) return;
  const { cols, rows, ch, fg, bg } = grid, dpr = Math.min(3, devicePixelRatio || 1), W = Math.round(canvas.clientWidth * dpr), H = Math.round(canvas.clientHeight * dpr);
  if (!W || !H) return;
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  if (!px || small.width !== cols * 2 || small.height !== rows * 6) { small.width = cols * 2; small.height = rows * 6; image = sctx.createImageData(cols * 2, rows * 6); px = new Uint32Array(image.data.buffer); }
  const words = [], line = cols * 2;
  for (let i = 0, y = 0; y < rows; y++) for (let x = 0; x < cols; x++, i++) {
    const g = ch[i], bits = BLOCKS.get(g), b = pack(color(bg[i], SHELL)), f = bits ? pack(color(fg[i], INK)) : b;
    if (bits === undefined && g) words.push(i);
    for (let j = 0, at = y * 6 * line + x * 2; j < 6; j++, at += line) { px[at] = bits >> 2 * j & 1 ? f : b; px[at + 1] = bits >> 2 * j + 1 & 1 ? f : b; }
  }
  sctx.putImageData(image, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, W, H);
  const cw = W / cols, rh = H / rows, thick = Math.max(1, Math.round(dpr));
  ctx.font = `bold ${Math.min(cw * 1.66, rh * 0.9)}px "DejaVu Sans Mono", Menlo, Consolas, monospace`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const i of words) {
    const x = i % cols * cw, y = Math.floor(i / cols) * rh, g = ch[i], part = LINES.get(g);
    ctx.fillStyle = '#' + color(fg[i], INK).toString(16).padStart(6, '0');
    if (!part) { ctx.fillText(g, x + cw / 2, y + rh * .53); continue; }
    const mx = Math.round(x + cw / 2), my = Math.round(y + rh / 2), x0 = Math.floor(x), x1 = Math.ceil(x + cw), y0 = Math.floor(y), y1 = Math.ceil(y + rh);
    if (part & 1) ctx.fillRect(x0, my, mx - x0 + thick, thick); if (part & 2) ctx.fillRect(mx, my, x1 - mx, thick);
    if (part & 4) ctx.fillRect(mx, y0, thick, my - y0 + thick); if (part & 8) ctx.fillRect(mx, my, thick, y1 - my);
  }
}
let asked = false;
const later = () => { if (!asked) { asked = true; requestAnimationFrame(() => { asked = false; paint(); }); } };

// ---- the terminal this page pretends to be ----
// Big cells for reading, small ones for playing: enough that every line of the game is drawn.
let state = {};
function size() {
  const w = $('stage').clientWidth, h = $('stage').clientHeight, style = canvas.style;
  style.height = style.top = style.width = style.left = '';
  if (state.playing && !state.menu) {
    // Only as many rows and columns as the picture needs. TAF allows 300 by 120.
    const high = Math.min(h, Math.ceil(w / state.system.shape)), wide = Math.min(w, Math.ceil(high * state.system.shape));
    Object.assign(style, { height: `${high}px`, top: `${h - high >> 1}px`, width: `${wide}px`, left: `${w - wide >> 1}px` });
    const tall = high / (state.system.lines > 160 ? Math.ceil(state.system.lines / 3) : state.system.lines / 2); // sixths or halves of a cell for each line
    return { cols: Math.max(20, Math.min(300, Math.round(wide / tall * 2))), rows: Math.max(10, Math.min(120, Math.round(high / tall))) };
  }
  const cell = Math.max(w < 700 ? 7.4 : 9, w / 150);
  return { cols: Math.max(44, Math.min(300, Math.floor(w / cell))), rows: Math.max(14, Math.min(120, Math.floor(h / cell / 2))) };
}
class Page extends EventEmitter {
  kind = 'page'; cells = true; closed = false;
  constructor() { super(); Object.assign(this, size()); }
  write(cells) { grid = cells; later(); return true; }
  resize() { const s = size(); if (s.cols !== this.cols || s.rows !== this.rows) { Object.assign(this, s); this.emit('resize', s); } later(); }
  close() { if (!this.closed) { this.closed = true; this.emit('close'); } }
}

// ---- sound: a steady stream, resampled to what the device plays ----
let audio, gain, next = 0, part = 0, lastL = 0, lastR = 0, pendingL = [], pendingR = [];
const wake = () => { try { if (!audio) { audio = new AudioContext({ latencyHint: 'interactive' }); gain = audio.createGain(); gain.gain.value = 0.7; gain.connect(audio.destination); } if (audio.state !== 'running') audio.resume(); } catch {} };
const sound = {
  push(samples, rate) {
    if (audio?.state !== 'running') return;
    // Play a touch faster or slower to stay a twentieth of a second ahead.
    const ahead = next - audio.currentTime, step = rate / audio.sampleRate * (1 + Math.max(-0.01, Math.min(0.01, (ahead - 0.06) * 0.15)));
    for (let i = 0; i < samples.length; i += 2) {
      const l = samples[i] / 32768, r = samples[i + 1] / 32768;
      for (; part < 1; part += step) { pendingL.push(lastL + (l - lastL) * part); pendingR.push(lastR + (r - lastR) * part); }
      part -= 1; lastL = l; lastR = r;
    }
    if (pendingL.length < audio.sampleRate / 70) return;
    if (ahead > 0.2) { pendingL = []; pendingR = []; return; }
    const buffer = audio.createBuffer(2, pendingL.length, audio.sampleRate); buffer.getChannelData(0).set(pendingL); buffer.getChannelData(1).set(pendingR);
    if (ahead < 0.005) next = audio.currentTime + 0.05;
    const source = audio.createBufferSource(); source.buffer = buffer; source.connect(gain); source.start(next);
    next += buffer.duration; pendingL = []; pendingR = [];
  },
  stop() { pendingL = []; pendingR = []; lastL = lastR = 0; },
};
for (const n of ['pointerdown', 'pointerup', 'keydown']) addEventListener(n, wake, true); // a page may only make sound after you touch it

// ---- saves and your own games, in this browser ----
const files = new Map(), own = new Map(); let db = null;
const done = request => new Promise((ok, no) => { request.onsuccess = () => ok(request.result); request.onerror = () => no(request.error); });
async function openStore() {
  try {
    const request = indexedDB.open('taf-retro', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('files'); request.result.createObjectStore('games'); };
    db = await done(request);
    for (const [name, map] of [['files', files], ['games', own]]) { const s = db.transaction(name).objectStore(name), [keys, values] = await Promise.all([done(s.getAllKeys()), done(s.getAll())]); keys.forEach((k, i) => map.set(k, values[i])); }
  } catch { db = null; } // a private window: everything lasts until it closes
}
const put = (name, key, value) => { try { const s = db?.transaction(name, 'readwrite').objectStore(name); value === undefined ? s?.delete(key) : s?.put(value, key); } catch {} };
const storage = {
  read: name => files.get(name) ?? null,
  write(name, bytes) { const copy = Uint8Array.from(bytes); files.set(name, copy); put('files', name, copy); },
  remove(name) { files.delete(name); put('files', name); },
};

// ---- the games ----
let shelf = [], fresh = false;
const mine = ({ id, name, bytes }) => ({ id, title: titleOf(name), system: systemOf(name, bytes).id, ending: name.toLowerCase().split('.').at(-1), about: 'Your own file. It stays in this browser.', load: () => bytes });
const games = Object.assign(() => [...shelf, ...[...own.values()].map(mine)], { changed: () => { const f = fresh; fresh = false; return f; } });
const roms = new Map(), cores = new Map();
const fetchBytes = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`Could not load it (${r.status})`); return new Uint8Array(await r.arrayBuffer()); };
const once = (map, key, make) => { if (!map.has(key)) map.set(key, make().catch(error => { map.delete(key); throw error; })); return map.get(key); };
const core = name => once(cores, name, async () => WebAssembly.compile(await fetchBytes(`./cores/${name}.wasm`)));
async function add(list) {
  let added = 0;
  for (const file of list) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!systemOf(file.name, bytes) || bytes.length > 33 << 20) continue;
    const id = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
    if (!shelf.some(g => g.id === id)) { const entry = { id, name: file.name, bytes }; own.set(id, entry); put('games', id, entry); }
    added++;
  }
  fresh = true;
  note(added ? `Added ${added} game${added === 1 ? '' : 's'}` : 'No game I know in there'); setTimeout(() => note(''), 2500);
}
const note = text => { if ($('note').textContent !== text) $('note').textContent = text; };
$('file').addEventListener('change', e => { add([...e.target.files]); e.target.value = ''; });
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); add([...e.dataTransfer.files]); });

// ---- keys and touch ----
const keyboard = new Keyboard(); keyboard.real = true;
const NAMES = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'enter', Escape: 'escape', Tab: 'tab', Backspace: 'backspace', PageUp: 'pageup', PageDown: 'pagedown', Home: 'home', End: 'end' };
const pressed = new Map();
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const name = NAMES[e.key] ?? (/^F[123]$/.test(e.key) ? e.key.toLowerCase() : e.key.length === 1 ? e.key.toLowerCase() : null);
  if (!name) return;
  e.preventDefault();
  if (e.repeat || pressed.has(e.code)) return;
  if (name === 'o' && !state.playing && !state.typing) return $('file').click();
  pressed.set(e.code, name); keyboard.event(name === 'tab' && e.shiftKey ? 'backtab' : name, true);
});
addEventListener('keyup', e => { const name = pressed.get(e.code); if (name) { pressed.delete(e.code); keyboard.event(name, false); } });
const letGo = () => { for (const name of pressed.values()) keyboard.event(name, false); pressed.clear(); };
addEventListener('blur', letGo);
document.addEventListener('visibilitychange', () => { if (document.hidden) { letGo(); if (state.playing && !state.menu) keyboard.event('escape', true); } });

const buzz = () => { try { navigator.vibrate?.(8); } catch {} };
function press(b) {
  let on = null;
  const set = down => {
    if (!!on === down) return;
    if (down) { on = b.name || b.dataset.key; buzz(); if (on === 'add') { on = null; return; } keyboard.event(on, true); } else { keyboard.event(on, false); on = null; }
    b.classList.toggle('on', down);
  };
  b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch {} set(true); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, () => set(false));
  b.addEventListener('click', () => { if (b.name === 'add') $('file').click(); });
  b.addEventListener('keydown', e => e.stopPropagation());
}
for (const b of document.querySelectorAll('[data-key]')) press(b);
let round = '';
/** The round buttons are the ones the game's own controller had. */
function rounds(system) {
  const id = system?.id ?? ''; if (round === id && $('round').children.length) return; round = id;
  const keys = system && keysFor(system), all = system ? system.buttons.map(([name, bit]) => [name, [...keys].find(([, b]) => b === bit)[0]]) : [['B', 'z'], ['A', 'x']];
  const order = all.length > 2 ? [...all.slice(all.length === 4 ? 2 : 3), ...all.slice(0, all.length === 4 ? 2 : 3)] : all;
  $('round').className = all.length > 2 ? `many ${all.length === 4 ? 'four' : ''}` : '';
  $('round').replaceChildren(...order.map(([name, key]) => { const b = document.createElement('button'), s = document.createElement('span'); s.textContent = name; b.dataset.key = key; b.append(s); if (name.length > 2) b.style.fontSize = '15px'; press(b); return b; }));
}
{
  const cross = $('cross'), on = new Set(); let id = null;
  const want = names => {
    for (const n of [...on]) if (!names.includes(n)) { on.delete(n); keyboard.event(n, false); }
    for (const n of names) if (!on.has(n)) { on.add(n); keyboard.event(n, true); buzz(); }
    for (const i of cross.children) i.classList.toggle('on', on.has(i.className.split(' ')[0]));
  };
  const move = e => {
    const r = cross.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1, far = Math.hypot(x, y);
    if (far < 0.18) return want([]);
    const single = !state.playing || state.menu, ax = Math.abs(x) / far, ay = Math.abs(y) / far, need = single ? 0.708 : 0.42; // corners press two
    want([ay > need && (y < 0 ? 'up' : 'down'), ax > need && (x < 0 ? 'left' : 'right')].filter(Boolean));
  };
  cross.addEventListener('pointerdown', e => { e.preventDefault(); id = e.pointerId; try { cross.setPointerCapture(id); } catch {} move(e); });
  cross.addEventListener('pointermove', e => { if (e.pointerId === id) move(e); });
  for (const n of ['pointerup', 'pointercancel']) cross.addEventListener(n, () => { id = null; want([]); });
}
new ResizeObserver(() => { page ? page.resize() : later(); }).observe($('stage'));

/** The four small buttons say what they do right now. */
function label() {
  const playing = state.playing; rounds(playing && !state.menu ? state.system : null);
  document.body.classList.toggle('playing', !!playing);
  const set = (id, text, key) => { const b = $(id); if (b.textContent !== text) b.textContent = text; b.name = key; };
  set('select', playing ? 'Select' : 'System', 'tab'); set('begin', playing ? 'Start' : 'Play', 'enter');
  set('third', playing ? 'Rewind' : 'Favorite', playing ? 'r' : 'f'); set('fourth', playing ? 'Menu' : 'Add game', playing ? 'escape' : 'add');
}

const hint = game => touch ? game?.about ?? '' : 'Enter play   F favorite   / search   Tab system   O add a game   F1 keys';
let page;
async function start() {
  await openStore();
  shelf = (await (await fetch('./games.json')).json()).map(g => ({ ...g, load: () => g.pack ? once(roms, 'tiny', () => fetchBytes('./roms/tiny.bin')).then(all => all.slice(g.pack[0], g.pack[0] + g.pack[1])) : once(roms, g.id, () => fetchBytes(`./roms/${g.id}.bin`)) }));
  page = new Page();
  const stats = now => { const before = state; state = window.retroStats = now; if (before.playing !== now.playing || before.menu !== now.menu) { label(); page.resize(); } };
  label();
  for (;;) { // leaving the shelf brings it back: a page has nowhere else to go
    const session = new TerminalSession(page);
    const end = await runApp(session, createRetro({ games, core, storage }), { keyboard, sound, blocks: 'sextant', paints: 60, stats, note, hint });
    if (page.closed) return end;
    page.close(); page = new Page();
  }
}
start().catch(error => { note(`TAF-Retro stopped: ${error.message}`); console.error(error); });
