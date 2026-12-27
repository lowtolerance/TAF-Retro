import test from 'node:test';
import assert from 'node:assert/strict';
import { runApp } from '@lowtolerance/taf/runtime';
import { TerminalSession } from '@lowtolerance/taf/session';
import { MemoryTransport } from '@lowtolerance/taf/transport/memory';
import { browserInput } from '../src/controller.js';
import { createRetro, loadCore, memoryStorage, PAD } from '../src/index.js';
import { Keyboard } from '../src/keyboard.js';
import { SYSTEMS, keysFor } from '../src/systems.js';
import { CARTRIDGES } from './data/cartridges.js';

function fixture(t) {
  const keyboard = new Keyboard(), state = {}, timers = new Set();
  const pad = { connected: true, index: 1, mapping: 'standard', axes: [0, 0], buttons: [] };
  const host = Object.assign(new EventTarget(), {
    navigator: { getGamepads: () => [null, pad] },
    document: Object.assign(new EventTarget(), { hasFocus: () => true, hidden: false }),
    requestAnimationFrame(fn) { timers.add(fn); return fn; },
    cancelAnimationFrame(fn) { timers.delete(fn); },
  });
  const input = browserInput(keyboard, () => state, host);
  t.after(() => input.dispose());
  const take = () => keyboard.take().map(k => (k.down ? '+' : '-') + k.name);
  const press = (...buttons) => {
    pad.buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: buttons.includes(i) }));
    assert.equal(timers.size, 1);
    const [next] = timers;
    timers.clear(); next();
  };
  const frame = (...buttons) => { press(...buttons); return take(); };
  return { pad, host, input, state, take, frame, timers, keyboard, press };
}

test('shelf, menu and game retain only new gamepad presses after a change of screen', t => {
  const { input, state, frame, take } = fixture(t);
  assert.deepEqual(frame(2, 4, 13), ['+f', '+left', '+down']);
  assert.deepEqual(frame(0), ['-f', '-left', '-down', '+enter']);
  Object.assign(state, { playing: true, system: SYSTEMS.nes });
  input.reset();
  assert.deepEqual(take(), ['-enter']);
  assert.deepEqual(frame(0), []);
  assert.deepEqual(frame(1, 9, 15), ['+x', '+enter', '+right']);
  assert.deepEqual(frame(7), ['-x', '-enter', '-right', '+escape']);
  state.menu = true;
  input.reset();
  assert.deepEqual(frame(7), ['-escape']);
  assert.deepEqual(frame(0), ['+enter']);
  assert.deepEqual(frame(1), ['-enter', '+escape']);
  Object.assign(state, { playing: false, typing: true });
  input.reset();
  assert.deepEqual(frame(2), ['-escape']); // Don't type an F in the search box.
});

test('standard controller reaches every system button through its existing key bindings', t => {
  const { state, frame } = fixture(t);
  state.playing = true;
  for (const system of Object.values(SYSTEMS)) {
    state.system = system;
    const keys = keysFor(system);
    const events = frame(0, 1, 2, 3, 4, 5);
    assert.deepEqual(new Set(events.map(name => keys.get(name.slice(1)))),
      new Set(system.buttons.map(([, bit]) => bit)), system.name);
    frame();
    assert.deepEqual(frame(6, 8, 9), system.keypad ? ['+tab', '+enter'] : ['+r', '+tab', '+enter']);
    frame();
  }
});

test('stick hysteresis, overlapping touch and keys, and disconnect release only their own input', t => {
  const { input, host, pad, take, frame, timers } = fixture(t);
  pad.axes = [0.6, -0.75];
  assert.deepEqual(frame(), ['+up', '+right']);
  pad.axes = [0.41, -0.25];
  assert.deepEqual(frame(), ['-up']);
  const touch = {};
  input.event('ArrowRight', 'right', true);
  input.event(touch, 'right', true);
  assert.deepEqual(frame(15), []);
  pad.axes = [0, 0];
  assert.deepEqual(frame(15, 0), ['+enter']);
  pad.connected = false;
  host.dispatchEvent(Object.assign(new Event('gamepaddisconnected'), { gamepad: pad }));
  assert.deepEqual(take(), ['-enter']);
  input.event('ArrowRight', 'right', false);
  assert.deepEqual(take(), []);
  input.event(touch, 'changed', false);
  assert.deepEqual(frame(), ['-right']);
  assert.equal(timers.size, 0);
});

