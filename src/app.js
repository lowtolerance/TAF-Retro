// The TAF application: a shelf of games with a live picture of the one you point at.
import { Core } from './engine.js';
import { PixelSurface } from './pixels.js';
import { SYSTEMS, SHADES, nameFor } from './systems.js';
import { Pace } from './link.js';
import { playGame, cropFor, fit, names } from './player.js';
import { helpFor, ago, cut, inks, panel, spent } from './ui.js';

const DWELL = 250, SHOW = 25000; // how long you rest on a game before it starts, and how long it runs
const RECORD = 'library.json', encode = v => new TextEncoder().encode(JSON.stringify(v)), decode = b => JSON.parse(new TextDecoder().decode(b));

/**
 * games: a list, or a function that returns one, of { id, title, system, load() } and, if known, by, license, about.
 * core(name): the compiled emulator. storage(ui) or a storage object keeps this caller's saves.
 * Services a host may grant: keyboard, link, sound ({ push(samples, rate), stop() }), colors (16 for
 * classic terminals), blocks, paints (pictures a second, 30 unless you say), stats(info) to watch.
 */
export function createRetro({ games, core, storage, clock = () => performance.now() }) {
  return async function retro(ui) {
    const { keyboard, link, colors, stats, paints = 30 } = ui.services, classic = colors === 16, ink = inks(classic);
    const store = typeof storage === 'function' ? storage(ui) : storage;
    let record; try { record = decode(store.read(RECORD)); } catch { record = {}; }
    record.games ??= {};
    const settings = record.settings = { slot: 1, view: 'whole', shades: 0, light: 2, latch: false, mute: false, blocks: ui.services.blocks ?? 'quadrant', ...record.settings, ...(ui.services.blocks && { blocks: ui.services.blocks }) };
    const remember = () => { try { store.write(RECORD, encode(record)); } catch {} };
    Object.defineProperty(settings, 'changed', { value: remember, enumerable: false });
    const about = game => record.games[game.id] ??= {};
    const known = game => record.games[game.id] ?? {};

    let all = await (typeof games === 'function' ? games() : games), tab = 0, at = 0, top = 0, query = '', typing = false, help = false, toast = '', preview = null, dirty = true, rested = clock();
    const surface = new PixelSurface(), pace = new Pace(link, clock);
    const tabs = () => [
      { name: 'All', of: () => true },
      ...Object.values(SYSTEMS).filter(s => all.some(g => g.system === s.id)).map(s => ({ name: s.name, short: s.short, of: g => g.system === s.id })),
      { name: 'Favorites', short: 'Fav', of: g => known(g).favorite },
      { name: 'Recent', of: g => known(g).last, by: (a, b) => known(b).last - known(a).last },
    ];
    function list() {
      const { of, by } = tabs()[tab], words = query.toLowerCase().split(/\s+/).filter(Boolean);
      return all.filter(g => of(g) && words.every(w => `${g.title} ${g.by ?? ''} ${SYSTEMS[g.system].name}`.toLowerCase().includes(w))).sort(by ?? ((a, b) => a.title.localeCompare(b.title, 'en', { numeric: true })));
    }
    let shelf = list();
    const picked = () => shelf[at];
    function move(to) { at = Math.max(0, Math.min(shelf.length - 1, to)); rested = clock(); dirty = true; toast = ''; }
    function sort(keep = picked()) { shelf = list(); const i = keep ? shelf.findIndex(g => g.id === keep.id) : 0; move(i < 0 ? 0 : i); }

    // ---- the picture beside the list ----
    async function look(game) {
      preview = { game, until: clock() + SHOW, core: null, due: clock() };
      const mine = preview;
      try {
        const rom = await game.load(), module = await core(SYSTEMS[game.system].core);
        if (preview !== mine) return;
        mine.core = new Core({ module, rom, name: nameFor(game), options: { ...SYSTEMS[game.system].options, ...game.system === 'gb' && SHADES[settings.shades].options, ...game.options } });
        mine.core.run();
        const left = store.read(names(game).last); // where you left off, held still
        if (left && mine.core.load(left)) { mine.core.run(); mine.core.run(); mine.still = true; }
        surface.reset(); mine.due = clock();
      } catch (error) { mine.error = error.message; }
      dirty = true;
    }
    function run(now) {
      const p = preview;
      if (!p?.core || p.still || now > p.until) { if (p?.lit) { p.lit = false; dirty = true; } return; }
      if (now - p.due > 250) p.due = now;
      while (now >= p.due) { p.due += 1000 / p.core.fps; p.core.run(); p.fresh = true; }
      if (!p.lit) { p.lit = true; dirty = true; }
    }

    // ---- drawing ----
    function lens(s, x, y, w, h) { // the dark glass around the picture
      s.fill(x, y, w, h, ' ', { bg: ink.lens });
      const on = preview?.lit, name = SYSTEMS[picked()?.system]?.name.toUpperCase() ?? '';
      s.put(x + 1, y, classic ? '\u25a0' : '\u25cf', { fg: on ? ink.lamp : ink.off, bg: ink.lens }); s.put(x + 3, y, cut(name, w - 4), { fg: ink.pale, bg: ink.lens });
      const inside = { x: x + 1, y: y + 1, w: w - 2, h: h - 2 }, game = picked();
      s.fill(inside.x, inside.y, inside.w, inside.h, ' ', { bg: ink.dark });
      if (!game || preview?.game !== game || !preview.core?.frame) {
        const text = !game ? '' : preview?.game === game && preview.error ? cut(preview.error, inside.w) : '';
        s.put(inside.x + (inside.w - text.length >> 1), inside.y + (inside.h >> 1), text, { fg: ink.pale, bg: ink.dark });
        return;
      }
      const system = SYSTEMS[game.system], frame = preview.core.frame, area = fit(inside.w, inside.h, system.shape, system.slack ? frame.width : 0, system.slack);
      area.x += inside.x; area.y += inside.y;
      surface.draw(s, { ...frame, crop: cropFor(system, frame, area) }, area, { blocks: settings.blocks, classic, quality: pace.quality, gamma: 0.7 + settings.light * 0.15 });
    }
    function facts(game) {
      const k = known(game);
      return [game.by && `by ${game.by}`, game.about, k.last ? `Played ${ago(k.last)}, ${spent(k.seconds ?? 0)} in all` : null, preview?.game === game && preview.still ? 'Enter picks up where you left off' : null, game.license && `License: ${game.license}`].filter(Boolean);
    }
    const wrap = (text, w) => { const out = ['']; for (const word of text.split(' ')) { const line = out.at(-1); if (line && line.length + word.length + 1 > w) out.push(word); else out[out.length - 1] = line ? `${line} ${word}` : word; } return out; };

    function paint() {
      const { screen: s } = ui, { cols, rows } = ui, game = picked(), bg = ink.shell;
      const tall = cols < 70, room = rows - 4; // a narrow window stacks the picture on top of the list
      s.clear({ bg, fg: ink.text });
      s.put(1, 0, 'TAF-RETRO', { fg: ink.blue, bg, at: classic ? 0 : 1 });
      const count = `${shelf.length} game${shelf.length === 1 ? '' : 's'}`;
      s.put(cols - count.length - 1, 0, count, { fg: ink.quiet, bg });
      const names = tabs(), long = names.reduce((n, t) => n + t.name.length + 3, 0) < cols, labels = names.map(t => ` ${long ? t.name : t.short ?? t.name} `);
      // With many systems the row scrolls to keep yours in sight.
      const width = i => labels[i].length + (long ? 1 : 0), end = labels.slice(0, tab + 2).reduce((n, _, i) => n + width(i), 1);
      let first = 0, gone = 0; while (end - gone > cols - 3 && first < tab) gone += width(first++);
      let x = 1;
      if (first) { s.put(0, 1, '<', { fg: ink.quiet, bg }); }
      for (let i = first; i < names.length; i++) { if (x + labels[i].length > cols - 2) { s.put(cols - 1, 1, '>', { fg: ink.quiet, bg }); break; } s.put(x, 1, labels[i], i === tab ? { fg: ink.lit, bg: ink.blue } : { fg: ink.text, bg }); x += width(i); }

      const side = tall ? 0 : Math.min(cols - 34, Math.max(36, Math.round(cols * 0.56)));
      const high = tall ? (room >= 18 ? Math.min(Math.round(cols / 2.2), room - 8) : 0) : 0;
      const box = tall ? { x: 0, y: 2 + high, w: cols, h: room - high + 1 } : { x: 0, y: 3, w: cols - side - 1, h: rows - 4 };
      if (tall && high) lens(s, 1, 3, cols - 2, high - 1);
      if (!tall) {
        const words = game ? facts(game).flatMap(t => wrap(t, side - 2)) : [], lines = Math.min(words.length, Math.max(2, Math.min(5, rows - 18)));
        const h = Math.min(rows - 5 - lines, Math.round((side - 2) / 2 / (SYSTEMS[game?.system]?.shape ?? 1.1)) + 2);
        lens(s, cols - side, 3, side - 1, h);
        words.slice(0, rows - 5 - h).forEach((t, i) => s.put(cols - side + 1, 4 + h + i, t, { fg: i ? ink.quiet : ink.text, bg }));
      }
      if (tall && high && box.h > 6) { box.y += 1; box.h -= 1; }

      top = Math.max(0, Math.min(top, at, shelf.length - box.h)); if (at >= top + box.h) top = at - box.h + 1;
      for (let i = 0; i < box.h && top + i < shelf.length; i++) {
        const g = shelf[top + i], on = top + i === at, y = box.y + i, look = on ? { fg: ink.lit, bg: ink.red } : { fg: ink.text, bg };
        if (on) s.fill(box.x, y, box.w, 1, ' ', look);
        const tag = SYSTEMS[g.system].short;
        s.put(box.x + 1, y, known(g).favorite ? (classic ? '*' : '\u2605') : ' ', on ? look : { fg: ink.red, bg });
        s.put(box.x + 3, y, cut(g.title, box.w - 8 - (known(g).last ? 2 : 0)), look);
        s.put(box.x + box.w - tag.length - 1, y, tag, on ? look : { fg: ink.quiet, bg });
      }
      if (!shelf.length) {
        const say = !all.length ? ['No games yet.', 'Put .gb, .gbc, .nes or .zip', 'files in the games folder.'] : query ? [`Nothing matches "${cut(query, 20)}".`, 'Esc clears the search.'] : names[tab].name === 'Favorites' ? ['No favorites yet.', 'Press F on a game to add it.'] : ['Nothing here yet.'];
        say.forEach((t, i) => s.put(box.x + 2, box.y + 1 + i, t, { fg: i ? ink.quiet : ink.text, bg }));
      }
      const foot = rows - 1;
      if (typing || query) {
        const text = ` Search: ${query}`; s.fill(0, foot, cols, 1, ' ', { bg: ink.blue }); s.put(0, foot, cut(text, cols - 12), { fg: ink.lit, bg: ink.blue });
        if (typing && text.length < cols - 12) s.put(text.length, foot, '_', { fg: ink.lit, bg: ink.blue });
        if (!typing || query) s.put(cols - 11, foot, 'Esc clears', { fg: ink.lit, bg: ink.blue });
      } else {
        const keys = toast || (ui.services.hint ? ui.services.hint(game) : cols >= 66 ? 'Enter play   F favorite   / search   Tab system   F1 keys   Q quit' : 'Enter play  / search  Tab system  Q quit');
        s.put(1, foot, cut(keys, cols - 2), { fg: toast ? ink.red : ink.quiet, bg });
      }
      if (help) panel(s, helpFor(), ink, { wide: 38, foot: 'any key' });
      s.hideCursor(); ui.flush(); pace.sent();
    }

    // ---- keys ----
    async function play(game) {
      let rom, module;
      try { rom = await game.load(); module = await core(SYSTEMS[game.system].core); } catch (error) { toast = error.message; dirty = true; return; }
      preview = null;
      about(game).last = Date.now(); remember();
      const start = clock();
      let end;
      try { end = await playGame(ui, { game, rom, module, storage: store, settings, clock, pace }); }
      catch (error) { if (ui.signal.aborted) throw error; toast = `Stopped: ${error.message}`; }
      finally { const k = about(game); k.last = Date.now(); k.seconds = (k.seconds ?? 0) + Math.round(end?.seconds ?? (clock() - start) / 1000); remember(); }
      keyboard?.take(); repeat = null; sort(game); surface.reset(); rested = clock();
      return end?.reason === 'left' ? 'left' : undefined;
    }
    let repeat = null;
    async function press(name, ctrl) {
      dirty = true;
      if (name === 'f12' || ctrl && name === 'x') return 'left';
      if (help) { help = false; return; }
      if (name === 'up') return move(at - 1); if (name === 'down') return move(at + 1);
      if (name === 'pageup') return move(at - 10); if (name === 'pagedown') return move(at + 10);
      if (name === 'home') return move(0); if (name === 'end') return move(shelf.length - 1);
      if (name === 'enter') { typing = false; return picked() && play(picked()); }
      if (name === 'escape') { if (typing || query) { typing = false; query = ''; sort(); return; } return 'left'; }
      if (typing) {
        if (name === 'backspace') query = query.slice(0, -1); else if (name.length === 1 && query.length < 40) query += name; else return;
        return sort(null);
      }
      name = name.length === 1 ? name.toLowerCase() : name;
      if (name === 'q') return 'left';
      if (name === '/') { typing = true; return; }
      if (name === 'f1' || name === '?') { help = true; return; }
      if (name === 'f' || name === '*') { const g = picked(); if (g) { about(g).favorite = !known(g).favorite; remember(); toast = known(g).favorite ? `${g.title} is a favorite` : `${g.title} is no longer a favorite`; const was = at, say = toast; sort(g); if (!shelf.includes(g)) move(was); toast = say; } return; }
      if (name === 'tab' || name === 'right') { tab = (tab + 1) % tabs().length; at = top = 0; return sort(null); }
      if (name === 'backtab' || name === 'left') { tab = (tab - 1 + tabs().length) % tabs().length; at = top = 0; return sort(null); }
      if (name === ' ' || name === 'x' || name === 'k') return picked() && play(picked());
    }

    // Hosts can select only a game already available to this caller.
    const initial = ui.services.gameId && all.find(g => g.id === ui.services.gameId);
    if (initial && await play(initial) === 'left') return { reason: 'left' };

    let shown = -Infinity;
    for (;;) {
      const now = clock();
      if (games.changed?.()) { all = await (typeof games === 'function' ? games() : games); sort(); }
      if (picked() !== preview?.game && now - rested >= DWELL && picked()) look(picked());
      run(now);
      // While you move through the list the picture waits, so keys stay quick on a slow line.
      if ((dirty || preview?.fresh && now - shown >= 1000 / Math.min(paints, 20) - 4) && pace.ready()) { if (preview) preview.fresh = false; dirty = false; paint(); shown = now; }
      stats?.({ playing: false, picked: picked()?.title, count: shelf.length, tab: tabs()[tab].name, typing, preview: !!preview?.core, painted: pace.painted });

      if (repeat && now >= repeat.next) { repeat.next = now + 55; const end = await press(repeat.name); if (end) return { reason: end }; }
      const busy = preview?.lit || dirty || keyboard?.real || keyboard && !preview?.core;
      const event = await ui.key(busy ? 16 : preview?.core ? 200 : 40);
      for (const k of keyboard?.take() ?? []) {
        if (!k.down) { if (repeat?.name === k.name) repeat = null; continue; }
        repeat = /^(up|down|pageup|pagedown|backspace)$/.test(k.name) ? { name: k.name, next: clock() + 350 } : null;
        const end = await press(k.name); if (end) return { reason: end };
      }
      if (!event) continue;
      if (event.name === 'resize') { surface.reset(); dirty = true; continue; }
      if (event.name === 'unknown') { if (event.seq === '\x1b[0n') pace.heard(); continue; }
      const end = await press(event.name === 'char' ? event.ch : event.name === 'space' ? ' ' : event.name, event.ctrl);
      if (end) return { reason: end };
    }
  };
}
