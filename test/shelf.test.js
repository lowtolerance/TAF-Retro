import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { runApp } from '@lowtolerance/taf/runtime';
import { TerminalSession } from '@lowtolerance/taf/session';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { makeCaps } from '@lowtolerance/taf/term/caps';
import { createRetro, loadCore, memoryStorage, play } from '../src/index.js';
import { shelfLayout } from '../src/shelf.js';
import { CARTRIDGES } from './data/cartridges.js';

const game = { id: 'a', title: 'Alpha', system: 'chip8', load: () => CARTRIDGES.chip8 };
const pair = [game, { ...game, id: 'b', title: 'Beta' }];
const text = grid => grid.ch.join('');
const press = (revision, col, row, extra) => ({
  kind: 'pointer', revision, action: 'press', col, row, button: 0,
  shift: false, alt: false, ctrl: false, deltaRows: 0, ...extra,
});

async function open(t, { games = pair, reduced = false, storage = memoryStorage(), ...services } = {}) {
  const transport = new MemoryTransport({ cells: true });
  transport.reducedMotion = reduced;
  const session = new TerminalSession(transport, { mouse: true });
  const module = await loadCore('chip8');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let state, now = 0, frame;
  const done = runApp(session, createRetro({ games, core: () => module, storage, clock: () => now }),
    { stats: s => { state = s; }, ...services });
  t.after(async () => { transport.close(); await done.catch(() => {}); });
  const send = async (input, ms = 55) => {
    if (input) transport.send(typeof input === 'string' ? input.length === 1 ? { name: 'char', ch: input } : { name: input } : input);
    await turn();
    now += ms; t.mock.timers.tick(ms);
    await turn();
    frame = transport.take().at(-1) ?? frame;
    return frame;
  };
  await send();
  return { transport, done, send, storage, get state() { return state; }, get frame() { return frame; } };
}

test('shelf hit regions follow the last visible revision, scroll, modal and resize', async t => {
  const app = await open(t, { previews: false });
  const { send, transport } = app, { list } = shelfLayout(80, 25);
  const revision = app.frame.pointerRevision;
  assert.ok(revision);
  await send(press(revision, 6, list.y + 1, { button: 2 }));
  assert.equal(app.state.picked, 'Alpha');
  await send(press(revision, 6, list.y + 1));
  assert.equal(app.state.picked, 'Beta');
  assert.notEqual(app.frame.pointerRevision, revision);
  await send(press(revision, 6, list.y + 1));
  assert.equal(app.state.playing, false, 'a stale second press cannot start a game');
  await send(press(app.frame.pointerRevision, 6, list.y, { action: 'wheel', button: null, deltaRows: -1 }));
  assert.equal(app.state.picked, 'Alpha');
  await send('f1');
  assert.match(text(app.frame), /GAME LIBRARY/);
  await send(press(app.frame.pointerRevision, 6, list.y));
  assert.equal(app.state.help, false);
  const old = app.frame.pointerRevision;
  transport.resize(40, 14);
  await send(press(old, 6, list.y));
  assert.equal(app.state.playing, false);
  assert.equal(app.frame.cols, 40);
  await send(press(app.frame.pointerRevision, 2, shelfLayout(40, 14).list.y));
  assert.equal(app.state.favorite, true);
  await send('1'); assert.equal(app.state.count, 1);
  await send('0'); assert.equal(app.state.count, 2);
  await send('q');
  assert.equal((await app.done).reason, 'left');
  assert.equal(sessionIdle(transport), true);
});

function sessionIdle(transport) {
  transport.close();
  return ['key', 'pointer', 'close', 'drain', 'resize'].every(name => transport.listenerCount(name) === 0);
}

test('reduced motion, hidden previews and host denial avoid background cartridge loads', async t => {
  let loads = 0;
  const games = [{ ...game, load() { loads++; return game.load(); } }];
  const app = await open(t, { reduced: true, games });
  await app.send(null, 500);
  assert.equal(loads, 0);
  app.transport.resize(40, 14);
  await app.send('p', 500);
  await app.send(null, 500);
  assert.equal(loads, 0);
  app.transport.resize(100, 30);
  await app.send(null, 400);
  await app.send(null, 100);
  assert.equal(loads, 1);
  assert.equal(app.state.preview, true);
  await app.send('p');
  assert.equal(app.state.preview, false);
  assert.match(text(app.frame), /PREVIEW OFF/);
  assert.equal(JSON.parse(new TextDecoder().decode(app.storage.read('library.json'))).settings.previews, false);
});

