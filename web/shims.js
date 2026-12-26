// The few Node pieces TAF's modules name, for a page.
export class StringDecoder { #d; constructor() { this.#d = new TextDecoder(); } write(b) { return this.#d.decode(b, { stream: true }); } end() { return this.#d.decode(); } }
export class EventEmitter {
  #on = new Map();
  on(name, fn) { if (!this.#on.has(name)) this.#on.set(name, []); this.#on.get(name).push(fn); return this; }
  off(name, fn) { this.#on.set(name, (this.#on.get(name) ?? []).filter(f => f !== fn)); return this; }
  emit(name, ...args) { for (const fn of [...this.#on.get(name) ?? []]) fn(...args); }
}
const no = () => { throw new Error('Not available in a page'); };
export const readFileSync = no, watch = no, watchFile = no, unwatchFile = no, statSync = no, readFile = no, stat = no, open = no, createHash = no, randomUUID = () => crypto.randomUUID();
export const dirname = p => p, basename = p => p, resolve = p => p, join = (...p) => p.join('/');
