// SPDX-License-Identifier: GPL-2.0-or-later
// Server side: recover the camera from points that are only known as the camera saw them.
// Moving a camera never changes the distances between points, so three points in a row can be recognized by the sides of their triangle.
// A recognized triangle gives the whole movement. Everything that follows one movement shares one view. New points are turned back into the
// place they would have had at the start, so each has to be sent only once.
const { sqrt, abs, round, floor, hypot } = Math;
const TURN = 2 ** 22, FINE = 16;
// A fit is only sure near the points it came from. Further out the error grows with the distance, measured in sizes of that patch.
// Beyond a few units a match means nothing, so the point has to wait for a better fit.
const loose = (V, p, slack) => { const t = V.reach ? slack * 1.5 + (Math.max(0, gap(p, V.mid) - V.reach) * 0.05) / V.reach : slack * 6; return t > 3 ? 0 : t; };
/** Turn a unit quaternion and a move into numbers for the client, and back exactly the way the client does it. */
export const pack = ({ q, t }, grain, center, zoom) => { const s = q[3] < 0 ? -1 : 1; return [round(q[0] * s * TURN), round(q[1] * s * TURN), round(q[2] * s * TURN), ...t.map(v => round((v / grain) * FINE)), ...center, zoom]; };
const turn = ([x, y, z, w]) => [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
const go = (R, t, p) => [R[0] * p[0] + R[1] * p[1] + R[2] * p[2] + t[0], R[3] * p[0] + R[4] * p[1] + R[5] * p[2] + t[1], R[6] * p[0] + R[7] * p[1] + R[8] * p[2] + t[2]];
const back = (R, t, p) => { const a = p[0] - t[0], b = p[1] - t[1], c = p[2] - t[2]; return [R[0] * a + R[3] * b + R[6] * c, R[1] * a + R[4] * b + R[7] * c, R[2] * a + R[5] * b + R[8] * c]; };
const gap = (a, b) => hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], less = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** The turn and move that best carry points a onto points b (Horn's method). */
export function fit(a, b) {
  const n = a.length, mean = s => [0, 1, 2].map(i => s.reduce((v, p) => v + p[i], 0) / n), A = mean(a), B = mean(b), S = new Float64Array(9);
  for (let k = 0; k < n; k++) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i * 3 + j] += (a[k][i] - A[i]) * (b[k][j] - B[j]);
  const [xx, xy, xz, yx, yy, yz, zx, zy, zz] = S, N = [[xx + yy + zz, yz - zy, zx - xz, xy - yx], [yz - zy, xx - yy - zz, xy + yx, zx + xz], [zx - xz, xy + yx, yy - xx - zz, yz + zy], [xy - yx, zx + xz, yz + zy, zz - xx - yy]];
  const V = largest(N), q = [V[1], V[2], V[3], V[0]], R = turn(q), c = go(R, [0, 0, 0], A); return { q, R, t: [B[0] - c[0], B[1] - c[1], B[2] - c[2]] };
}
// The main direction of a 4 by 4 symmetric table, by repeated plane turns.
function largest(M) {
  const a = M.map(r => [...r]), v = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  for (let s = 0; s < 24; s++) { let off = 0; for (let p = 0; p < 3; p++) for (let q = p + 1; q < 4; q++) { if (!a[p][q]) continue; off += abs(a[p][q]); const h = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(h || 1) / (abs(h) + sqrt(h * h + 1)), c = 1 / sqrt(t * t + 1), z = t * c; for (let k = 0; k < 4; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - z * y; a[k][q] = z * x + c * y; } for (let k = 0; k < 4; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - z * y; a[q][k] = z * x + c * y; } for (let k = 0; k < 4; k++) { const x = v[k][p], y = v[k][q]; v[k][p] = c * x - z * y; v[k][q] = z * x + c * y; } } if (off < 1e-14 * (abs(a[0][0]) + abs(a[1][1]) + abs(a[2][2]) + abs(a[3][3]))) break; }
  let b = 0; for (let i = 1; i < 4; i++) if (a[i][i] > a[b][b]) b = i; return v.map(r => r[b]);
}

