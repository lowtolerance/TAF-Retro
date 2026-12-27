// The browser host. The app is the same one that runs in a terminal. Here TAF hands over its cell
// grid, and this file paints it, feeds in keys and touches, and plays the sound.
import './shims.js';
import { nativeDisplay } from './display.js';
import { browserInput } from './app/controller.js';
import { TerminalSession } from '@lowtolerance/taf/session';
import { runApp } from '@lowtolerance/taf/runtime';
import { EventEmitter } from 'node:events';
import { createRetro } from './app/app.js';
import { Keyboard } from './app/keyboard.js';
import { gameId, keysFor, systemOf, titleOf } from './app/systems.js';

const $ = id => document.getElementById(id), canvas = $('screen'), ctx = canvas.getContext('2d', { alpha: false });
const touch = matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('touch', touch);

// ---- painting ----
const pack = c => 0xff000000 | (c & 255) << 16 | c & 0xff00 | c >> 16 & 255; // to the canvas byte order
const SHELL = 0x0c1020, INK = 0xedf3ff, color = (c, base) => c < 0 ? base : c & 0xffffff;
// Every block character as a 2 by 6 grid, which holds halves, quarters and sixths exactly.
const BLOCKS = new Map([[' ', 0]]), LINES = new Map([['─', 3], ['│', 12], ['╭', 10], ['╮', 9], ['╰', 6], ['╯', 5]]); // left 1, right 2, up 4, down 8
[...' ▘▝▀▖▌▞▛▗▚▐▜▄▙▟█'].forEach((ch, m) => { let bits = 0; for (let y = 0; y < 6; y++) for (let x = 0; x < 2; x++) if (m >> (y < 3 ? 0 : 2) + x & 1) bits |= 1 << 2 * y + x; BLOCKS.set(ch, bits); });
for (let i = 0; i < 60; i++) { let m = i + 1; if (m >= 21) m++; if (m >= 42) m++; let bits = 0; for (let y = 0; y < 6; y++) for (let x = 0; x < 2; x++) if (m >> 2 * (y >> 1) + x & 1) bits |= 1 << 2 * y + x; BLOCKS.set(String.fromCodePoint(0x1fb00 + i), bits); }
const small = document.createElement('canvas'), sctx = small.getContext('2d', { alpha: false });
let image, px, grid = null, visible;
function paint() {
  if (!grid && !display.active) return;
  const dpr = Math.min(3, devicePixelRatio || 1), W = Math.round(canvas.clientWidth * dpr), H = Math.round(canvas.clientHeight * dpr);
  if (!W || !H) return;
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const preview = !state.playing && previewDisplay.active;
  const mode = display.active || preview ? 'pixels' : 'text';
  if (canvas.dataset.display !== mode) canvas.dataset.display = mode;
  if (display.paint(ctx, W, H)) { visible = grid = null; return; }
  visible = grid;
  const { cols, rows, ch, fg, bg } = grid;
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
  if (preview) previewDisplay.paint(ctx, W, H);
}
let asked = false;
const later = () => { if (!asked) { asked = true; requestAnimationFrame(() => { asked = false; paint(); }); } };

const makeCanvas = () => document.createElement('canvas');
const display = nativeDisplay(makeCanvas, later), previewDisplay = nativeDisplay(makeCanvas);

