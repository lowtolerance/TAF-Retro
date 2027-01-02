// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// The client's half of SCENE3: unpacks packets and keeps the scene. SCENE3.md describes them. No console knowledge here.
import { In, Inflate, motion, picture, place, sweep, times } from '../n64-scene/scene.js';
import * as swarms from './swarm.mjs';
export const NORMAL = 1, COLOR = 2, NODES = 8, COORDS = 16; // what a model's corners carry, besides places
export const FIELDS = ['colors', 'eye', 'nodes', 'lamps', 'paths', 'hide'];
export class Scene {
  constructor() { this.pack = new Inflate(); this.back = 255; this.art = new Map(); this.meshes = new Map(); this.styles = new Map(); this.eyes = new Map(); this.made = [0, 0, 0, 0]; this.cells = []; this.nodes = []; this.draws = []; this.laws = []; }
  next(packet) {
    const r = new In(this.pack.next(packet)), flags = r.u(), kinds = [this.art, this.meshes, this.styles, this.eyes]; for (const m of this.meshes.values()) m.swarm?.step();
    if (flags & 1) for (const k of kinds) for (let n = r.u(), id = 0; n--;) { id += r.u(); if (!k.delete(id)) throw Error('Forgets what is not here'); }
    if (flags & 2) this.back = word(r);
    this.keep = !!(flags & 16); if (flags & 8) this.gamma = r.u();
    for (let n = r.u(); n--;) this.art.set(this.made[0]++, picture(r));
    for (let n = r.u(); n--;) this.meshes.set(this.made[1]++, mesh(r));
    for (let n = r.u(); n--;) edit(r, this.meshes.get(r.u()));
    if (flags & 4) swarms.read(r, this.meshes, this.laws);
    for (let n = r.u(); n--;) this.styles.set(this.made[2]++, JSON.parse(r.text()));
    for (let n = r.u(); n--;) this.eyes.set(this.made[3]++, { P: Float32Array.from({ length: 16 }, () => r.f()), view: Float32Array.from({ length: 6 }, () => r.f()) });
    for (let n = r.u(); n--;) this.cells[r.u()] = Float32Array.from({ length: r.u() }, () => r.f());
    const old = this.draws, draws = this.draws = []; let at = 0;
    for (;;) {
      const op = r.u(), n = op >> 2; if (op === 3) break;
      if ((op & 3) === 0) { for (let i = 0; i < n; i++) draws.push(old[at++]); }
      else if ((op & 3) === 1) at += n;
      else for (let i = 0; i < n; i++) { const d = { style: r.u(), mesh: r.u(), tex: Array.from({ length: r.u() }, () => r.u() - 1), colors: [], eye: 0, nodes: [], lamps: [], paths: [], hide: [] }; change(r, d); draws.push(d); }
    }
    for (let i = -1, n = r.u(); n--;) { i += r.u() + 1; change(r, draws[i] = { ...draws[i] }); }
    for (let n = r.u(); n--;) { const q = r.u(), k = [r.s(), r.s()]; this.nodes[q] = place(k, Array.from({ length: 12 }, () => r.s())); }
    const moves = Array.from({ length: r.u() }, () => { const k = r.u(), v = Array.from({ length: k & 1 ? 12 : 6 }, () => r.s()); return motion({ k: k >> 1, v }); });
    if (moves.length) { const b = r.bytes(this.nodes.length); for (let i = 0; i < b.length; i++) if (b[i] && this.nodes[i]) this.nodes[i] = times(this.nodes[i], moves[b[i] - 1]); }
    sweep(draws, this.nodes); if (r.i !== r.b.length) throw Error('Bytes left over'); return this;
  }
}
const word = r => ((r.b[r.i++] << 24) | (r.b[r.i++] << 16) | (r.b[r.i++] << 8) | r.b[r.i++]) >>> 0;
const list = r => Array.from({ length: r.u() }, () => r.u());
function change(r, d) { const m = r.u(); if (m & 1) { const o = d.colors; d.colors = Array.from({ length: r.u() }, (_, i) => (o[i] ?? 0) + r.s()); } if (m & 2) d.eye = r.u(); if (m & 4) d.nodes = list(r); if (m & 8) d.lamps = list(r); if (m & 16) d.paths = list(r); if (m & 32) d.hide = list(r); }
// Corner values arrive one list at a time, each number as the difference from the last.
function mesh(r) {
  const n = r.u(), has = r.u(); if (has === swarms.SWARM) return swarms.readShape(r, n); const m = { n, has, exp: r.s(), coords: [], uvexp: [], colors: [null, null], before: null }, run = (k, a = new Int32Array(n * k)) => { for (let c = 0; c < k; c++) for (let i = 0, last = 0; i < n; i++) a[i * k + c] = last += r.s(); return a; };
  m.pos = run(3); m.normal = has & NORMAL ? planes(r, new Int8Array(n * 3), 3) : null; for (let j = 0; j < 2; j++) if (has & (COLOR << j)) m.colors[j] = planes(r, new Uint8Array(n * 4), 4);
  m.node = has & NODES ? r.bytes(n).slice() : null; for (let j = 0; j < 8; j++) if (has & (COORDS << j)) { m.uvexp[j] = r.s(); m.coords[j] = run(2); }
  m.tris = new Uint32Array(r.u() * 3); for (let i = 0, last = 0; i < m.tris.length; i++) m.tris[i] = last += r.s(); return m;
}
// Bytes, added to what was there.
function planes(r, a, k) { const n = a.length / k; for (let c = 0; c < k; c++) for (let i = 0; i < n; i++) a[i * k + c] += r.b[r.i++]; return a; }
function edit(r, m) {
  const what = r.u(); if (!m || m.swarm) throw Error('Edits what is not here');
  if (what & 1) { const now = m.pos, old = m.before ?? now, o = new Int32Array(now.length); for (let c = 0; c < 3; c++) for (let i = c; i < o.length; i += 3) o[i] = 2 * now[i] - old[i] + r.s(); m.before = now; m.pos = o; }
  if (what & 2) planes(r, m.normal, 3); for (let j = 0; j < 2; j++) if (what & (4 << j)) planes(r, m.colors[j], 4);
  for (let j = 0; j < 8; j++) if (what & (16 << j)) { const a = m.coords[j]; for (let c = 0; c < 2; c++) for (let i = c; i < a.length; i += 2) a[i] += r.s(); }
}
