import test from 'node:test';
import assert from 'node:assert/strict';
import { Shapes } from '@lowtolerance/rbi';
import { N64Stream } from './n64.mjs';
import { project, triangleEdges } from './project.mjs';

// A long edge starting at (10, 0) crosses the top at (13, 0.75).
// Short edges meet at (20.25, 8), then rejoin the long edge at (74, 16).
function face() {
  const args = new Uint32Array(44);
  args.set([0xcf000040, (32 << 16) | 3, 20.25 * 65536, 6.71875 * 65536,
    10 << 16, 4 << 16, 12.25 * 65536, 1 << 16]);
  args[8] = (128 << 16) | 64;
  args[10] = 4 << 16; // dR/dX
  args[16] = 8;       // dG/dE
  args[25] = 16384 << 16;
  args[26] = 32 << 16;
  args[32] = 4;
  args.set([1000 << 15, 4 << 15, 8 << 15, 0], 40);
  return { args, flags: 7, sl: 0, tl: 0 };
}

test('fractional top advances the long edge and its gradients together', () => {
  const { vertices, cost } = project(face());
  assert.deepEqual(vertices, [
    208, 12, 1006, 0, 6, 16384, 0x804600,
    324, 128, 977, -1392, 64, 16384, 0x298000,
    1184, 256, 1128, 0, 128, 16384, 0x80c000,
  ]);
  assert.equal(cost, (61 + 2) * (16 + 2));
});

test('edge positions are signed 28-bit, slopes are signed 30-bit', () => {
  const { args } = face();
  args[4] = 0x0fff0000;
  args[5] = 0x10000000;
  assert.equal(triangleEdges(args).x, -1);
  assert.equal(triangleEdges(args).slope, 4096);
  args[5] = 0x30000000;
  assert.equal(triangleEdges(args).slope, -4096);
  args[5] = 0x3ffc0000;
  assert.equal(triangleEdges(args).topX, -4);
});

test('legacy shapes use the same corners and shade before integer rounding', () => {
  const w = 128, h = 32, b = new Uint16Array(w * h);
  new Shapes({ w, h, b }).draw([{
    l: [3, ...Array(12).fill(0), 1],
    xy: [13, 1, 20, 8, 74, 16],
    rest: [128, 70, 0, 41, 128, 0, 128, 192, 0],
  }]);
  assert.ok(b.some(Boolean));
  const pixels = b.map(c => ((c & 31) << 11) | ((c & 992) << 1) | 1);
  const words = Uint32Array.of(0xff10007f, 0, ...face().args);
  const result = new N64Stream(w, h).frame({ words, pixels });
  assert.equal(result.predicted, 1);
  assert.equal(result.mismatches, 0);
});
