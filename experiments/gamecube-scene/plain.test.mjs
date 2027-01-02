// SPDX-License-Identifier: MIT
// node --test plain.test.mjs. Relay's tests/plain.mjs and plain.cpp compare whole pictures.
import { test } from 'node:test'; import assert from 'node:assert/strict'; import { compile, curve, Plain } from './plain.mjs'; import { Encoder } from './encoder.mjs'; import { Scene } from './scene.mjs';
let seed = 5; const rnd = n => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0, Math.floor(seed / 2 ** 32 * n)), pick = a => a[rnd(a.length)], clamp = v => Math.min(255, Math.max(0, Math.round(v)));
// Runs steps the way SCENE3.md says.
function run({ steps, kept }, v) {
  const regs = Array.from({ length: 4 }, () => [0, 0, 0, 0]), K = [v.flat, v.env, [v.m, v.m, v.m, v.m], [0, 0, 0, 0]]; for (const [n, r] of kept) regs[r] = [...K[{ flat: 0, env: 1, mixf: 2 }[n]]]; let out;
  for (const q of steps) {
    const t = v['tex' + q[20]], h = v.shade, k = (s, c) => (s < 8 ? Math.round((8 - s) * 255 / 8) : s < 16 ? K[s & 3][c] : K[s & 3][(s >> 2) - 4]), col = (i, c) => (i < 8 ? regs[i >> 1][i & 1 ? 3 : c] : [t?.[c], t?.[3], h[c], h[3], 255, 128, k(q[18], c), 0][i - 8]), al = i => (i < 4 ? regs[i][3] : [t?.[3], h[3], k(q[19], 3), 0][i - 4]);
    const sum = ([a, b, c, d], m) => { const r = d + (m[1] ? -1 : 1) * (a + (b - a) * c / 255); return m[2] ? clamp(r) : Math.round(r); }, L = [0, 1, 2].map(c => sum([0, 1, 2, 3].map(i => col(q[i], c)), q.slice(8, 13))), a = sum([4, 5, 6, 7].map(i => al(q[i])), q.slice(13, 18)); regs[q[12]].splice(0, 3, ...L); regs[q[17]][3] = a; out = [...L, a];
  }
  return out;
}
test('shading steps give what the two rounds would', () => {
  const A = ['last', 'tex0', 'tex1', 'flat', 'shade', 'env', 'one'], B = ['last', 'tex0', 'tex1', 'flat', 'shade', 'env', 'zero'], C = ['tex0', 'tex1', 'flat', 'shade', 'env', 'zero', 'one', 'tex0.a', 'tex1.a', 'flat.a', 'shade.a', 'env.a', 'lod', 'mixf'], D = ['last', 'tex0', 'tex1', 'flat', 'shade', 'env', 'one', 'zero'], a = ['tex0', 'tex1', 'flat', 'shade', 'env', 'zero']; let off = 0;
  for (let i = 0; i < 5000; i++) {
    const round = () => [pick(A), pick(B), pick(C), pick(D), pick(a), pick(a), pick([...a, 'mixf']), pick([...a, 'one'])], s = rnd(2) ? [round()] : [round(), round()], c = () => [rnd(256), rnd(256), rnd(256), rnd(256)], v = { flat: c(), env: c(), m: rnd(256), tex0: c(), tex1: c(), shade: c() }; let last = [0, 0, 0, 0];
    const get = (t, k) => { const b = t.replace('.a', ''), w = { last, zero: [0, 0, 0, 0], lod: [0, 0, 0, 0], one: [255, 255, 255, 255], mixf: [v.m, v.m, v.m, v.m] }[b] ?? v[b]; return w[b === t ? k : 3]; }; for (const q of s) last = [0, 1, 2, 3].map(k => { const o = k === 3 ? 4 : 0; return clamp((get(q[o], k) - get(q[o + 1], k)) * get(q[o + 2], k) / 255 + get(q[o + 3], k)); });
    const code = compile(s, [{}, {}]); assert.ok(code.steps.length <= 16 && code.steps.every(q => q.length === 25)); if (Math.max(...run(code, v).map((x, k) => Math.abs(x - last[k]))) > 3) off++;
  }
  assert.ok(off <= 5, off + ' of 5000 differ'); // a few need more constants at once than a step can hold
});
test('fog tables become curves', () => {
  for (const f of [w => w / 400, w => 1 - Math.exp(-w / 150), w => 1 - Math.exp(-((w / 150) ** 2))]) { const at = Uint8Array.from({ length: 256 }, (_, i) => { const n = (i & 127) + (i < 128 ? 1 : 0), z = 2 ** (n >> 4) * ((n & 15) + 16) / 16; return Math.round(255 * Math.min(1, f(300 / z))); }); assert.ok(curve(at, 300, 1).off < 0.03); }
  assert.equal(curve(new Uint8Array(256), 300, 1), null);
});
test('drifting stars stay one cheap model', () => {
  const P = new Plain(), E = new Encoder(), S = new Scene(), sky = Array.from({ length: 100 }, () => [rnd(300), rnd(220)]), size = [];
  for (let n = 0; n < 30; n++) { const q = P.frame({ width: 320, gamma: 0, draws: sky.map(([x, y]) => ({ rect: [x + n, y, x + n + 1, y + 1], uv: null, prim: 0xffffffff, scissor: [0, 0, 320, 240], s: { how: 'solid', stages: [] } })) }); const p = E.frame(q); size.push(p.length); S.next(p); assert.equal(q.draws.length, 1); assert.deepEqual(S.meshes.get(S.draws[0].mesh).pos, q.draws[0].mesh.pos); }
  assert.ok(size.at(-1) < 60, size.at(-1) + ' bytes');
});
