// The shelf and its pointer map share the same allocation. Only the viewport
// changes during a preview. Both the terminal and browser use this cell grid.
import { matchesSize } from '@lowtolerance/taf/ui/responsive';
import { strWidth } from '@lowtolerance/taf/term/width';
import { SYSTEMS, buttonHelp } from './systems.js';
import { ago, spent, cut, panel, shelfHelp } from './ui.js';

export function shelfLayout(cols, rows) {
  const size = { cols, rows };
  const side = matchesSize(size, { minCols: 72, minRows: 15 });
  const stacked = !side && matchesSize(size, { minCols: 32, minRows: 22 });
  const spacious = matchesSize(size, { minCols: 100, minRows: 30 });
  const inset = spacious ? 3 : 1;
  const tabs = rows >= 19 ? 3 : 1;
  const y = tabs + (side ? 2 : 1), bottom = rows - (spacious ? 3 : 1);
  const w = side ? Math.min(64, Math.round(cols * 0.39)) : cols - 2 * inset;
  const high = stacked ? Math.min(Math.round(cols / 2.5), bottom - y - 6) : 0;
  const lens = side ? { x: inset + w + inset, y, w: cols - w - 3 * inset, h: bottom - y }
    : stacked ? { x: inset, y, w, h: high } : null;
  const list = { x: inset, y: y + high + (side ? 1 : 0), w, h: Math.max(1, bottom - y - high - (side ? 1 : 0)) };
  return { side, spacious, tabs, inset, list, lens };
}

function wordmark(s, ink, x, y) {
  // Three two-tone racing stripes with a half-cell rise.
  for (const [i, fg] of [ink.mint, ink.warm, ink.classic ? 13 : ink.red].entries()) {
    s.put(x + i * 3, y, '▄█▀', { fg, bg: ink.shell });
  }
  s.put(x + 11, y, 'TAF-RETRO', { fg: ink.text, bg: ink.shell, at: ink.classic ? 0 : 1 });
}

// An original cartridge for a paused or not-yet-loaded preview. No second
// emulator or external artwork required, including on reduced-motion hosts.
function cartridge(s, area, ink, tag) {
  if (area.w < 20 || area.h < 8) return;
  const x = area.x + (area.w - 16 >> 1), y = area.y + (area.h - 7 >> 1);
  s.fill(x, y, 16, 6, ' ', { bg: ink.button });
  s.fill(x + 1, y + 1, 14, 3, ' ', { bg: ink.shell });
  s.put(x + 1, y, '▀'.repeat(14), { fg: ink.quiet, bg: ink.button });
  s.put(x + 2, y + 2, tag, { fg: ink.text, bg: ink.shell });
  for (const [i, fg] of [ink.mint, ink.warm, ink.classic ? 13 : ink.red].entries())
    s.put(x + 9 + i * 2, y + 2, '▄▀', { fg, bg: ink.shell });
  s.put(x + 2, y + 5, '▌'.repeat(12), { fg: ink.warm, bg: ink.dark });
}

