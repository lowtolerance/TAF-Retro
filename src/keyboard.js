// Key presses and releases, from TAF-DOOM. Games need to know when a button comes up, and plain
// terminals never say. A browser page does, and so do terminals with the kitty keyboard protocol.
// Both feed a Keyboard, which a host grants as services.keyboard.
import { createKeyDecoder } from '@lowtolerance/taf/term/decoder';

export class Keyboard {
  #events = [];
  real = false; // true once a release-aware source has spoken
  mouse = { dx: 0, buttons: 0, used: false };
  event(name, down, repeat = false) { this.real = true; if (!repeat && this.#events.length < 256) this.#events.push({ name, down }); }
  move(dx) { this.mouse.dx += dx; this.mouse.used = true; }
  buttons(bits) { this.mouse.buttons = bits; this.mouse.used = true; }
  take() { return this.#events.splice(0); }
}

const CODES = { 27: 'escape', 13: 'enter', 9: 'tab', 127: 'backspace', 57441: 'shift', 57447: 'shift', 57442: 'ctrl', 57448: 'ctrl', 57443: 'alt', 57449: 'alt', 57414: 'enter',
  57417: 'left', 57418: 'right', 57419: 'up', 57420: 'down' };
const FINAL = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', P: 'f1', Q: 'f2', S: 'f4' };
const TILDE = { 2: 'insert', 3: 'delete', 5: 'pageup', 6: 'pagedown', 13: 'f3', 15: 'f5', 17: 'f6', 18: 'f7', 19: 'f8', 20: 'f9', 21: 'f10', 23: 'f11', 24: 'f12' };

/** Ask for key releases, on every key. Terminals without the protocol ignore this. */
export const KEYS_ON = '\x1b[>11u', KEYS_OFF = '\x1b[<u';

/** A session's createDecoder that sends kitty key events to a Keyboard and leaves the rest to TAF. */
export function kittyDecoder(keyboard, { interrupt, confirmed = false } = {}) {
  return (emit, options) => {
    const base = createKeyDecoder(emit, options);
    const clock = options?.clock ?? globalThis;
    let held = '', timeout;
    const down = new Set();
    function release() {
      for (const name of down) keyboard.event(name,false);
      down.clear();
    }
    function clear() {
      if (timeout !== undefined) clock.clearTimeout(timeout);
      timeout = undefined;
      held = '';
    }
    function key(params, final) {
      const [code, mods = '1'] = params.split(';'), [mod, kind = '1'] = mods.split(':'), n = parseInt(code, 10);
      const name = final === 'u' ? CODES[n] ?? (n >= 32 && n < 127 ? String.fromCharCode(n) : null) : final === '~' ? TILDE[n] : FINAL[final];
      if (!name) return;
      if (name === 'c' && mod - 1 & 4 && kind !== '3') return interrupt?.();
      if (name === 'x' && mod - 1 & 4) { if (kind !== '3') emit({ name: 'x', ctrl: true }); return; }
      if (name === 'b' && mod - 1 & 4) { if (kind !== '3') emit({ name: 'b', ctrl: true }); return; }
      if (kind === '3') down.delete(name);
      else if (kind === '1') down.add(name);
      keyboard.event(name, kind !== '3', kind === '2');
    }
    return {
      write(data) {
        const text = held + (typeof data === 'string' ? data : Buffer.from(data).toString('latin1'));
        clear();
        if (!confirmed && !keyboard.real && !/\x1b\[[\d;:]*(u|:\d+[A-Z~])/.test(text)) return base.write(data);
        // A first key may be fragmented before keyboard.real is known.
        // A lone Escape is still a usable key and never waits indefinitely.
        const rest = text.replace(/\x1b\[([\d;:]{0,32})([A-Z~u])/g, (all, params, final) => {
          if (final === 'O') release();
          else if (final !== 'I') key(params, final);
          return '';
        });
        const cut = rest.match(/\x1b(\[[\d;:]{0,32})?$/);
        if (cut) {
          held = cut[0];
          timeout = clock.setTimeout(() => {
            const escape = held === '\x1b';
            clear();
            if (escape) emit({ name: 'escape' });
          }, options?.escapeMs ?? 50);
        }
        const left = cut ? rest.slice(0, cut.index) : rest;
        if (left) base.write(typeof data === 'string' ? left : Buffer.from(left, 'latin1'));
      },
      reset() { clear(); release(); base.reset(); },
    };
  };
}
