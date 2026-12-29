import { livePalette } from './chrome.js';
// One independent shelf, preview and set of controls per caller.
import { Core } from './engine.js';
import { PixelSurface } from './pixels.js';
import { SYSTEMS, SHADES, nameFor } from './systems.js';
import { Pace } from './link.js';
import { playGame, cropFor, fit, names } from './player.js';
import { inks, shelfHelp } from './ui.js';
import { frameStepper, paintGate } from './timing.js';
import { paintShelf, shelfLayout } from './shelf.js';

const DWELL = 250, SHOW = 25000;
const RECORD = 'library.json';
const encode = value => new TextEncoder().encode(JSON.stringify(value));
const decode = bytes => JSON.parse(new TextDecoder().decode(bytes));
const order = new Intl.Collator('en', { numeric: true });

/**
 * games: a list, or a function that returns one, of { id, title, system, load() }.
 * core(name) returns the compiled emulator. storage(ui) keeps this caller's saves.
 * A host can grant keyboard, link, sound/audio, colors, blocks, previews, paints and stats.
 */
export function createRetro({ games, core, storage, destination, clock = () => performance.now() }) {
  return async function retro(ui) {
    const { keyboard, link, stats, paints = 30, blocks } = ui.services;
    const palette = livePalette(ui, inks);
    let style = palette();
    const store = typeof storage === 'function' ? storage(ui) : storage;
    let record;
    try { record = decode(store.read(RECORD)); } catch {}
    if (!record || typeof record !== 'object') record = {};
    record.games ??= {};
    const settings = record.settings = {
      slot: 1, view: 'whole', shades: 0, light: 2, latch: false, mute: false, blocks: 'quadrant',
      ...record.settings, ...(blocks && { blocks }),
    };
    const remember = () => { try { store.write(RECORD, encode(record)); } catch {} };
    Object.defineProperty(settings, 'changed', { value: remember, enumerable: false });
    const about = game => record.games[game.id] ??= {};
    const known = game => record.games[game.id] ?? {};
    const readGames = () => typeof games === 'function' ? games() : games;
    let all = await readGames(), tab = 0, at = 0, top = 0, query = '', typing = false;
    let layout = shelfLayout(ui.cols, ui.rows), help = null, toast = '', repeat = null, launches = 0;
    let preview = null, rested = clock(), dirty = true;
    let reduced = ui.reducedMotion, previews = !reduced && settings.previews !== false;
    const enabled = () => ui.services.previews !== false && previews;
    const previewDisplay = ui.services.previewDisplay;
    const surface = new PixelSurface(), pace = new Pace(link, clock), allow = paintGate();

    // Keep the identity of the tab when an imported file adds a new system.
    function categories() {
      const systems = new Set(all.map(g => g.system));
      return [
        { id: 'all', name: 'All', of: () => true },
        ...Object.values(SYSTEMS).filter(s => systems.has(s.id))
          .map(s => ({ id: s.id, name: s.name, short: s.short, of: g => g.system === s.id })),
        { id: 'favorites', name: 'Favorites', short: 'Fav', of: g => known(g).favorite },
        { id: 'recent', name: 'Recent', of: g => known(g).last, by: (a, b) => known(b).last - known(a).last },
      ];
    }
    let tabs = categories();
    function list() {
      const { of, by } = tabs[tab], words = query.toLowerCase().split(/\s+/).filter(Boolean);
      return all.filter(g => of(g) && words.every(w =>
        [g.title, g.by, SYSTEMS[g.system].name, SYSTEMS[g.system].short].join(' ').toLowerCase().includes(w)
      )).sort(by ?? ((a, b) => order.compare(a.title, b.title)));
    }
    let shelf = list(), targets = [], revision = 0, pointer, viewport;
    const picked = () => shelf[at];
    const invalidate = () => { dirty = true; revision++; };
    function move(to) {
      at = Math.max(0, Math.min(shelf.length - 1, to));
      if (preview?.game !== picked()) { preview = null; rested = clock(); }
      toast = '';
      invalidate();
    }
    function sort(keep = picked()) {
      shelf = list();
      move(keep ? shelf.findIndex(g => g.id === keep.id) : 0);
    }
    function change(index) {
      tab = (index + tabs.length) % tabs.length;
      top = 0;
      sort(null);
    }
    function favorite() {
      const game = picked();
      if (!game) return;
      const saved = about(game), was = at;
      saved.favorite = !saved.favorite;
      remember();
      sort(game);
      if (!shelf.includes(game)) move(was);
      toast = game.title + (saved.favorite ? ' added to favorites' : ' removed from favorites');
    }

    async function look(game) {
      const mine = preview = { game, core: null };
      try {
        const system = SYSTEMS[game.system], rom = await game.load();
        if (preview !== mine || ui.signal.aborted) return;
        const module = await core(system.core);
        if (preview !== mine || ui.signal.aborted) return;
        const machine = new Core({ module, rom, name: nameFor(game), options: {
          ...system.options, ...(game.system === 'gb' && SHADES[settings.shades].options), ...game.options,
        } });
        machine.run();
        const last = store.read(names(game).last);
        if (last && machine.load(last)) {
          machine.run(); machine.run();
          mine.still = true;
        }
        mine.core = machine;
        mine.until = clock() + SHOW;
        mine.advance = frameStepper(machine.fps, () => { machine.run(); mine.fresh = true; });
        surface.reset();
      } catch (error) { mine.error = error.message; }
      if (preview === mine) dirty = true;
    }
    function run(now) {
      if (!layout.lens || !enabled()) { preview = null; return; }
      if (help !== null || link?.busy) return;
      if (!preview && picked() && now - rested >= DWELL) void look(picked());
      if (!preview?.core || preview.still || preview.error) return;
      if (now > preview.until) {
        if (preview.lit) { preview.lit = false; dirty = true; }
        return;
      }
      try {
        preview.advance(now);
        if (!preview.lit) { preview.lit = true; dirty = true; }
      } catch (error) {
        preview.error = error.message;
        preview.lit = false;
        preview.core = null;
        dirty = true;
      }
    }

    function draw(area) {
      viewport = area;
      const system = SYSTEMS[picked().system], frame = preview.core.frame;
      const fitArea = fit(area.w, area.h, system.shape, system.slack ? frame.width : 0, system.slack);
      fitArea.x += area.x; fitArea.y += area.y;
      const gamma = 0.7 + settings.light * 0.15;
      if (!style.classic && help === null && previewDisplay?.show(frame, ui.cols, ui.rows, { system, gamma, area: fitArea })) return;
      surface.draw(ui.screen, { ...frame, crop: cropFor(system, frame, fitArea) }, fitArea, {
        blocks: settings.blocks, classic: style.classic, indexed: style.indexed, quality: pace.quality, gamma,
      });
    }
    function paint() {
      const { ink } = style;
      previewDisplay?.clear();
      // Reuse the grid and the last hit map for animation-only updates.
      if (!dirty && viewport && help === null) {
        ui.screen.fill(viewport.x, viewport.y, viewport.w, viewport.h, ' ', { bg: ink.dark });
        draw(viewport);
      } else {
        viewport = null;
        const room = layout.list.h;
        top = Math.max(0, Math.min(top, at, shelf.length - room), at - room + 1);
        targets = paintShelf(ui.screen, layout, ink, {
          shelf, at, top, tabs, tab, query, typing, toast, help, known, preview, enabled: enabled(),
          total: all.length, touch: ui.services.touch, browser: ui.services.browser, hint: ui.services.hint?.(picked()),
        }, draw);
      }
      ui.screen.hideCursor();
      if (pointer) pointer.flush(revision);
      else ui.flush();
      pace.sent();
    }

    async function play(game) {
      launches++;
      preview = null;
      repeat = null;
      let rom, module;
      try { rom = await game.load(); module = await core(SYSTEMS[game.system].core); }
      catch (error) { toast = error.message; dirty = true; return; }
      ui.signal.throwIfAborted();
      previewDisplay?.clear();
      pointer?.close();
      pointer = undefined;
      const start = clock();
      let end, failure;
      try { end = await playGame(ui, { game, rom, module, storage: store, settings, clock, pace }); }
      catch (error) { if (ui.signal.aborted) throw error; failure = error; }
      finally {
        if (!failure) {
          const k = about(game);
          k.last = Date.now();
          k.seconds = (k.seconds ?? 0) + Math.round(end?.seconds ?? (clock() - start) / 1000);
          remember();
        }
      }
      keyboard?.take();
      sort(game);
      if (failure) toast = 'Stopped: ' + failure.message;
      layout = shelfLayout(ui.cols, ui.rows);
      surface.reset(); rested = clock();
      if (end?.reason === 'left') return 'left';
      // Select only a shelf or an already listed title. A link never
    // supplies a filename or implicitly starts the emulator.
    const path = destination ?? ui.services.destination;
    if (path != null && path !== '/retro') {
      const match = typeof path === 'string' && /^\/retro\/(game\/)?([a-z0-9][a-z0-9_-]{0,63})$/.exec(path);
      const rows = match?.[1] ? shelf : tabs;
      const hits = match ? rows.filter(item => item.id === match[2]) : [];
      if (hits.length !== 1) toast = 'Destination unavailable';
      else if (match[1]) move(shelf.indexOf(hits[0]));
      else change(tabs.indexOf(hits[0]));
    }
    pointer = ui.openPointer?.();
    }

    async function press(name, ctrl, text) {
      if (name === 'f12' || ctrl && name === 'x') return 'left';
      if (help !== null) {
        const page = Math.max(1, ui.rows - 2);
        const by = { up: -1, down: 1, pageup: -page, pagedown: page }[name];
        help = by && page < shelfHelp.length ? Math.max(0, Math.min(shelfHelp.length - page, help + by)) : null;
        return invalidate();
      }
      if (name === 'up') return move(at - 1);
      if (name === 'down') return move(at + 1);
      if (name === 'pageup') return move(at - layout.list.h);
      if (name === 'pagedown') return move(at + layout.list.h);
      if (name === 'home') return move(0);
      if (name === 'end') return move(shelf.length - 1);
      if (name === 'enter') { typing = false; invalidate(); return picked() && play(picked()); }
      if (name === 'escape') {
        if (typing || query) { typing = false; query = ''; sort(); return; }
        return 'left';
      }
      if (typing) {
        if (name === 'backspace') query = [...query].slice(0,-1).join('');
        else if (text || [...name].length === 1) query = [...(query + (text || name))].slice(0,40).join('');
        else return;
        return sort(null);
      }
      name = name.length === 1 ? name.toLowerCase() : name;
      if (name === 'q') return 'left';
      if (name === '/') { typing = true; return invalidate(); }
      if (name === 'f1' || name === '?') { help = 0; return invalidate(); }
      if (name === 'f' || name === '*') return favorite();
      if (name === 'p') {
        if (ui.services.previews === false) toast = 'Previews disabled by host';
        else {
          settings.previews = previews = !previews;
          remember(); preview = null; rested = clock();
          toast = previews ? 'Live previews on' : 'Live previews off';
        }
        return invalidate();
      }
      if (name === '0') return change(0);
      if (name === '1') return change(tabs.length - 2);
      if (name === '2') return change(tabs.length - 1);
      if (name === 'tab' || name === 'right') return change(tab + 1);
      if (name === 'backtab' || name === 'left') return change(tab - 1);
      if (name === ' ' || name === 'x' || name === 'k') return picked() && play(picked());
    }

    function point(event) {
      if (event.revision !== revision || event.alt || event.ctrl || event.shift) return;
      if (event.action === 'wheel') return press(event.deltaRows > 0 ? 'down' : 'up');
      if (event.action !== 'press' || event.button !== 0) return;
      const hit = targets.find(t => event.col >= t.x && event.col < t.x + t.w && event.row >= t.y && event.row < t.y + t.h);
      if (!hit) return;
      if (typing && (hit.action === '/' || hit.action === 'p')) return;
      if (hit.action === 'tabAt') return change(hit.index);
      if (hit.action === 'favorite') { move(hit.index); return favorite(); }
      if (hit.action === 'row') return hit.index === at ? press('enter') : move(hit.index);
      return press(hit.action);
    }

    // Select only a shelf or an already listed title. A link never
    // supplies a filename or implicitly starts the emulator.
    const path = destination ?? ui.services.destination;
    if (path != null && path !== '/retro') {
      const match = typeof path === 'string' && /^\/retro\/(game\/)?([a-z0-9][a-z0-9_-]{0,63})$/.exec(path);
      const rows = match?.[1] ? shelf : tabs;
      const hits = match ? rows.filter(item => item.id === match[2]) : [];
      if (hits.length !== 1) toast = 'Destination unavailable';
      else if (match[1]) move(shelf.indexOf(hits[0]));
      else change(tabs.indexOf(hits[0]));
    }
    pointer = ui.openPointer?.();
    try {
      for (;;) {
        const now = clock();
        if (games.changed?.()) {
          const current = tabs[tab].name;
          all = await readGames(); tabs = categories();
          tab = Math.max(0, tabs.findIndex(t => t.name === current));
          sort();
        }
        const next = palette();
        if (style !== next) {
          style = next;
          surface.reset();
          invalidate();
        }
        if (reduced !== ui.reducedMotion) {
          reduced = ui.reducedMotion;
          previews = !reduced && settings.previews !== false;
          invalidate();
        }
        run(now);
        const ceiling = Math.min(paints, 20, link?.maxFPS ?? ui.capabilities?.maxFPS ?? 60);
        if ((dirty || preview?.fresh) && allow(now, ceiling, pace)) {
          if (preview) preview.fresh = false;
          paint(); dirty = false;
        }
        const game = picked();
        stats?.({ playing: false, picked: game?.title, count: shelf.length, tab: tabs[tab].name, typing, query,
          favorite: !!game && !!known(game).favorite, resume: !!preview?.still, preview: !!preview?.core,
          painted: pace.painted, previews: enabled(), help: help !== null });

        if (repeat && now >= repeat.next) { repeat.next = now + 55; await press(repeat.name); }
        const busy = preview?.lit && help === null || dirty || keyboard?.real;
        const wait = busy ? 16 : preview?.core ? 200 : 40;
        const input = pointer ? await pointer.read(wait) : null;
        const event = pointer ? input?.key : await ui.key(wait);
        const batch = launches;
        for (const k of keyboard?.take() ?? []) {
          if (!k.down) { if (repeat?.name === k.name) repeat = null; continue; }
          repeat = /^(up|down|pageup|pagedown|backspace)$/.test(k.name) ? { name: k.name, next: clock() + 350 } : null;
          const end = await press(k.name, k.ctrl, k.key?.text);
          if (end) return { reason: end };
          if (batch !== launches) break;
        }
        // A game may run until much later. Never apply the rest of the
        // launching input batch to the shelf that replaced it.
        if (batch !== launches) continue;
        if (input?.kind === 'pointer') {
          const end = await point(input);
          if (end) return { reason: end };
        }
        if (!event) continue;
        if (event.name === 'resize') {
          layout = shelfLayout(ui.cols, ui.rows); surface.reset(); invalidate(); continue;
        }
        if (event.name === 'unknown') { if (event.seq === '\x1b[0n') pace.heard(); continue; }
        const end = await press(event.name === 'char' ? event.ch : event.name === 'space' ? ' ' : event.name, event.ctrl);
        if (end) return { reason: end };
      }
    } finally {
      preview = null;
      previewDisplay?.clear();
      pointer?.close();
    }
  };
}