export class Camera {
  known = []; whole = []; when = []; clock = 0; cells = new Map(); triples = new Map(); past = []; grain = 0; stats = { points: 0, known: 0, views: 0 };
  #slot(x, y, z) { return (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0; }
  #key(p) { const s = this.cell; return this.#slot(floor(p[0] / s), floor(p[1] / s), floor(p[2] / s)); }
  // The known point closest to p, or -1. Only the cells within reach are looked at.
  #near(p, most) {
    if (!most) return -1;
    const s = this.cell, lo = p.map(v => floor((v - most) / s)), hi = p.map(v => floor((v + most) / s)); let best = -1, d = most;
    for (let i = lo[0]; i <= hi[0]; i++) for (let j = lo[1]; j <= hi[1]; j++) for (let k = lo[2]; k <= hi[2]; k++) { const c = this.cells.get(this.#slot(i, j, k)); if (c) for (const n of c) { const g = gap(this.known[n], p); if (g < d) { d = g; best = n; } } }
    return best;
  }
  #add(p) { const w = p.map(v => round(v / this.grain)), c = w.map(v => v * this.grain), n = this.known.length; this.known.push(c); this.whole.push(w); const k = this.#key(c), had = this.cells.get(k); if (had) had.push(n); else this.cells.set(k, [n]); return n; }
  // The sides of a triangle, or nothing when it is too thin to fix a turn.
  #sides(a, b, c) { const x = gap(a, b), y = gap(b, c), z = gap(a, c), s = this.side; if (x < s * 8 || y < s * 8 || z < s * 8 || x > 1e5 || y > 1e5) return null; const area = hypot(...cross(less(b, a), less(c, a))); return area < 0.05 * x * z ? null : round(x / s) + ',' + round(y / s) + ',' + round(z / s); }
  /** seen: [x, y, z] in the camera's own space, in the order the program worked them out. Returns for each its view and its point. */
  frame(seen) {
    const n = seen.length, at = new Int32Array(n).fill(-1), who = new Array(n).fill(null), views = [];
    this.clock++; if (!n) return [];
    if (!this.grain) { this.grain = 1 / 32; this.side = 0.06; this.cell = 2; }
    this.now = new Set(); const slack = p => 0.15 + hypot(...p) * 8e-5, keys = []; for (let i = 0; i + 2 < n; i++) keys.push(this.#sides(seen[i], seen[i + 1], seen[i + 2]));
    const take = V => {
      // Gather what follows this movement, settle it with all of them, and gather again. A fit from a small patch is vague far away, so this
      // goes on for as long as more points join.
      let size = 0; for (let r = 0; r < 8; r++) {
        const a = [], b = [], got = [], last = r === 7; for (let i = 0; i < n; i++) { if (who[i]) continue; const m = this.#near(back(V.R, V.t, seen[i]), last ? slack(seen[i]) : loose(V, seen[i], slack(seen[i]))); if (m >= 0) { a.push(this.known[m]); b.push(seen[i]); got.push([i, m]); } }
        if (got.length < 4) return false; const done = r > 1 && got.length <= size * 1.02; size = got.length;
        const thin = Math.ceil(size / 300); Object.assign(V, fit(a.filter((_, i) => i % thin === 0), b.filter((_, i) => i % thin === 0))); V.mid = [0, 1, 2].map(k => b.reduce((t, p) => t + p[k], 0) / b.length); V.reach = Math.max(0.5, sqrt(b.reduce((t, p) => t + gap(p, V.mid) ** 2, 0) / b.length)); if (done) r = 6; if (r < 7 && !last) continue;
        V.size = size; for (const [i, m] of got) { who[i] = V; at[i] = m; this.now.add(m); } break;
      }
      views.push(V); return true;
    };
    // Guesses: last frame's views, still and carried forward, and every recognized triangle. Equal pieces can stand in many places, so a guess
    // is judged by how much of the whole scene it explains, and the best one goes first.
    // A piece that looks like one seen long ago, or like one in view right now, is a twin and not the same thing moving. It is new.
    const fresh = (t, age) => t.every(m => this.clock - this.when[m] <= age);
    for (let more = true; more && views.length < 24;) {
      const left = []; for (let i = 0; i < n; i++) if (!who[i]) left.push(i); if (left.length < 4) break;
      const some = left.length > 72 ? Array.from({ length: 72 }, (_, k) => left[floor((k * left.length) / 72)]) : left, guesses = [];
      if (!views.length) for (const V of this.past) { guesses.push(V); if (V.carried) guesses.push(V.carried); } else for (const V of this.past.slice(1)) guesses.push(V, ...(V.carried ? [V.carried] : []));
      const good = left.filter(i => keys[i] && !who[i + 1] && !who[i + 2] && this.triples.has(keys[i])), step = Math.max(1, floor(good.length / 24));
      for (let g = 0; g < good.length && guesses.length < 160; g += step) { const i = good[g]; for (const t of this.triples.get(keys[i])) if (!views.length ? fresh(t, 120) : fresh(t, 8) && !t.some(m => this.now.has(m))) guesses.push(Object.assign(fit(t.map(m => this.known[m]), [seen[i], seen[i + 1], seen[i + 2]]), { from: i, mid: seen[i + 1], reach: gap(seen[i], seen[i + 2]) })); }
      let best = null, score = 3; for (const V of guesses) { let s = 0; for (const i of some) { if (this.#near(back(V.R, V.t, seen[i]), loose(V, seen[i], slack(seen[i]))) >= 0) s += 1; } for (let k = V.from ?? n; k < Math.min(n, V.from + 12); k++) if (!who[k] && this.#near(back(V.R, V.t, seen[k]), slack(seen[k]) * 2) >= 0) s += 0.25; if (s > score) { score = s; best = V; } }
      more = !!best && take({ q: best.q, R: best.R, t: best.t, mid: best.from === undefined ? null : best.mid, reach: best.from === undefined ? 0 : best.reach });
    }
    const main = views.reduce((a, v) => (!a || v.size > a.size ? v : a), null) ?? this.past[0] ?? { q: [0, 0, 0, 1], R: turn([0, 0, 0, 1]), t: [0, 0, 0], size: 0 };
    this.stats.points += n; this.stats.known += at.reduce((c, m) => c + (m >= 0 ? 1 : 0), 0); this.stats.views += views.length;
    // New points belong with their neighbors in the program's order, or else with the largest view.
    for (let i = 0; i < n; i++) { if (who[i]) continue; let V = null; for (let k = 1; k < 9 && !V; k++) V = (at[i - k] >= 0 && who[i - k]) || (at[i + k] >= 0 && who[i + k]) || null; who[i] = V ?? main; }
    for (let i = 0; i < n; i++) if (at[i] < 0) { const p = back(who[i].R, who[i].t, seen[i]), m = this.#near(p, 0.15); at[i] = m >= 0 ? m : this.#add(p); }
    for (let i = 0; i < keys.length; i++) if (keys[i] && who[i] === who[i + 1] && who[i] === who[i + 2]) { const t = [at[i], at[i + 1], at[i + 2]], had = this.triples.get(keys[i]); if (!had) this.triples.set(keys[i], [t]); else if (had.length < 16 && !had.some(h => h[0] === t[0] && h[1] === t[1] && h[2] === t[2])) had.push(t); }
    const old = this.past; this.past = views.length ? views.sort((a, b) => b.size - a.size).slice(0, 8) : [main];
    // Carry a view forward by repeating its last step. It continues the old view that is closest to it.
    for (const V of this.past) { const o = old.reduce((a, b) => (!a || gap(b.t, V.t) < gap(a.t, V.t) ? b : a), null); if (!o || o === V) continue; const q = V.q.map((v, i) => 2 * v - o.q[i] * (V.q.reduce((s, x, k) => s + x * o.q[k], 0) < 0 ? -1 : 1)), m = Math.hypot(...q) || 1, u = q.map(v => v / m); V.carried = { q: u, R: turn(u), t: V.t.map((v, i) => 2 * v - o.t[i]) }; }
    for (const m of at) this.when[m] = this.clock;
    const out = who.map((V, i) => ({ view: V, point: this.whole[at[i]] }));
    if (this.known.length > 50000) { this.known = []; this.whole = []; this.when = []; this.cells.clear(); this.triples.clear(); this.past = []; }
    return out;
  }
}
