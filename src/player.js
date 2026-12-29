import { livePalette } from './chrome.js';
// Playing one game: time, buttons, saves, and the menu over the picture.
import { runView } from '@lowtolerance/taf/ui/view';
import { frameStepper, paintGate } from './timing.js';
import { Rewind } from './rewind.js';
import { retroSound } from './audio.js';
import { Core, PAD } from './engine.js';
import { BLOCKS, PixelSurface } from './pixels.js';
import { SYSTEMS, SHADES, keysFor, nameFor } from './systems.js';
import { Pace } from './link.js';
import { helpFor, ago, inks, panel } from './ui.js';

const MOVES = PAD.up | PAD.down | PAD.left | PAD.right;
const SPEEDS = [1, 2, 4], VIEWS = ['whole', 'top', 'middle', 'bottom'], SLOTS = 4;
const REWIND = 1200, MARKS = 60, MARK_BYTES = 12 << 20; // rewind: twenty seconds, in steps as fine as the memory allows

/** The largest area of this shape, preferring one where every game pixel gets the same width. */
export function fit(cols, rows, shape, across = 0, slack = 1.2) {
  let w = Math.max(1, Math.min(cols, Math.round(rows * 2 * shape)));
  const even = across && Math.floor(w * 2 / across) * across / 2;
  if (even && w < even * slack) w = even;
  const h = Math.max(1, Math.min(rows, Math.round(w / 2 / shape)));
  return { x: cols - w >> 1, y: rows - h >> 1, w, h };
}

/** What part of the frame to show, in an area of a given size. */
export function cropFor(system, { width, height }, area, view = 'whole') {
  const trim = system.trim ?? 0, whole = { x: 0, y: trim, w: width, h: height - trim * 2 };
  if (view === 'whole') return whole;
  const h = Math.min(whole.h, Math.round(whole.h * system.shape * area.h * 2 / area.w));
  return { ...whole, h, y: trim + Math.round((whole.h - h) * { top: 0, middle: 0.5, bottom: 1 }[view]) };
}

export const names = game => ({ battery: `${game.id}.srm`, last: `${game.id}.last`, slot: n => `${game.id}.${n}` });

/**
 * Play a game until the caller goes back. settings are kept between games by whoever calls this.
 * Returns { reason: 'back' | 'left', seconds }.
 */