// An idle shelf can show the selected system's button count without
// pushing a single title off screen. Each pair of scanlines is one cell.
function controller(s, x, y, system, ink) {
  const pixels = Array.from({ length: 20 }, () => Array(40).fill(ink.shell));
  const rect = (a, b, w, h, color) => {
    for (let r = b; r < b + h; r++) pixels[r].fill(color, a, a + w);
  };
  const shell = ink.classic ? 7 : ink.quiet, shade = ink.classic ? 4 : ink.button;
  const dark = ink.dark, accent = ink.classic ? 5 : ink.red;
  const bevel = [5, 3, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 3, 5];
  bevel.forEach((d, i) => {
    rect(d, i + 3, 40 - 2 * d, 1, shade);
    rect(d, i + 1, 40 - 2 * d, 1, shell);
    if (i < 2) rect(d + 1, i + 1, 38 - 2 * d, 1, ink.classic ? 7 : ink.text);
  });
  rect(4, 8, 9, 3, dark); rect(7, 5, 3, 9, dark);
  rect(7, 8, 3, 3, shade);
  rect(15, 11, 4, 2, shade); rect(21, 11, 4, 2, shade);
  for (const [i, color] of [ink.mint, ink.warm, accent].entries()) rect(16 + 3 * i, 5, 2, 2, color);
  const n = system.buttons.length;
  const coords = n <= 2 ? [[30, 10], [35, 7]] : n === 4 ? [[31, 13], [35, 9], [27, 9], [31, 5]] :
    [[27, 12], [31, 11], [35, 10], [27, 7], [31, 6], [35, 5]];
  for (const [i, [a, b]] of coords.slice(0, n).entries()) {
    rect(a - 1, b - 1, 3, 4, dark);
    rect(a - 1, b - 1, 3, 3, i < 2 ? accent : ink.warm);
  }
  for (let r = 0; r < pixels.length; r += 2) for (let i = 0; i < 40; i++) {
    const fg = pixels[r][i], bg = pixels[r + 1][i];
    if (fg !== ink.shell || bg !== ink.shell)
      s.set(x + i, y + r / 2, '▀', fg, ink.classic ? bg & 7 : bg);
  }
}

function controls(s, box, system, ink) {
  const keys = buttonHelp(system).map(({ text, value }) => [text, value]);
  const rows = [['Move', 'Arrows / WASD'], ...keys, ...system.secondPad ? [['Right pad', 'I J K L']] : [],
    [system.id === 'min' ? 'A / Power' : 'Start / Select', 'Enter / Tab'], ['Menu', 'Esc']];
  if (box.h < rows.length + 3 || box.w < 31) return;
  const { x, w } = box, y = box.y + box.h - rows.length - 2;
  if (w >= 42 && y - box.y >= 13) controller(s, x + (w - 40 >> 1), box.y + (y - box.y - 10 >> 1), system, ink);
  s.fill(x, y, w, rows.length + 2, ' ', { bg: ink.panel });
  s.put(x + 1, y, system.short + ' CONTROLS', { fg: ink.warm, bg: ink.panel });
  rows.forEach(([label, value], i) => {
    s.put(x + 1, y + 1 + i, cut(label, w - value.length - 3), { fg: ink.quiet, bg: ink.panel });
    s.put(x + w - value.length - 1, y + 1 + i, value, { fg: ink.text, bg: ink.panel });
  });
}

function details(s, box, ink, game, info, preview, enabled, side, draw, hit) {
  const { x, y, w, h } = box, system = SYSTEMS[game.system];
  const lines = side && h >= 15 ? Math.min(6, Math.floor(h / 5) + 1) : 1;
  const area = { x, y: y + 1, w, h: h - 1 - lines };
  const status = preview?.error ? 'UNAVAILABLE' : preview?.still ? 'SAVED' : !enabled ? 'PREVIEW OFF' :
    preview?.lit ? 'LIVE' : preview?.core ? 'PAUSED' : 'PREVIEW';
  const label = (ink.classic ? '■ ' : '● ') + status;
  s.fill(x, y, w, h, ' ', { bg: ink.panel });
  s.put(x + 1, y, cut(system.name.toUpperCase(), w - label.length - 3), { fg: ink.text, bg: ink.panel });
  s.put(x + w - label.length - 1, y, label, { fg: preview?.lit ? ink.mint : ink.warm, bg: ink.panel });
  hit(x, y, w, 1, 'p');
  s.fill(x, area.y, w, area.h, ' ', { bg: ink.dark });
  if (preview?.core?.frame && !preview.error) draw(area);
  else if (preview?.error) s.center(area.y + (area.h >> 1), cut(preview.error, w - 2), { fg: ink.warm, bg: ink.dark }, x, w);
  else cartridge(s, area, ink, system.short);
  const start = area.y + area.h + Number(lines >= 6);
  const action = preview?.still ? ' Resume ' : ' Play ';
  s.put(x + 1, start, cut(game.title, w - action.length - 4), { fg: ink.text, bg: ink.panel });
  s.put(x + w - action.length - 1, start, action, { fg: ink.lit, bg: ink.select });
  hit(x, area.y, w, h - 1, 'enter');
  if (lines === 1) return;
  const credit = [game.by && 'by ' + game.by, game.license].filter(Boolean).join('  /  ');
  const history = info.last ? 'Played ' + ago(info.last) + '  /  ' + spent(info.seconds ?? 0) + ' total' : '';
  let row = start + 1;
  if (credit) s.put(x + 1, row++, cut(credit, w - 2), { fg: ink.mint, bg: ink.panel });
  const end = y + h - Number(!!history);
  let about = game.about ?? '';
  while (about && row < end) {
    let line = cut(about, w - 2);
    if (line !== about && row + 1 < end) {
      const space = line.lastIndexOf(' ');
      line = space > 0 ? line.slice(0, space) : line.slice(0, -2);
    }
    s.put(x + 1, row++, line, { fg: ink.quiet, bg: ink.panel });
    about = about.slice(line.length).trimStart();
  }
  if (history) s.put(x + 1, end, cut(history, w - 2), { fg: ink.warm, bg: ink.panel });
}

