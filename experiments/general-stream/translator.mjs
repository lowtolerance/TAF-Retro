// SPDX-License-Identifier: GPL-2.0-or-later
// The part every tile-based console shares. Send only what the screen needs, check the result, patch what is wrong, and use spare
// room to send artwork early. A console supplies: tile, cell, objects, palette and ops.
export class Translator {
  known = new Map(); slots = 0;
  stats = { frames: 0, patched: 0, split: 0, pixels: 0, worst: 0 };
  /** link: bytes a frame the connection can carry. */
  constructor({ Engine, Encoder, quantize, repaint, setup, link = 60 }) {
    this.repaint = repaint;
    this.setup = setup; this.view = new Engine(setup); this.view.raw = true; this.encoder = new Encoder({ depth: setup.depth }); this.quantize = quantize; this.link = link;
  }

  /** segments: pieces of the frame between memory changes. want: the emulator's picture, as color numbers. */
  frame(segments, want, sound, extras = [], notes) {
    const { view } = this, [w, h] = this.setup.size, uploads = [], before = this.#copy(), last = segments.at(-1).mem, cut = list => this.quantize(list, 1, w, h);
    // First the simple way: every change made before the picture starts.
    let ops = this.ops(segments.map(x => ({ ...x, mem: last }))), groups = [[...extras, ...this.#sync(segments.at(-1), ops, uploads)]], list = cut(ops.map(o => o.op));
    view.draw(groups, list);
    let bad = this.#wrong(want);
    if (bad.count && segments.length > 1) {
      // Then in the order the game did it, partway down the screen.
      const after = this.#copy(), g2 = [], l2 = [];
      this.#restore(before);
      const art = groups[0].filter(e => e.k === 'tiles' || e.k === 'wave' || e.k === 'redraw');
      art.forEach(e => view.edit(e));
      for (const x of segments) {
        const o = this.ops([x]);
        if (!o.length) continue;
        const g = this.#sync(x, o, []);
        if (!g2.length) g2.push([...art, ...g]);
        else if (g.length) { g2.push(g); l2.push(['mark']); }
        g.forEach(e => view.edit(e));
        l2.push(...o.map(v => v.op));
      }
      this.#restore(before);
      view.draw(g2, cut(l2));
      const alt = this.#wrong(want);
      if (alt.count < bad.count) { groups = g2; list = cut(l2); bad = alt; this.stats.split++; }
      // Tiles found on a rejected try are already counted as sent, so they have to go out anyway. Last, because redraws before them look at old artwork.
      else { this.#restore(after); const had = new Set(groups[0]); groups[0].push(...g2.flat().filter(e => (e.k === 'tiles' || e.k === 'redraw') && !had.has(e)).flatMap(e => (e.k === 'tiles' ? [e] : e.at.map((at, i) => ({ k: 'tiles', at, data: [e.data[i]], depth: e.depth }))))); }
    }
    const s = this.stats;
    s.frames++; s.pixels += bad.count; s.worst = Math.max(s.worst, bad.count);
    if (bad.count) s.patched++;
    let packet = { groups, list, patches: bad.runs, sound, notes };
    const size = this.encoder.frame(packet, false).length;
    if (size < this.link) {
      const extra = this.#early(last, (this.link - size) * 1.2);
      extra.forEach(e => view.edit(e));
      if (extra.length) packet = { ...packet, groups: [...groups, extra], list: [...list, ...cut([['mark']])] };
    }
    return this.encoder.frame(packet);
  }

  #slot(mem, n, uploads) {
    const raw = this.tile(mem, n), key = (this.depth?.(n) ?? '') + Buffer.from(raw.buffer, raw.byteOffset, raw.length).toString('latin1');
    let at = this.known.get(key);
    if (at !== undefined) return at;
    if (this.slots < 8192) at = this.slots++;
    else { const live = new Set(this.view.bank); for (const [k, v] of this.known) if (!live.has(v)) { this.known.delete(k); at = v; break; } }
    this.known.set(key, at);
    const depth = this.depth?.(n), px = this.pixels(raw, n), e = { k: 'tiles', at, data: [px], depth }, p = uploads.at(-1);
    // Artwork on its way to a redraw waits: the difference has to be taken from what the client still holds.
    if (uploads.fresh) { uploads.push({ n, at, px, depth: depth ?? this.setup.depth }); return at; }
    this.view.edit(e);
    if (p && p.depth === depth && p.at + p.data.length === at) p.data.push(px); else uploads.push(e);
    return at;
  }

  // Only what this picture shows has to be right.
  #sync(segment, ops, uploads) {
    const { view } = this, { mem } = segment, [w] = this.setup.size, [pw, ph] = this.setup.page, cells = new Set(), tiles = new Set(), out = [];
    let sprites;
    const sets = new Set();
    for (const { op } of ops) if (op[0] === 'tiles') {
      const [, bank, , y0, y1, x, y, clip, pages] = op;
      for (let r = y >> 3, e = (y + y1 - y0 - 1) >> 3; r <= e; r++) for (let c = (x + clip) >> 3; c <= (x + w - 1) >> 3; c++) {
        const row = r % (ph * 2), col = c % (pw * 2), page = (pages >> (((row / ph) | 0) * 8 + ((col / pw) | 0) * 4)) & 15;
        cells.add((page * ph + (row % ph)) * pw + (col % pw));
        tiles.add(bank + this.cell(mem, page, col % pw, row % ph)[0]);
      }
    } else if (op[0] === 'sprites') sprites = op;
    else if (op[0] === 'plane') this.#seen(op, mem, cells, tiles);
    else if (op[0] === 'columns') this.#columned(op, mem, cells, tiles);
    else if (op[0] === 'turn') this.#turned(op, mem, cells, tiles);
    else if (op[0] === 'objects') { sprites = op; sets.add(op[1]); }
    const moved = [];
    if (sprites) {
      const sized = sprites[0] === 'objects', bank = sprites[1], tall = sprites[5];
      this.objects(mem, tall).forEach((now, i) => {
        const old = view.sprites[i];
        // Sprites that cannot be seen are parked below the screen and otherwise left alone.
        if (now && sized) { for (const t of this.parts(now)) for (const s of sets) tiles.add(s + t); } else if (now) for (let j = 0; j < tall; j++) tiles.add(bank + now[2] + j); else now = [old[0], old[1] < this.setup.size[1] ? this.setup.size[1] : old[1], ...old.slice(2)];
        const d = now.map((v, j) => v - old[j]);
        if (d.some(Boolean)) moved.push([i, d]);
      });
    }
    const banks = [];
    const fresh = [];
    fresh.fresh = true;
    for (const n of [...tiles].sort((a, b) => a - b)) { const had = fresh.length, at = this.#slot(mem, n, fresh); if (fresh.length === had) this.#bank(banks, n, at); }
    out.push(...uploads.splice(0), ...this.#redraws(fresh, mem, cells), ...packed(banks), ...this.#cells(mem, cells));
    for (const [at, want] of this.lines?.(segment) ?? []) {
      let last = 0, moved = false;
      const data = Array.from(want, (v, l) => { const d = v - view.tables[at][l], more = d - last; last = d; if (d) moved = true; return more; });
      if (moved) out.push({ k: 'table', at, data });
    }
    if (ops.some(o => o.op[0] !== 'fill')) out.push(...runs(this.palette(segment), view.palette).map(([at, data]) => ({ k: 'palette', at, data })));
    if (moved.length) out.push({ k: 'sprites', data: moved });
    const spun = [];
    if (sprites && this.matrices) this.matrices(mem).forEach((m, i) => { const d = m?.map((v, j) => v - view.matrices[i][j]); if (d?.some(Boolean)) spun.push([i, d]); });
    if (spun.length) out.push({ k: 'matrix', data: spun });
    for (const [at, want, y0, y1] of this.painted?.(segment, ops) ?? []) { const e = this.repaint(view.surfaces, at, want, y0, y1); if (e) out.push(e); }
    return out;
  }
  // Map squares a layer shows, following its per-line scroll.
  #seen([, bank, , , y0, y1, x, y, first, cols, rows, , , , mosaic, xs, ys], mem, cells, tiles) {
    const [w] = this.setup.size, [pw, ph] = this.setup.page, W = pw * cols, H = ph * rows, T = mem.tables, reach = new Map();
    for (let l = y0; l < y1; l++) {
      const row = mod((y + l - (mosaic > 1 ? l % mosaic : 0) - y0 + (ys ? T[ys - 1][l] : 0)) >> 3, H), a = (x + (xs ? T[xs - 1][l] : 0)) >> 3, b = (x + (xs ? T[xs - 1][l] : 0) + w - 1) >> 3, had = reach.get(row);
      if (!had) reach.set(row, [[a, b]]); else if (had.at(-1)[0] !== a || had.at(-1)[1] !== b) had.push([a, b]);
    }
    for (const [row, spans] of reach) for (const [a, b] of spans) for (let c = a; c <= b; c++) {
      const col = mod(c, W), page = first + ((row / ph) | 0) * cols + ((col / pw) | 0), at = (page * ph + (row % ph)) * pw + (col % pw);
      if (cells.has(at)) continue;
      cells.add(at); tiles.add(bank + this.cell(mem, page, col % pw, row % ph)[0]);
    }
  }
  #columned([, bank, , , y0, y1, x, y, first, cols, rows, , , , mosaic, across, down], mem, cells, tiles) {
    const [w] = this.setup.size, [pw, ph] = this.setup.page, T = mem.tables, low = mod(x, 8);
    for (let k = 0; k <= (w - 1 + low) >> 3; k++) {
      const a = across ? T[across - 1][k] : 0, d = down ? T[down - 1][k] : 0, col = mod((a ? a - 1 : x - low) + k * 8, pw * 8 * cols) >> 3;
      for (let l = y0, was = -1; l < y1; l++) {
        const line = mosaic > 1 ? l - (l % mosaic) : l, row = mod(d ? d - 1 + line : y + line - y0, ph * 8 * rows) >> 3;
        if (row === was) continue;
        was = row;
        // A scroll that is not a multiple of eight can show a second tile in one column.
        for (const c of a && (a - 1) & 7 ? [col, (col + 1) % (pw * cols)] : [col]) {
          const page = first + ((row / ph) | 0) * cols + ((c / pw) | 0), at = (page * ph + (row % ph)) * pw + (c % pw);
          if (cells.has(at)) continue;
          cells.add(at); tiles.add(bank + this.cell(mem, page, c % pw, row % ph)[0]);
        }
      }
    }
  }
  #turned([, bank, y0, y1, x, y, dx, dy, ex, ey, first, , edge, , warp, , size], mem, cells, tiles) {
    const [w] = this.setup.size, [pw, ph] = this.setup.page, T = mem.tables;
    if (edge === 2) tiles.add(bank);
    for (let l = y0; l < y1; l++) {
      let X = x + ((ex * (l + 1)) & ~63), Y = y + ((ey * (l + 1)) & ~63), a = dx, c = dy;
      if (warp) [X, Y, a, c] = [T[warp - 1][l], T[warp][l], T[warp + 1][l], T[warp + 2][l]];
      for (let i = 0; i < w; i++) {
        const u = (X + a * i) >> 8, v = (Y + c * i) >> 8;
        if (edge && (u < 0 || v < 0 || u >= size || v >= size)) continue;
        const cx = (u & (size - 1)) >> 3, cy = (v & (size - 1)) >> 3, page = first + ((cy / ph) | 0) * 4 + ((cx / pw) | 0), at = (page * ph + (cy % ph)) * pw + (cx % pw);
        if (cells.has(at)) continue;
        cells.add(at); tiles.add(bank + this.cell(mem, page, cx % pw, cy % ph)[0]);
      }
    }
  }
  // New artwork, sent as what changed since the tile it replaces when that is smaller. Games that draw their own picture
  // often keep two and swap, so the last picture may sit a fixed distance away in tile numbers.
  #redraws(fresh, mem, cells) {
    if (!fresh.length) return [];
    const { view } = this, tries = [undefined, 0];
    if (fresh.length > 3) {
      const { page: [pw, ph] } = this.setup, votes = new Map();
      for (const at of cells) { const page = (at / (pw * ph)) | 0, d = view.cells[at] - this.cell(mem, page, at % pw, ((at % (pw * ph)) / pw) | 0)[0]; if (d) votes.set(d, (votes.get(d) ?? 0) + 1); }
      const [best] = [...votes].sort((a, b) => b[1] - a[1]);
      if (best?.[1] > 7) tries.push(best[0]);
    }
    const make = choose => {
      const out = new Map();
      for (const t of fresh) {
        const [off, was] = choose(t), key = t.depth + '/' + off;
        if (!out.has(key)) out.set(key, { k: 'redraw', depth: t.depth, off, n: [], at: [], data: [], was: off === undefined ? undefined : [] });
        const e = out.get(key);
        e.n.push(t.n); e.at.push(t.at); e.data.push(t.px); e.was?.push(was);
      }
      // Later ones must not look at numbers an earlier one just changed, so plain artwork goes last and shared numbers fall back to it.
      return [...out.values()].sort((a, b) => (a.off === undefined) - (b.off === undefined));
    };
    const plain = make(() => [undefined]);
    if (tries.length === 2 && fresh.every(t => !this.view.bank[t.n])) return plain;
    const taken = new Map(fresh.map(t => [t.n, t.depth]));
    const mixed = make(t => {
      let best = [undefined], least = cost(t.px, null);
      for (const off of tries.slice(1)) {
        // A tile some other instruction changes first cannot be used from here.
        if (off && taken.has(t.n + off)) continue;
        if (t.n + off < 0) continue;
        const was = view.shown(t.n + off, t.depth), c = cost(t.px, was);
        if (c < least) { least = c; best = [off, was]; }
      }
      return best;
    });
    const size = list => this.encoder.frame({ groups: [list] }, false).length;
    return size(mixed) < size(plain) ? mixed : plain;
  }
  #bank(banks, n, at) {
    const p = banks.at(-1);
    if (this.view.bank[n] === at) return false;
    if (p && p.at + p.n === n && p.slot + p.n === at) p.n++; else banks.push({ k: 'bank', at: n, slot: at, n: 1 });
    return true;
  }

  #cells(mem, wanted, most = Infinity) {
    const { view } = this, { page: [pw, ph], block: bs, pages } = this.setup, aw = Math.ceil(pw / bs), ah = Math.ceil(ph / bs), sets = Array.from({ length: pages }, () => [new Map(), new Map()]);
    for (const at of wanted) {
      const page = (at / (pw * ph)) | 0, y = ((at % (pw * ph)) / pw) | 0, x = at % pw, [t, a] = this.cell(mem, page, x, y), b = ((y / bs) | 0) * aw + ((x / bs) | 0), [cells, attrs] = sets[page];
      if (view.cells[at] !== t && most-- > 0) cells.set(y * pw + x, t);
      if (view.attrs[page * aw * ah + b] !== a && !attrs.has(b) && most-- > 0) attrs.set(b, a);
    }
    return sets.flatMap(([c, a], page) => [...boxes(c, pw, ph).map(e => ({ k: 'cells', page, ...e })), ...boxes(a, aw, ah).map(e => ({ k: 'attrs', page, ...e }))]);
  }

  // Use spare room for things the picture does not need yet.
  #early(mem, room) {
    const { page: [pw, ph], pages, banks: count } = this.setup, out = this.#cells(mem, this.spare ? this.spare(mem) : Array.from({ length: pw * ph * pages }, (_, i) => i), room | 0), uploads = [], banks = [];
    room -= out.reduce((n, e) => n + 5 + e.data.length, 0);
    for (const n of this.spareTiles ? this.spareTiles(mem) : Array.from({ length: count }, (_, i) => i)) {
      if (room <= 8) break;
      const had = this.slots, at = this.#slot(mem, n, uploads);
      if (this.slots !== had) room -= (this.depth?.(n) ?? 2) * 7;
      if (this.#bank(banks, n, at)) room -= 4;
    }
    return [...uploads, ...banks, ...out];
  }

  #wrong(want) {
    const { g: { b }, colors } = this.view, found = [];
    let count = 0;
    for (let i = 0; i < want.length; i++) if (b[i] !== colors[want[i]]) {
      count++;
      const p = found.at(-1);
      if (p && i - (p[0] + p[1].length) < 3) { while (p[0] + p[1].length <= i) p[1].push(want[p[0] + p[1].length]); } else found.push([i, [want[i]]]);
    }
    return { count, runs: found };
  }
  #copy() { const v = this.view; return [v.cells.slice(), v.attrs.slice(), v.bank.slice(), v.palette.slice(), v.sprites.map(s => [...s]), v.tables.map(t => t.slice()), v.matrices.map(m => [...m]), v.surfaces.map(s => s.b.slice())]; }
  #restore([a, b, c, d, e, f, m, s]) { const v = this.view; v.cells.set(a); v.attrs.set(b); v.bank.set(c); v.palette.set(d); v.sprites = e.map(s => [...s]); f.forEach((t, i) => v.tables[i].set(t)); v.matrices = m.map(x => [...x]); s.forEach((b, i) => v.surfaces[i].b.set(b)); }
}