export async function playGame(ui, { game, rom, module, storage, settings, clock = () => performance.now(), pace }) {
  const { keyboard, sound = retroSound(ui.services.audio), link, stats, paints = 30 } = ui.services;
  const palette = livePalette(ui, inks);
  let style = palette();
  const system = SYSTEMS[game.system], KEYS = keysFor(system), plain = game.system === 'gb', files = names(game);
  const shades = () => plain ? SHADES[settings.shades % SHADES.length].options : {};
  const core = new Core({ module, rom, name: nameFor(game), options: { ...system.options, ...shades(), ...game.options } });
  const surface = new PixelSurface();
  pace ??= new Pace(link, clock); // one count of what is on its way, however many screens share the line
  const frames = [null, null]; // copies of the last two, to blend
  let markEvery = REWIND / MARKS;
  const marks = new Rewind(MARKS, MARK_BYTES), held = new Map(), down = new Set(); // held: button -> frame it comes up again
  let speed = 1, menu = null, help = false, scroll = 0, toast = null, latched = 0, rewinding = false, stepped = 0, sinceMark = 0, turn = 0, seconds = 0;
  let saved = storage.read(files.battery);
  if (saved) core.battery = saved;
  const last = storage.read(files.last);
  core.run(); // some cores only take a saved moment once they have started
  if (last && core.load(last)) say('Back where you left off');
  function say(text) { toast = { text, until: clock() + 2500 }; }

  function keep() {
    const now = core.battery;
    if (!now || saved && now.every((v, i) => v === saved[i]) || !saved && !now.some(v => v !== now[0])) return;
    storage.write(files.battery, now); saved = now;
  }
  const slotInfo = () => { const at = settings.slots?.[game.id]?.[settings.slot]; return at ? ago(at) : 'empty'; };
  function saveSlot() {
    storage.write(files.slot(settings.slot), core.save());
    ((settings.slots ??= {})[game.id] ??= {})[settings.slot] = Date.now(); settings.changed?.();
    say(`Saved in slot ${settings.slot}`);
  }
  function loadSlot() {
    const bytes = storage.read(files.slot(settings.slot));
    if (!bytes) return say(`Slot ${settings.slot} is empty`);
    say(core.load(bytes) ? `Loaded slot ${settings.slot}` : 'This save is from another version'); marks.clear();
  }
  function rewind() { const mark = marks.pop(); if (!mark) { rewinding = false; return say('No more to rewind'); } core.load(mark); step(0); sinceMark = 0; say('Rewind'); }

  // A keypad key that is also a direction or a button counts once, as that.
  const pads = () => { let bits = 0; if (system.keypad) { for (const name of down) if (!KEYS.has(name) && name.length === 1) bits |= 1 << system.keypad.indexOf(name) & 0xffff; for (const [name, until] of tapped) if (core.frames < until) bits |= 1 << system.keypad.indexOf(name); else tapped.delete(name); } return bits; };
  const tapped = new Map(), onPad = name => name.length === 1 && !!system.keypad?.includes(name) && !KEYS.has(name);
  function buttons() {
    let bits = latched;
    for (const name of down) bits |= KEYS.get(name) ?? 0;
    for (const [bit, until] of held) if (core.frames < until) bits |= bit; else held.delete(bit);
    if (bits & PAD.left && bits & PAD.right) bits &= ~(PAD.left | PAD.right); // no real pad can do this, and some games break
    if (bits & PAD.up && bits & PAD.down) bits &= ~(PAD.up | PAD.down);
    return bits;
  }
  function step(bits) {
    if (!core.run(bits, pads())) return;
    const f = core.frame, to = turn ^= 1;
    if (frames[to]?.pixels.length !== f.pixels.length) frames[to] = { ...f, pixels: f.pixels.slice() }; else { frames[to].pixels.set(f.pixels); Object.assign(frames[to], { width: f.width, height: f.height, pitch: f.pitch }); }
  }

  const choose = (list, now, by) => list[(list.indexOf(now) + by + list.length) % list.length];
  const rows = () => [
    { id: 'go', text: 'Keep playing' },
    { id: 'save', text: 'Save', value: `slot ${settings.slot}`, turn: by => { settings.slot = (settings.slot - 1 + by + SLOTS) % SLOTS + 1; } },
    { id: 'load', text: 'Load', value: `slot ${settings.slot}, ${slotInfo()}`, turn: by => { settings.slot = (settings.slot - 1 + by + SLOTS) % SLOTS + 1; } },
    { id: 'speed', text: 'Speed', value: `${speed}x`, turn: by => { speed = choose(SPEEDS, speed, by); } },
    { id: 'view', text: 'View', value: settings.view === 'whole' ? 'whole picture' : `closer, ${settings.view}`, turn: by => { settings.view = choose(VIEWS, settings.view, by); surface.reset(); } },
    ...plain ? [{ id: 'shades', text: 'Shades', value: SHADES[settings.shades].name, turn: by => { settings.shades = (settings.shades + by + SHADES.length) % SHADES.length; for (const [k, v] of Object.entries(shades())) core.option(k, v); step(0); step(0); } }] : [],
    { id: 'light', text: 'Brightness', value: `${settings.light}`, turn: by => { settings.light = Math.max(1, Math.min(5, settings.light + by)); } },
    ...style.classic ? [] : [{ id: 'blocks', text: 'Block size', value: settings.blocks, turn: by => { settings.blocks = choose(BLOCKS, settings.blocks, by); } }],
    ...keyboard?.real ? [] : [{ id: 'taps', text: 'Direction keys', value: settings.latch ? 'stay down' : 'tap', turn: () => { settings.latch = !settings.latch; latched = 0; } }],
    ...sound ? [{ id: 'mute', text: 'Sound', value: settings.mute ? 'off' : 'on', turn: () => { settings.mute = !settings.mute; } }] : [],
    { id: 'keys', text: 'Keys' }, { id: 'reset', text: 'Start over' }, { id: 'back', text: 'Back to the games' },
  ];
  /** Returns 'back' to leave. */
  function pick(row) {
    if (row.turn && row.id !== 'save' && row.id !== 'load') { row.turn(1); settings.changed?.(); return; }
    if (row.id === 'keys') { scroll = 0; help = true; return; }
    if (row.id === 'back') return 'back';
    menu = null;
    if (row.id === 'save') saveSlot();
    if (row.id === 'load') loadSlot();
    if (row.id === 'reset') { core.reset(); marks.clear(); }
  }
  const letGo = () => { down.clear(); held.clear(); tapped.clear(); latched = 0; rewinding = false; };

  function key(name, isDown, ctrl = false) { // isDown is undefined when a terminal reports only presses
    if (name.length === 1) name = name.toLowerCase();
    if (isDown === false) { down.delete(name); if (name === 'r') rewinding = false; return; }
    if (name === 'f12' || ctrl && name === 'x') return 'left';
    if (help) {
      const page = Math.max(1, ui.rows - 2);
      const delta = { up: -1, down: 1, pageup: -page, pagedown: page }[name];
      if (delta && helpFor(system).length > page) scroll = Math.max(0, Math.min(helpFor(system).length - page, scroll + delta));
      else help = false;
      return;
    }
    if (name === 'f1' || name === '?') { letGo(); scroll = 0; help = true; return; }
    if (ctrl && name === 'b') { if (!style.classic) { settings.blocks = choose(BLOCKS, settings.blocks, 1); say(`Block size: ${settings.blocks}`); } return; }
    if (menu) {
      const list = rows(), row = list[menu.at = Math.min(menu.at, list.length - 1)];
      if (name === 'escape' || name === 'p') menu = null;
      else if (name === 'up' || name === 'w') menu.at = (menu.at - 1 + list.length) % list.length;
      else if (name === 'down' || name === 's') menu.at = (menu.at + 1) % list.length;
      else if (name === 'left' || name === 'a') { row.turn?.(-1); settings.changed?.(); }
      else if (name === 'right' || name === 'd') { row.turn?.(1); settings.changed?.(); }
      else if (name === 'enter' || name === ' ' || name === 'x' || name === 'k') return pick(row);
      else if (name === 'z' || name === 'j') menu = null;
      return;
    }
    if (name === 'escape' || name === 'p') { letGo(); menu = { at: 0 }; return; }
    if (name === 'f2') return void saveSlot();
    if (name === 'f3') return void loadSlot();
    // A press and release can arrive in one controller batch. Let even
    // the shortest real press reach one core frame. CHIP-8 takes R/F/V
    // before the shortcuts, and tap-only clients retain their longer pulse.
    if (onPad(name)) {
      if (isDown) down.add(name);
      tapped.set(name, Math.max(tapped.get(name) ?? 0, core.frames + (isDown ? 1 : 8)));
      return;
    }
    if (name === 'r') { if (isDown) rewinding = true; rewind(); stepped = clock(); return; }
    if (name === 'f') { speed = speed === 1 ? 4 : 1; return; }
    if (name === 'v') { settings.view = choose(VIEWS, settings.view, 1); surface.reset(); say(settings.view === 'whole' ? 'Whole picture' : `Closer: ${settings.view}`); return; }
    if (name === 'g') { settings.light = settings.light % 5 + 1; say(`Brightness ${settings.light}`); return; }
    if (name === 'm' && sound) { settings.mute = !settings.mute; say(settings.mute ? 'Sound off' : 'Sound on'); return; }
    const bit = KEYS.get(name);
    if (!bit) return;
    if (isDown) {
      down.add(name);
      held.set(bit, Math.max(held.get(bit) ?? 0, core.frames + 1));
      return;
    }
    // No releases. A tap is one short press, and a held key repeats it. In the other mode a
    // direction stays down until it is pressed again or another one is.
    if (bit & MOVES) {
      if (settings.latch) { latched = latched === bit ? 0 : bit; return; }
      for (const b of held.keys()) if (b & MOVES && b !== bit) held.delete(b);
      held.set(bit, core.frames + 9);
    } else {
      for (const [b, until] of held) if (b & MOVES) held.set(b, Math.max(until, core.frames + 24)); // keep moving through a jump
      held.set(bit, core.frames + 7);
    }
  }

  const display = ui.services.display;
  let showingPixels = false;
  function paint() {
    const { classic, indexed, ink } = style;
    const { screen: s } = ui, frame = frames[turn] ?? core.frame;
    s.clear({ bg: ink.dark });
    if (toast && clock() > toast.until) toast = null;
    const note = rewinding ? 'Rewinding' : toast?.text ?? (speed > 1 ? `${speed}x` : '');
    const gamma = 0.7 + settings.light * 0.15;
    ui.services.note?.(menu || help ? '' : note);
    if (display) {
      // The browser draws notes outside its canvas. A terminal with no
      // separate overlay switches to cells until the notice has expired.
      if (!classic && display.enabled !== false && frame && !menu && !help && (!note || ui.services.note) && settings.view === 'whole') {
        s.hideCursor();
        if (display.show(frame, ui.cols, ui.rows, { system, brightness: settings.light, gamma })) {
          showingPixels = true;
          pace.sent();
          return;
        }
      }
      display.clear();
      if (showingPixels) surface.reset();
      showingPixels = false;
    }
    if (frame) {
      const full = { x: 0, y: 0, w: ui.cols, h: ui.rows }, area = settings.view === 'whole' ? fit(ui.cols, ui.rows, system.shape, frame.width, system.slack) : full, crop = cropFor(system, frame, area, settings.view);
      if (area.x > 0 && !classic) s.fill(0, 0, ui.cols, ui.rows, ' ', { bg: ink.dark });
      surface.draw(s, { ...frame, before: paints < 50 && frames[turn ^ 1]?.pixels, crop }, area, { blocks: settings.blocks, classic, indexed, quality: pace.quality, gamma });
    }
    if (note && !ui.services.note && !menu && !help) s.put(1, ui.rows - 1, ` ${note} `, { fg: ink.lit, bg: ink.red });
    if (menu) panel(s, [{ text: game.title, title: true }, { text: `${system.short}  /  PAUSED`, title: true, quiet: true }, ...rows().map((r, i) => ({ ...r, on: i === menu.at }))], ink, { wide: 38, foot: 'arrows, Enter, Esc' });
    if (help) panel(s, helpFor(system), ink, { wide: 38, scroll, foot: 'Esc back' });
    s.hideCursor(); ui.flush(); pace.sent();
  }

  let checked = clock(), marked = checked, dirty = true, gameTime = 0;
  const allow = paintGate();
  const advance = frameStepper(core.fps, () => {
    for (let i = 0; i < speed; i++) {
      step(buttons());
      if (sound && !settings.mute && speed === 1) sound.push(core.sound, core.rate);
      if (++sinceMark >= markEvery) {
        sinceMark = 0;
        const mark = core.save();
        marks.push(mark);
        const count = Math.max(1, Math.min(MARKS, Math.floor(MARK_BYTES / mark.length)));
        markEvery = Math.min(60, Math.round(REWIND / count));
      }
    }
    seconds += 1 / core.fps;
    dirty = true;
  });

  const audible = () => !menu && !help && !settings.mute && speed === 1 && !rewinding;
  function press(ctx, name, down, ctrl) {
    dirty = true;
    const before = audible();
    const reason = key(name, down, ctrl);
    if (before && !audible()) sound?.stop?.();
    if (reason) ctx.exit({ reason, seconds });
    return reason;
  }
  // Keep TAF's input and update timer alive in menus for release-aware
  // controllers, but advance neither the cartridge nor audio while paused.
  function update(dt, tick, actions, ctx) {
    for (const k of keyboard?.take() ?? []) if (press(ctx, k.name, k.down)) return;
    const now = clock();
    if (!menu && !help && !link?.paused) {
      if (!rewinding) advance(gameTime += dt);
      else if (now - stepped > 70) { stepped = now; rewind(); dirty = true; }
    }
    if (now - checked > 5000) {
      checked = now;
      keep();
      if (!menu && !help && now - marked > 15000) { marked = now; storage.write(files.last, core.save()); }
    }
  }

  // A ViewHost delegates the single input reader to the app. Its flush
  // chooses exactly one output: a managed image, a cell grid or no write.
  // An unconditional ui.flush() would erase the image and bypass door ACKs.
  let simulation;
  const host = {
    signal: ui.signal,
    get cols() { return ui.cols; }, get rows() { return ui.rows; },
    get screen() { return ui.screen; }, get inputPending() { return ui.inputPending; },
    key: (ms, cancel) => ui.key(ms, cancel),
    flush() {
      const next = palette();
      if (next !== style) {
        // The classic menu omits block size. Preserve the selected command
        // by identity so a tier change cannot turn a keypress into "reset".
        const selected = menu && rows()[menu.at]?.id;
        style = next;
        if (menu) menu.at = Math.max(0, rows().findIndex(row => row.id === selected));
        surface.reset();
        dirty = true;
      }
      const paintFPS = Math.min(paints, link?.maxFPS ?? ui.capabilities?.maxFPS ?? 60);
      if (dirty && allow(clock(), paintFPS, pace)) { paint(); dirty = false; }
      stats?.({ playing: true, system, menu: !!menu || help, painted: pace.painted, skipped: pace.skipped,
        quality: pace.quality, latency: pace.latency, frames: core.frames, buttons: buttons(), toast: toast?.text,
        tick: simulation.tick, dropped: simulation.dropped, paintFPS });
    },
  };
  const tickRate = Math.round(core.fps);
  try {
    return await runView(host, ctx => { simulation = ctx.simulation; return null; }, {
      clear: false, coalesceFrames: true, now: link?.wallClock ?? clock,
      simulation: { tickRate, maxFPS: tickRate, maxSteps: 4, update },
      actions: {
        up: ['up', 'w'], down: ['down', 's'], left: ['left', 'a'], right: ['right', 'd'],
        tab: ['tab', 'backspace'], escape: ['escape', 'p'], f1: ['f1', '?'],
      },
      onAction({ name }, ctx) { press(ctx, name); },
      onResize() { surface.reset(); dirty = true; },
      onKey({ key: event }, ctx) {
        if (event.name === 'unknown') { if (event.seq === '\x1b[0n') pace.heard(); return; }
        press(ctx, event.name === 'char' ? event.ch : event.name === 'space' ? ' ' : event.name, undefined, event.ctrl);
      },
    });
  } finally { // also when the line drops
    try { display?.clear(); } catch {} // disconnected transport
    sound?.stop?.(); ui.services.note?.('');
    try { keep(); storage.write(files.last, core.save()); } catch {}
  }
}