export function paintShelf(s, layout, ink, state, draw) {
  const { cols, rows } = s, { list: box, lens, side, spacious, inset, tabs: nav } = layout;
  const { shelf, at, top, tabs, tab, query, typing, toast, help, known, preview, enabled, hint } = state;
  const game = shelf[at], bg = ink.shell, targets = [];
  const hit = (x, y, w, h, action, index) => targets.push({ x, y, w, h, action, index });
  s.clear({ bg, fg: ink.text });
  const header = nav === 3 ? 1 : 0;
  if (cols >= 42) wordmark(s, ink, inset, header);
  else s.put(inset, header, 'TAF-RETRO', { fg: ink.mint, bg });
  const count = shelf.length + (shelf.length === 1 ? ' game' : ' games');
  const search = cols >= 42 && !state.touch ? ' / Search ' : '';
  const right = cols - inset - search.length;
  if (right - count.length > (search ? 22 : 10)) s.put(right - count.length - (search ? 2 : 0), header, count, { fg: ink.quiet, bg });
  if (search) {
    s.put(right, header, search, { fg: ink.text, bg: ink.button });
    hit(right, header, search.length, 1, '/');
  }

  const full = tabs.reduce((n, t) => n + t.name.length + 3, inset * 2) <= cols;
  const labels = tabs.map(t => ' ' + (full ? t.name : t.short ?? t.name) + ' ');
  const room = cols - 2 * inset;
  let first = 0, end = labels.slice(0, tab + 1).reduce((n, t) => n + t.length + 1, 0);
  while (end > room && first < tab) end -= labels[first++].length + 1;
  let x = inset;
  if (first) { s.put(0, nav, '<', { fg: ink.warm, bg }); hit(0, nav, 1, 1, 'left'); }
  for (let i = first; i < labels.length; i++) {
    const name = labels[i];
    if (x + name.length > cols - inset) {
      s.put(cols - 1, nav, '>', { fg: ink.warm, bg }); hit(cols - 1, nav, 1, 1, 'right');
      break;
    }
    s.put(x, nav, name, i === tab ? { fg: ink.lit, bg: ink.select } : { fg: ink.quiet, bg });
    hit(x, nav, name.length, 1, 'tabAt', i);
    x += name.length + 1;
  }

  if (side) {
    const position = (game ? at + 1 : 0) + ' / ' + shelf.length;
    s.put(box.x + 1, box.y - 1, 'LIBRARY', { fg: ink.mint, bg });
    s.put(box.x + box.w - position.length - 1, box.y - 1, position, { fg: ink.quiet, bg });
  }
  const visible = Math.min(box.h, shelf.length - top);
  for (let i = 0; i < visible; i++) {
    const index = top + i, g = shelf[index], on = index === at, y = box.y + i, info = known(g);
    const row = on ? ink.select : bg, fg = on ? ink.lit : ink.text, tag = SYSTEMS[g.system].short;
    const marker = info.favorite ? ink.classic ? '*' : '★' : on ? '>' : ' ';
    if (on) s.fill(box.x, y, box.w, 1, ' ', { bg: row });
    s.put(box.x + 1, y, marker, { fg: on ? fg : ink.warm, bg: row });
    s.put(box.x + 3, y, cut(g.title, box.w - tag.length - 5), { fg, bg: row });
    s.put(box.x + box.w - tag.length - 1, y, tag, { fg: on ? fg : ink.quiet, bg: row });
    hit(box.x, y, 2, 1, 'favorite', index);
    hit(box.x + 2, y, box.w - 2, 1, 'row', index);
  }
  if (!game) {
    const message = !state.total ? ['No games yet', 'Add a game to get started.'] :
      query ? ['No matches', 'Esc clears the search.'] :
      tabs[tab].name === 'Favorites' ? ['No favorites yet', 'Press F on a game to add it.'] : ['No recent games', 'Play a game to see it here.'];
    const area = { ...box, w: cols - inset * 2 };
    if (!side && lens) { area.y = lens.y; area.h += lens.h; }
    message.slice(0, area.h).forEach((t, i) => s.center(area.y + (area.h - 2 >> 1) + i, cut(t, area.w), { fg: i ? ink.quiet : ink.warm, bg }, area.x, area.w));
  } else {
    if (lens) details(s, lens, ink, game, known(game), preview, enabled, side, draw, hit);
    if (side) controls(s, { ...box, y: box.y + visible, h: box.h - visible }, SYSTEMS[game.system], ink);
  }

  const foot = rows - (spacious ? 2 : 1);
  if (typing || query) {
    const clear = cols >= 32 ? ' Esc clear ' : ' Esc ';
    const width = cols - clear.length - inset * 2;
    const cursor = typing ? '_' : '';
    const label = 'Find  ' + query.slice(-Math.max(1, width - 6 - cursor.length)) + cursor;
    s.fill(inset, foot, width, 1, ' ', { bg: ink.button });
    s.put(inset, foot, cut(label, width), { fg: ink.text, bg: ink.button });
    s.put(inset + width, foot, clear, { fg: ink.lit, bg: ink.select });
    hit(inset + width, foot, clear.length, 1, 'escape');
  } else if (toast || hint) {
    s.put(inset, foot, cut(toast || hint, room), { fg: toast ? ink.warm : ink.quiet, bg });
  } else {
    const play = ['Enter', preview?.still ? 'Resume' : 'Play', 'enter'];
    const find = ['/', 'Find', '/'], keys = ['F1', 'Help', 'f1'];
    const shortcuts = room < 59 ? [play, keys, find, ['Tab', 'System', 'tab']] :
      [play, ['F', 'Favorite', 'f'], find, ['Tab', 'System', 'tab'], keys,
        ...(state.browser ? [] : [['Q', 'Quit', 'q']]), ['P', 'Previews', 'p']];
    x = inset;
    for (const [key, label, action] of shortcuts) {
      const width = key.length + label.length + 3;
      if (x + width > cols - inset) break;
      s.put(x, foot, ' ' + key + ' ', { fg: ink.mint, bg: ink.button });
      s.put(x + key.length + 3, foot, label, { fg: ink.quiet, bg });
      hit(x, foot, width, 1, action);
      x += width + (spacious ? 3 : 1);
    }
  }
  if (help !== null) {
    panel(s, shelfHelp, ink, { wide: 38, foot: 'Esc back', scroll: help });
    return [{ x: 0, y: 0, w: cols, h: rows, action: 'escape' }];
  }
  return targets;
}
