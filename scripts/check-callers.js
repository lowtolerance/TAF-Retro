// Short in-memory gameplay exercise. No ports, downloaded games or real saves.
// Run with node scripts/check-callers.js on a development checkout.
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { playGame, loadCore, memoryStorage, play, PAD } from '../src/index.js';
import { CARTRIDGES } from '../test/data/cartridges.js';

const game = { system: 'chip8', title: 'Controller test', id: 'controller' };
const rom = CARTRIDGES.chip8, module = await loadCore('chip8');
const callers = [];
function start(i) {
  const cells = i % 3 === 2, profile = ['ansi', 'modern', 'web'][i % 3];
  const tx = new MemoryTransport({ caps: makeCaps(profile), cols: i % 2 ? 40 : 80, rows: i % 2 ? 14 : 25, cells });
  const storage = memoryStorage(), settings = { slot: 1, light: 2, blocks: 'quadrant', view: 'whole' };
  const caller = { i, tx, storage, key: ch => tx.send(cells ? { name: 'char', ch } : ch) };
  tx.write = () => true; // accept and discard, without network or physical terminal latency
  caller.done = play(tx, ui => playGame(ui, { game, rom, module, storage, settings }), {
    stats(state) { caller.state = state; caller.tapped ||= !!(state.buttons & PAD.a); },
    paints: 10, ...(!cells && { linkBytesPerSecond: 32000 }),
  }).catch(error => error.message);
  callers.push(caller);
}
function deltas(field) {
  const values = callers.map(c => c.end[field] - c.start[field]).sort((a, b) => a - b);
  return { low: values[0], p50: values[100], p95: values[190], high: values.at(-1) };
}

const timeout = setTimeout(() => {
  for (const c of callers) c.tx.close();
  process.exitCode = 1;
  console.error('Gameplay check timed out');
}, 30000);
try {
  for (let i = 0; i < 200; i++) {
    start(i);
    if (i % 10 === 9) await sleep(30);
  }
  await sleep(500);
  const begin = performance.now();
  for (const c of callers) { c.start = c.state; c.key('k'); }
  await sleep(800);
  for (const c of callers) { c.tx.resize(52, 18); c.key('p'); }
  await sleep(500);
  for (const c of callers) {
    assert.equal(c.state.menu, true);
    assert.ok(c.tapped);
    c.key('p');
  }
  await sleep(750);
  const elapsedMs = Math.round(performance.now() - begin);
  for (const c of callers) {
    assert.equal(c.state.menu, false);
    assert.equal(c.state.buttons, 0);
    c.end = c.state;
    if (c.i % 2) c.tx.close();
    else c.tx.send(c.tx.cells ? { name: 'f12' } : '\x18');
  }
  for (const c of callers) {
    const outcome = await c.done;
    c.tx.close();
    assert.ok(c.storage.read('controller.last'));
    if (c.i % 2) assert.equal(outcome, 'disconnected');
    else assert.equal(outcome.reason, 'left');
    assert.deepEqual(c.tx.eventNames(), []);
  }
  console.log({
    callers: callers.length, elapsedMs, requestedPauseMs: 500,
    frameDeltas: deltas('frames'), paintDeltas: deltas('painted'),
    droppedTickDeltas: deltas('dropped'), rssBytes: process.memoryUsage().rss,
  });
} finally {
  clearTimeout(timeout);
  for (const c of callers) c.tx.close();
}
