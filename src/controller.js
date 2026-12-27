// Browser keyboard, touch and standard gamepad edges share the same bounded
// release-aware queue. The terminal and door keep their existing input grants.
import { PAD } from './engine.js';
import { keysFor } from './systems.js';

const directions = ['up', 'down', 'left', 'right'];
const shelf = ['enter', 'escape', 'f', 'f1', 'left', 'right', 'pageup', 'pagedown', 'f1', 'enter'];
const menu = ['enter', 'escape', null, null, 'left', 'right', null, 'escape', null, 'enter'];

function bindings({ playing, system, typing, menu: paused }) {
  if (!playing) return typing ? ['enter', 'escape'] : shelf;
  if (paused) return menu;
  // Standard buttons 0..5 follow the physical RetroPad layout. Resolve
  // through the system's key table (e.g. Genesis A/B/C, CHIP-8 J/K).
  const key = new Map();
  for (const [name, bit] of keysFor(system)) if (!key.has(bit)) key.set(bit, name);
  return [key.get(PAD.b), key.get(PAD.a) ?? key.get(PAD.b), key.get(PAD.y),
    key.get(PAD.x), key.get(PAD.l), key.get(PAD.r), system.keypad ? null : 'r',
    'escape', 'tab', 'enter'];
}

// Stay down through small fluctuations near the axis threshold. A stick and
// D-pad pointing the same way represent a single physical direction here.
function sample(pad, previous) {
  const current = new Set();
  for (let i = 0; i < 16; i++) if (pad.buttons[i]?.pressed) current.add(i);
  const [x, y] = pad.axes;
  for (const [i, value] of [-y, y, -x, x].entries()) {
    if (value > (previous.has(i + 12) ? 0.35 : 0.55)) current.add(i + 12);
  }
  // Reserve virtual buttons 16..19 for the right stick, in I J K L order.
  const [, , rightX, rightY] = pad.axes;
  for (const [i, value] of [-rightY, -rightX, rightY, rightX].entries()) {
    if (value > (previous.has(i + 16) ? 0.35 : 0.55)) current.add(i + 16);
  }
  return current;
}

export function browserInput(keyboard, state, host = window) {
  const owners = new Map(), doc = host.document;
  // A release must refer to the key at press time, even if the touch
  // button's meaning changed or a modifier came up first.
  function event(source, name, down) {
    const old = owners.get(source);
    if (down && old === name) return;
    if (old) {
      owners.delete(source);
      if (![...owners.values()].includes(old)) keyboard.event(old, false);
    }
    if (down && name) {
      if (![...owners.values()].includes(name)) keyboard.event(name, true);
      owners.set(source, name);
    }
  }

  // Keep the physical sample across a screen change. A held Start that
  // launched the game must not also press Start in the new game.
  function reset() {
    for (const name of new Set(owners.values())) keyboard.event(name, false);
    owners.clear();
  }

  let index, frame, previous = new Set(), focused = doc.hasFocus();
  function disconnect() {
    for (const button of previous) event(button, null, false);
    previous.clear();
    index = undefined;
  }
  function poll() {
    frame = undefined;
    if (!focused || doc.hidden) return;
    let pad;
    try {
      pad = Array.from(host.navigator.getGamepads?.() ?? [])
        .find(p => p?.connected && p.mapping === 'standard');
    } catch { /* A browser policy can deny access. Keep the other controls. */ }
    if (!pad) return disconnect();
    if (index !== pad.index) {
      disconnect();
      index = pad.index;
      previous = sample(pad, previous); // Ignore the gesture that revealed the device.
    } else {
      const current = sample(pad, previous);
      for (const i of previous) if (!current.has(i)) event(i, null, false);
      for (const i of current) if (!previous.has(i)) {
        const view = state();
        const name = i >= 16 ? view.playing && !view.menu && view.system?.secondPad?.[i - 16] :
          i >= 12 ? directions[i - 12] : bindings(view)[i];
        if (name) event(i, name, true);
      }
      previous = current;
    }
    frame = host.requestAnimationFrame(poll);
  }
  function start() { if (frame === undefined) poll(); }
  function stop() {
    if (frame !== undefined) host.cancelAnimationFrame(frame);
    frame = undefined;
    reset();
    disconnect();
  }
  const listeners = new AbortController(), options = { signal: listeners.signal };
  host.addEventListener('gamepadconnected', start, options);
  host.addEventListener('gamepaddisconnected', e => { if (e.gamepad.index === index) disconnect(); }, options);
  host.addEventListener('blur', () => { focused = false; stop(); }, options);
  host.addEventListener('focus', () => { focused = true; start(); }, options);
  doc.addEventListener('visibilitychange', () => doc.hidden ? stop() : start(), options);
  start();
  return { event, reset, dispose() { listeners.abort(); stop(); } };
}
