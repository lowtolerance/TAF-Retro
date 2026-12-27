import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { runApp } from '@lowtolerance/taf/runtime';
import { TerminalSession } from '@lowtolerance/taf/session';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { Keyboard, PAD, loadCore, memoryStorage, playGame } from '../src/index.js';
import { frameStepper, paintGate } from '../src/timing.js';
import { CARTRIDGES } from './data/cartridges.js';

test('fractional console rates stay accurate and a stalled preview discards its backlog', () => {
  for (const fps of [50, 59.7275, 60, 60.0988, 75.47]) {
    let frames = 0;
    const step = frameStepper(fps, () => frames++);
    const rate = Math.round(fps);
    for (let tick = 0; tick < rate * 60; tick++) step(tick * 1000 / rate);
    assert.ok(Math.abs(frames - fps * 60) < 1, `${frames} at ${fps}`);
    const previous = frames;
    step(65000);
    step(65000);
    assert.equal(frames - previous, 4);
  }
});

test('presentation uses fractional deadlines, caller limits and a single latest frame on recovery', () => {
  const allow = paintGate();
  let ready = true;
  const pace = { ready: () => ready };
  const count = (start, end, fps) => {
    let n = 0;
    for (let ms = start; ms < end; ms++) if (allow(ms, fps, pace)) n++;
    return n;
  };
  assert.equal(count(0, 1000, 30), 30);
  assert.equal(count(1000, 2000, 4), 4);
  ready = false;
  assert.equal(count(2000, 5000, 60), 0);
  ready = true;
  assert.equal(count(5000, 5010, 60), 1);
  assert.equal(count(5010, 6000, 0), 0);
  for (const fps of [1, 15, 24, 30, 45, 50, 60]) {
    const permit = paintGate();
    let frames = 0;
    for (let tick = 0; tick < 600; tick++) if (permit(tick * 1000 / 60, fps, pace)) frames++;
    assert.equal(frames, fps * 10);
  }
});

test('TAF simulation limits catch-up, preserves taps, pauses the core and obeys live caps during input', async t => {
  const game = { id: 'fixture', title: 'Button test', system: 'chip8' };
  const module = await loadCore('chip8'), storage = memoryStorage();
  const transport = new MemoryTransport({ cols: 48, rows: 10, cells: true });
  const session = new TerminalSession(transport), keyboard = new Keyboard(), link = { maxFPS: 4 };
  const settings = { view: 'whole', light: 2, blocks: 'quadrant' };
  let now = 0, wall = 0, state, audio = 0, stops = 0;
  link.wallClock = () => wall;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const done = runApp(session, ui => playGame(ui, {
    game, module, storage, settings, rom: CARTRIDGES.chip8, clock: () => now,
  }), {
    keyboard, link, stats: s => { state = s; },
    audio: { stream: () => ({ push() { audio++; }, stop() { stops++; } }) },
  });
  async function wait(ms) {
    wall += ms;
    if (!link.paused) now += ms;
    t.mock.timers.tick(ms);
    await turn();
  }
  const key = async name => { transport.send({ name }); await turn(); };
  try {
    await wait(1000);
    assert.equal(state.tick, 4);
    assert.equal(state.dropped, 56);
    assert.equal(state.frames, 5, 'one boot frame plus four updates');
    const start = state;
    for (let i = 0; i < 60; i++) {
      transport.send({ name: 'char', ch: 'd' });
      await wait(17);
    }
    assert.ok(state.buttons & PAD.right);
    assert.equal(state.frames - start.frames, 61);
    assert.equal(state.painted - start.painted, 4);
    assert.equal(audio, state.frames - 1);
    link.maxFPS = 30;
    for (let i = 0; i < 12; i++) await wait(17);
    assert.equal(state.buttons, 0);
    assert.ok(state.painted - start.painted >= 9);
    transport.take();

    // A stalled door ACK freezes game time without repeatedly scheduling
    // a partial tick. On release there is no debt to repay.
    link.busy = link.paused = true;
    const stalled = state;
    for (let i = 0; i < 8; i++) await wait(17);
    assert.equal(state.frames, stalled.frames);
    assert.equal(state.painted, stalled.painted);
    assert.ok(state.tick >= stalled.tick + 8);
    link.busy = link.paused = false;

    keyboard.event('left', true);
    await wait(17);
    assert.ok(state.buttons & PAD.left);
    assert.equal(state.frames, stalled.frames + 1);
    keyboard.event('left', false);
    keyboard.event('escape', true);
    await wait(17);
    assert.equal(state.menu, true);
    assert.equal(state.buttons, 0);
    const paused = state.frames;
    await wait(500);
    assert.equal(state.frames, paused);
    assert.equal(stops, 1);
    await key('escape');
    await wait(17);
    assert.equal(state.frames, paused + 1);
    await key('f1');
    await wait(50);
    const page = () => transport.take().at(-1)?.ch.join('');
    const first = page();
    await key('pagedown');
    await wait(50);
    assert.equal(state.menu, true);
    assert.notEqual(page(), first);
    await key('escape');
    await key('f12');
    assert.equal((await done).reason, 'left');
    assert.ok(storage.read('fixture.last'));
    assert.equal(session.reading, false);
    const exited = state;
    await wait(1000);
    assert.equal(state, exited);
  } finally {
    transport.close();
    await done.catch(() => {});
  }
});

test('a press and release in a single batch reach exactly one real cartridge frame', async t => {
  const game = { id: 'quick', title: 'Button test', system: 'chip8' };
  const module = await loadCore('chip8'), keyboard = new Keyboard();
  const transport = new MemoryTransport({ cells: true }), session = new TerminalSession(transport);
  const pixels = [];
  let now = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const done = runApp(session, ui => playGame(ui, {
    game, module, storage: memoryStorage(), settings: { view: 'whole', light: 2 },
    rom: CARTRIDGES.chip8, clock: () => now,
  }), {
    keyboard, paints: 60, link: { maxFPS: 60 },
    display: {
      show(frame) { pixels.push(frame.pixels[frame.pitch * 2 + 2]); return true; },
      clear() {},
    },
  });
  try {
    keyboard.event('k', true);
    keyboard.event('k', false);
    for (let i = 0; i < 2; i++) {
      now += 17;
      t.mock.timers.tick(17);
      await turn();
    }
    assert.equal(pixels.length, 3);
    assert.notEqual(pixels[0], pixels[1]);
    assert.equal(pixels[0], pixels[2]);
    assert.deepEqual(transport.take(), [], 'no cell grid with a managed bitmap');
    transport.send({ name: 'f12' });
    await done;
  } finally {
    transport.close();
    await done.catch(() => {});
  }
});