test('a host can disable previews while retaining search and immediate play', async t => {
  let loads = 0;
  const app = await open(t, { previews: false, games: [{ ...game, load() { loads++; return game.load(); } }] });
  await app.send('p', 500);
  assert.equal(app.state.previews, false);
  assert.equal(loads, 0);
  await app.send('/');
  await app.send('a');
  const { lens } = shelfLayout(80, 25);
  await app.send(press(app.frame.pointerRevision, lens.x + 1, lens.y));
  assert.equal(app.state.query, 'a');
  await app.send(press(app.frame.pointerRevision, lens.x + 1, lens.y + 1));
  assert.equal(app.state.playing, true);
  assert.equal(loads, 1);
  await app.send('escape'); await app.send('up'); await app.send('enter');
  assert.equal(app.state.playing, false);
  assert.ok(app.frame.pointerRevision, 'pointer ownership restored after gameplay');
  assert.ok(app.storage.read('a.last'));
  await app.send('escape');
  await app.send('2'); assert.equal(app.state.tab, 'Recent');
});

test('late preview loads cannot overwrite a new selection or a native help overlay', async t => {
  let finish, shows = 0, active = false;
  const pending = new Promise(resolve => { finish = resolve; });
  const app = await open(t, {
    games: [{ ...game, load: () => pending }, pair[1]],
    previewDisplay: {
      clear() { active = false; },
      show(frame, cols, rows, { area }) {
        assert.ok(area.x > 0 && area.x + area.w <= cols && area.y + area.h <= rows);
        shows++; active = true; return true;
      },
    },
  });
  await app.send(null, 300);
  await app.send('down');
  finish(game.load());
  await app.send();
  assert.equal(shows, 0);
  await app.send(null, 300); await app.send();
  assert.equal(active, true);
  await app.send('f1');
  assert.equal(active, false);
  await app.send('escape');
  assert.equal(active, true);
  await app.send('q');
  assert.equal(active, false);
});

test('negotiated SGR mouse is scoped to the shelf and returns the terminal to keyboard input', async t => {
  const transport = new MemoryTransport({ caps: makeCaps('modern', { mouse: 'sgr' }), capacity: 100 });
  t.after(() => transport.close());
  let selected;
  const done = play(transport, createRetro({ games: pair, core: loadCore, storage: memoryStorage() }), {
    previews: false, stats: s => { selected = s.picked; },
  });
  await turn();
  const bytes = () => Buffer.concat(transport.take()).toString();
  assert.match(bytes(), /\x1b\[\?1000h/);
  transport.send('\x1b[<0;6;' + (shelfLayout(80, 25).list.y + 2) + 'M');
  await turn();
  assert.equal(selected, 'Beta');
  transport.send('q');
  assert.equal((await done).reason, 'left');
  assert.match(bytes(), /\x1b\[\?1000l/);
});

test('idle shelf, help and paused game repaint across negotiated tiers without losing selection', async t => {
  const app = await open(t, { previews: false });
  const { transport, send } = app;
  const tier = async color => {
    transport.caps.color = color;
    await send(null, 250);
    return app.frame;
  };
  const high = frame => Math.max(...frame.fg, ...frame.bg);
  assert.ok(high(app.frame) > 255);
  assert.ok(high(await tier(16)) < 16);
  const indexed = high(await tier(256));
  assert.ok(indexed > 15 && indexed <= 255);
  await send('f1');
  assert.ok(high(await tier(16)) < 16);
  assert.match(text(app.frame), /GAME LIBRARY/);
  await send('escape');
  await tier('truecolor');
  await send('enter');
  await send('escape');
  await send('up'); // Keep "Back to the games" selected across a change in menu length.
  const count = app.state.frames;
  assert.ok(high(await tier(16)) < 16);
  assert.equal(app.state.frames, count);
  assert.match(text(app.frame), /PAUSED/);
  await send('enter');
  assert.equal(app.state.playing, false);
  await send('q');
});