// ---- the terminal this page pretends to be ----
// Big cells for reading, small ones for playing: enough that every line of the game is drawn.
let state = {};
function size() {
  const w = Math.max(1, $('stage').clientWidth), h = Math.max(1, $('stage').clientHeight), style = canvas.style;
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
  reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  constructor() { super(); Object.assign(this, size()); }
  write(cells) { display.clear(); grid = cells; later(); return true; }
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
    const system = systemOf(file.name, bytes);
    if (!system || bytes.length > 33 << 20) continue;
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
    const id = gameId(hash, system);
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
const input = browserInput(keyboard, () => state);
const tap = name => { input.event('tap', name, true); input.event('tap', name, false); };
function selectMode(native) {
  display.enabled = previewDisplay.enabled = native;
  updateMode();
  if (!state.playing) page?.emit('key', {name:'resize'}); // refresh a still preview too
  canvas.focus();
}
function updateMode() {
  $('text').setAttribute('aria-pressed', String(!display.enabled));
  $('pixels').setAttribute('aria-pressed', String(display.enabled));
}
$('text').onclick = () => selectMode(false);
$('pixels').onclick = () => selectMode(true);
$('action').onclick = () => {
  canvas.focus();
  if (state.playing) tap('escape'); else $('file').click();
};

// Only the last frame actually painted owns the hit map. TAF also validates
// its revision at delivery, including after a resize or a screen change.
function pointer(e) {
  if (state.playing || !visible?.pointerRevision || !page || e.ctrlKey) return;
  const wheel = e.type === 'wheel';
  if (wheel ? !e.deltaY : !e.isPrimary || e.button !== 0) return;
  const box = canvas.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const col = Math.floor((e.clientX - box.left) * visible.cols / box.width);
  const row = Math.floor((e.clientY - box.top) * visible.rows / box.height);
  e.preventDefault();
  if (!wheel && !state.typing) canvas.focus();
  page.emit('pointer', {kind: 'pointer', revision: visible.pointerRevision, col, row,
    action: wheel ? 'wheel' : 'press', button: wheel ? null : 0, deltaRows: wheel ? Math.sign(e.deltaY) : 0,
    shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey});
}
canvas.addEventListener('pointerdown', pointer);
canvas.addEventListener('wheel', pointer, { passive: false });

// Native input lets a phone bring up its soft keyboard. Mirror replacements
// (including paste and the clear button) as regular shelf editing operations.
const search = $('search');
let entered = '';
search.addEventListener('focus', () => { if (!state.typing) tap('/'); });
search.addEventListener('input', () => {
  const next = search.value.slice(0, 40);
  let same = 0;
  while (same < next.length && next[same] === entered[same]) same++;
  for (let i = same; i < entered.length; i++) tap('backspace');
  for (const ch of next.slice(same)) tap(ch);
  entered = next;
});
const NAMES = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'enter', Escape: 'escape', Tab: 'tab', Backspace: 'backspace', PageUp: 'pageup', PageDown: 'pagedown', Home: 'home', End: 'end' };
const pressed = new Map();
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
  if (e.target instanceof HTMLButtonElement && ['Enter', ' ', 'Tab'].includes(e.key)) return;
  if (e.target === search && !['Enter', 'Escape', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
  if (e.key === 'F4') { e.preventDefault(); if (!e.repeat) selectMode(!display.enabled); return; }
  const name = NAMES[e.key] ?? (/^F[123]$/.test(e.key) ? e.key.toLowerCase() : e.key.length === 1 ? e.key.toLowerCase() : null);
  if (!name) return;
  e.preventDefault();
  if (e.repeat || pressed.has(e.code)) return;
  if (name === 'o' && !state.playing && !state.typing) return $('file').click();
  const key = name === 'tab' && e.shiftKey ? 'backtab' : name;
  pressed.set(e.code, key); input.event(e.code, key, true);
});
addEventListener('keyup', e => { const name = pressed.get(e.code); if (name) { pressed.delete(e.code); input.event(e.code, name, false); } });
const letGo = () => {
  input.reset(); pressed.clear();
  for (const button of document.querySelectorAll('#pads .on')) button.classList.remove('on');
};
addEventListener('blur', letGo);
document.addEventListener('visibilitychange', () => { if (document.hidden) { letGo(); if (state.playing && !state.menu) tap('escape'); } });