const mod = (a, b) => ((a % b) + b) % b;
/** Collects changes to each voice's step, volume and shape, and sends only the ones that differ. */
export class Voices {
  constructor(first, tick) { this.was = first; this.tick = tick; this.events = []; }
  set(cycle, voice, now) {
    const t = Math.round(cycle / this.tick), was = this.was[voice];
    // A silent voice keeps its last pitch and shape, so nothing is sent for changes nobody can hear.
    if (!now[1]) now = [was[0], 0, was[2]];
    now.forEach((x, f) => { if (x !== was[f]) { this.events.push([t, voice, f, x]); was[f] = x; } });
  }
  restart(cycle, voice, at) { this.events.push([Math.round(cycle / this.tick), voice, 3, at]); }
  take(total) { const e = this.events.map(([t, ...x]) => [Math.min(t, Math.floor(total / this.tick)), ...x]).sort((a, b) => a[0] - b[0]); this.events = []; return { total, events: e }; }
}

// Rows that differ, which is close to what the packet will hold.
function cost(px, was) { let n = 0; for (let y = 0; y < 64; y += 8) { let d = 0; for (let x = 0; x < 8; x++) d |= was ? px[y + x] ^ was[y + x] : px[y + x]; while (d) { n += d & 1; d >>= 1; } } return n; }
const packed = banks => (banks.length > 2 ? [{ k: 'banks', runs: banks.map(e => [e.at, e.slot, e.n]) }] : banks);
function runs(now, old) {
  const out = [];
  now.forEach((v, i) => { if (v === old[i]) return; const p = out.at(-1); if (p && i - (p[0] + p[1].length) < 2) { while (p[0] + p[1].length <= i) p[1].push(now[p[0] + p[1].length]); } else out.push([i, [v]]); });
  return out;
}
// Cover changed squares with rectangles, longest side first, since games draw in rows, columns and blocks.
function boxes(m, W, H) {
  const out = [];
  while (m.size) {
    const at = Math.min(...m.keys()), x = at % W, y = (at / W) | 0, has = (i, j) => i < W && j < H && m.has(j * W + i);
    let w = 1, h = 1;
    while (has(x + w, y)) w++;
    while (has(x, y + h)) h++;
    const row = j => { for (let i = 0; i < w; i++) if (!has(x + i, j)) return false; return true; }, col = i => { for (let j = 0; j < h; j++) if (!has(i, y + j)) return false; return true; };
    if (h > w) { w = 1; while (col(x + w)) w++; } else { h = 1; while (row(y + h)) h++; }
    const data = [];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { data.push(m.get((y + j) * W + x + i)); m.delete((y + j) * W + x + i); }
    out.push({ x, y, w, h, data });
  }
  return out;
}
/** Add a line to the last band of its kind when it simply continues it. */
export function band(list, name, line, fields, scroll, wrap, mem) {
  const p = list.at(-1);
  if (p?.op[0] === name && p.mem === mem && p.op[4] === line && fields.every((v, i) => p.op[i < 2 ? i + 1 : i + (scroll ? 5 : 3)] === v) && (!scroll || (p.op[5] === scroll[0] && (p.op[6] + line - p.op[3]) % wrap === scroll[1]))) p.op[4]++;
  else list.push({ op: [name, fields[0], fields[1], line, line + 1, ...(scroll ?? []), ...fields.slice(2)], mem });
}
export function fill(list, line, color) {
  const p = list.at(-1);
  if (p?.op[0] === 'fill' && p.op[2] === line && p.op[3] === color) p.op[2]++; else list.push({ op: ['fill', line, line + 1, color] });
}
