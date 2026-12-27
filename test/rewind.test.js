import test from 'node:test';
import assert from 'node:assert/strict';
import { Core, PAD, loadCore } from '../src/index.js';
import { Rewind } from '../src/rewind.js';
import { CARTRIDGES } from './data/cartridges.js';

test('rewind restores every byte after pruning, popping and branching', () => {
  const buffer = new Rewind(5, 65536), reference = [];
  const push = state => {
    reference.push(state.slice());
    if (reference.length > 5) reference.shift();
    buffer.push(state);
    assert.equal(buffer.length, reference.length);
    assert.ok(buffer.bytes <= buffer.budget);
  };
  const pop = () => {
    const restored = buffer.pop();
    assert.deepEqual(restored, reference.pop());
    restored.fill(17); // the caller's result cannot mutate older marks
  };
  const state = new Uint8Array(8300);
  for (let i = 1; i <= 9; i++) {
    state[0] = i;
    state[1024] = i;
    state[1536] = i;
    state[state.length - 1] = i;
    push(state.slice());
  }
  pop(); pop();
  push(new Uint8Array(8300).fill(9)); // dense change
  push(new Uint8Array(4001)); // different size
  push(new Uint8Array(4001)); // odd length
  while (reference.length) pop();
  assert.equal(buffer.bytes, 0);
  assert.equal(buffer.pop(), undefined);
});

test('rewind bounds payloads across full replacements, identical frames and an oversized state', () => {
  const buffer = new Rewind(60, 12000);
  for (let i = 0; i < 100; i++) buffer.push(new Uint8Array(5000));
  assert.equal(buffer.length, 60);
  assert.equal(buffer.bytes, 5000);
  buffer.push(new Uint8Array(6000));
  assert.equal(buffer.bytes, 11000);
  buffer.push(new Uint8Array(8000));
  assert.equal(buffer.length, 1);
  assert.equal(buffer.bytes, 8000);
  buffer.push(new Uint8Array(12001));
  assert.equal(buffer.length, 0);
  assert.equal(buffer.bytes, 0);
});

test('twenty seconds of CHIP-8 rewind remain exact and use less than a tenth of the raw history', async () => {
  const core = new Core({ module: await loadCore('chip8'), rom: CARTRIDGES.chip8 });
  const buffer = new Rewind(), expected = [];
  for (let i = 0; i < 60; i++) {
    for (let j = 0; j < 20; j++) core.run(i % 2 ? PAD.a : 0);
    const mark = core.save();
    expected.push(mark.slice());
    buffer.push(mark);
  }
  const raw = expected.length * expected[0].length;
  assert.ok(buffer.bytes < raw / 10, String(buffer.bytes));
  while (expected.length) {
    const state = buffer.pop();
    assert.deepEqual(state, expected.pop());
    assert.ok(core.load(state));
  }
});