const buzz = () => { try { navigator.vibrate?.(8); } catch {} };
function press(b) {
  let on = null;
  const set = down => {
    if (!down && !on) return;
    if (down) { on = b.name || b.dataset.key; buzz(); if (on === 'add') { on = null; return; } input.event(b, on, true); } else { input.event(b, on, false); on = null; }
    b.classList.toggle('on', down);
  };
  b.addEventListener('pointerdown', e => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch {} set(true); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, () => set(false));
  b.addEventListener('click', e => {
    if (b.name === 'add') $('file').click();
    else if (!e.detail) tap(b.name || b.dataset.key); // accessibility activation
  });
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
// Independent pointer capture lets both direction pads and a face button
// stay held at once. The right pad maps up, left, down, right to I J K L.
function directionPad(cross, secondary = false) {
  const on = new Set();
  let id = null;
  const directions = ['up', 'left', 'down', 'right'];
  const edge = (direction, down) => {
    const key = secondary ? state.system?.secondPad?.[directions.indexOf(direction)] : direction;
    input.event(cross.id + ':' + direction, key, down);
  };
  const want = names => {
    for (const n of [...on]) if (!names.includes(n)) { on.delete(n); edge(n, false); }
    for (const n of names) if (!on.has(n)) { on.add(n); edge(n, true); buzz(); }
    for (const i of cross.children) i.classList.toggle('on', on.has(i.className.split(' ')[0]));
  };
  const move = e => {
    const r = cross.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1, far = Math.hypot(x, y);
    if (far < 0.18) return want([]);
    const single = !state.playing || state.menu, ax = Math.abs(x) / far, ay = Math.abs(y) / far, need = single ? 0.708 : 0.42; // corners press two
    want([ay > need && (y < 0 ? 'up' : 'down'), ax > need && (x < 0 ? 'left' : 'right')].filter(Boolean));
  };
  cross.addEventListener('pointerdown', e => {
    if (id !== null || e.button !== 0) return;
    e.preventDefault(); id = e.pointerId;
    try { cross.setPointerCapture(id); } catch {}
    move(e);
  });
  cross.addEventListener('pointermove', e => { if (e.pointerId === id) move(e); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) cross.addEventListener(n, e => {
    if (e.pointerId === id) { id = null; want([]); }
  });
  const reset = () => { id = null; want([]); };
  addEventListener('blur', reset);
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
  return reset;
}
const leftPad = directionPad($('cross')), rightPad = directionPad($('right-cross'), true);
new ResizeObserver(() => { page ? page.resize() : later(); }).observe($('stage'));

/** The four small buttons say what they do right now. */
function label() {
  const playing = state.playing, system = playing && !state.menu ? state.system : null;
  rounds(system);
  document.body.classList.toggle('playing', !!playing);
  document.body.classList.toggle('dual', !!system?.secondPad);
  $('action').textContent = playing ? state.menu ? 'Back' : 'Menu' : 'Add game';
  const set = (id, text, key) => { const b = $(id); if (b.textContent !== text) b.textContent = text; b.name = key; };
  if (system?.id === 'min') {
    set('select', 'Power', 'tab');
    set('begin', 'A', 'x');
  } else {
    set('select', playing ? 'Select' : 'System', 'tab');
    set('begin', playing ? state.menu ? 'Choose' : 'Start' : state.resume ? 'Resume' : 'Play', 'enter');
  }
  if (playing) {
    if (state.system.keypad || state.menu) set('third', 'Keys', 'f1');
    else set('third', 'Rewind', 'r');
    set('fourth', state.menu ? 'Back' : 'Menu', 'escape');
  } else {
    if (state.typing) set('third', 'Clear', 'escape');
    else set('third', 'Favorite', 'f');
    set('fourth', 'Add game', 'add');
  }
}

const hint = game => game?.about || (game?.by ? 'by ' + game.by : 'Tap a title to select, tap again to play');
let page;
async function start() {
  await openStore();
  shelf = (await (await fetch('./games.json')).json()).map(g => ({ ...g, load: () => g.pack ? once(roms, 'tiny', () => fetchBytes('./roms/tiny.bin')).then(all => all.slice(g.pack[0], g.pack[0] + g.pack[1])) : once(roms, g.id, () => fetchBytes(`./roms/${g.id}.bin`)) }));
  page = new Page();
  const stats = now => {
    const before = state;
    state = window.retroStats = now;
    if (before.playing !== now.playing || before.menu !== now.menu || before.typing !== now.typing || before.system?.id !== now.system?.id) {
      input.reset(); leftPad(); rightPad();
      label();
      page.resize();
      if (touch && now.typing) search.focus();
      if (!now.typing) search.blur();
    } else if (before.resume !== now.resume) label();
    if (!now.playing && now.query !== undefined && now.query !== entered) search.value = entered = now.query;
    // A failed canvas allocation in either path switches both back to text.
    if (display.enabled !== previewDisplay.enabled) display.enabled = previewDisplay.enabled = false;
    const source = now.playing ? display : previewDisplay;
    const size = source.active ? source.resolution + ' px' : page.cols + ' × ' + page.rows + ' cells';
    const status = now.playing ? now.system.name + (now.menu ? ' · Paused' : ' · ' + size) : size;
    if ($('status').textContent !== status) $('status').textContent = status;
    if (now.picked !== before.picked || now.playing !== before.playing)
      canvas.setAttribute('aria-label', now.playing ? now.system.name : 'Game library, ' + (now.picked ?? 'no selection'));
    if ($('pixels').getAttribute('aria-pressed') !== String(display.enabled)) updateMode();
  };
  label();
  let destination = /^\/retro(?:\/|$)/.test(location.pathname) ? location.pathname : undefined;
  for (;;) { // leaving the shelf brings it back: a page has nowhere else to go
    const session = new TerminalSession(page, { mouse: true });
    // In-process rendering is independent of TAF's network cell transport budget.
    const end = await runApp(session, createRetro({ games, core, storage, destination }), {
      keyboard, sound, display, previewDisplay, blocks: 'sextant', paints: 60, link: { maxFPS: 60 },
      stats, note, browser: true, touch, ...(touch && { hint }),
    });
    input.reset();
    destination = undefined;
    if (page.closed) return end;
    visible = null;
    page.close(); page = new Page();
  }
}
start().finally(() => input.dispose()).catch(error => { note(`TAF-Retro stopped: ${error.message}`); console.error(error); });