test('focus, policy denial, visibility and teardown cancel holds and stop polling', t => {
  const { host, pad, take, frame, input, timers } = fixture(t);
  assert.deepEqual(frame(0), ['+enter']);
  input.event('KeyZ', 'z', true);
  host.dispatchEvent(new Event('blur'));
  assert.deepEqual(take(), ['+z', '-enter', '-z']);
  assert.equal(timers.size, 0);
  host.dispatchEvent(new Event('focus'));
  assert.deepEqual(frame(0), []); // still held on return
  assert.deepEqual(frame(2), ['+f']);
  host.document.hidden = true;
  host.document.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(take(), ['-f']);
  assert.equal(timers.size, 0);
  host.document.hidden = false;
  pad.mapping = '';
  host.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(timers.size, 0);
  pad.mapping = 'standard';
  host.dispatchEvent(new Event('gamepadconnected'));
  assert.deepEqual(frame(0), ['+enter']);
  host.navigator.getGamepads = () => { throw new Error('blocked'); };
  assert.deepEqual(frame(), ['-enter']);
  assert.equal(timers.size, 0);
  input.event('KeyX', 'x', true);
  input.dispose();
  assert.deepEqual(take(), ['+x', '-x']);
  host.navigator.getGamepads = () => [pad];
  host.dispatchEvent(new Event('gamepadconnected'));
  assert.equal(timers.size, 0);
});

test('a simulated pad can launch, play, pause and leave through a TAF cell session', async t => {
  const { keyboard, input, state, press } = fixture(t);
  const transport = new MemoryTransport({ cells: true });
  const game = { id: 'test', title: 'Test', system: 'snes', load: () => CARTRIDGES.snes };
  const retro = createRetro({ games: [game], core: loadCore, storage: memoryStorage() });
  const expected = [
    [s => !s.playing, [0]], // launch
    [s => s.playing && s.frames >= 3 && !s.buttons, [1, 15]],
    [s => s.buttons === (PAD.a | PAD.right), [7]],
    [s => s.menu && !s.buttons, [12]], // Up wraps to Back to the games
    [s => s.menu, [0]],
    [s => !s.playing, [1]], // leave
  ];
  function stats(now) {
    transport.take();
    if (state.playing !== now.playing || state.menu !== now.menu) input.reset();
    Object.assign(state, { menu: undefined }, now);
    const [ready, buttons] = expected[0] ?? [];
    if (ready?.(now)) {
      expected.shift();
      press(...buttons);
    }
  }
  const timeout = setTimeout(() => transport.close(), 5000);
  t.after(() => { clearTimeout(timeout); transport.close(); });
  const end = await runApp(new TerminalSession(transport), retro, { keyboard, stats });
  assert.equal(end.reason, 'left');
  assert.equal(expected.length, 0);
});

test('the second Virtual Boy pad follows the right stick independently and releases in menus', t => {
  const { input, state, frame, take, pad } = fixture(t);
  Object.assign(state, { playing: true, system: SYSTEMS.vb });
  pad.axes = [-1, 0, 1, -1];
  assert.deepEqual(frame(0), ['+z', '+left', '+i', '+l']);
  pad.axes = [0, 0, -1, 1];
  assert.deepEqual(frame(), ['-z', '-left', '-i', '-l', '+j', '+k']);
  state.menu = true;
  input.reset();
  assert.deepEqual(take(), ['-j', '-k']);
  pad.axes = [0, 0, 1, 0];
  assert.deepEqual(frame(), []);
  state.menu = false;
  state.system = SYSTEMS.nes;
  pad.axes = [0, 0, -1, 0];
  assert.deepEqual(frame(), []);
});
