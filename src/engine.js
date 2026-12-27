// One running game. A core is a libretro emulator compiled to WebAssembly together with cores/host.c.
// Everything here works on bytes and numbers, in Node or in a page.

/** Buttons, as the bits a core reads. */
export const PAD = { b: 1, y: 2, select: 4, start: 8, up: 16, down: 32, left: 64, right: 128, a: 256, x: 512, l: 1024, r: 2048, l2: 4096, r2: 8192, l3: 16384, r3: 32768 };
const SAVE_RAM = 0;

/** Keeps saves for as long as the process lives. */
export function memoryStorage() {
  const files = new Map();
  return { read: name => files.get(name) ?? null, write: (name, bytes) => { files.set(name, Uint8Array.from(bytes)); }, remove: name => { files.delete(name); } };
}

export class Core {
  #x; #heap; #state = 0; #stateSize = 0; #ram = 0; #ramSize = 0;
  frames = 0;

  /** module: a compiled core. rom: the game's bytes. options: the core's own settings, by name. */
  constructor({ module, rom, name = 'game', options = {} }) {
    const wasi = {
      clock_time_get: (id, precision, at) => { new DataView(this.#x.memory.buffer).setBigUint64(at, BigInt(Math.round(id === 0 ? Date.now() : performance.now())) * 1000000n, true); return 0; },
      fd_write: (fd, list, n, done) => { const v = new DataView(this.#x.memory.buffer); let all = 0; for (let i = 0; i < n; i++) all += v.getUint32(list + i * 8 + 4, true); v.setUint32(done, all, true); return 0; }, // cores chat on stdout
      proc_exit: code => { throw new Error(`The emulator stopped (${code})`); },
    };
    const none = { get: (known, name) => known[name] ?? (/^(environ|args)_/.test(name) ? (count, size) => { const v = new DataView(this.#x.memory.buffer); if (name.endsWith('sizes_get')) { v.setUint32(count, 0, true); v.setUint32(size, 0, true); } return 0; } : () => 8) }; // no files here
    const wanted = {};
    for (const { module: from, name } of WebAssembly.Module.imports(module)) (wanted[from] ??= {})[name] = none.get(wasi, name);
    this.#x = new WebAssembly.Instance(module, wanted).exports;
    this.#x._initialize?.();
    for (const [key, value] of Object.entries(options)) this.option(key, value);
    const at = this.#put(rom), title = this.#text(name);
    if (!this.#x.load(title, at, rom.length)) throw new Error('This game does not work with this emulator');
    this.fps = this.#x.fps(); this.rate = this.#x.rate();
    // mGBA reports the DMG sample clock even at Super Game Boy speed.
    // An SGB frame spans 70,224 clocks, one stereo sample per 64 clocks.
    if (options.mgba_gb_model === 'Super Game Boy') this.rate = this.fps * 70224 / 64;
  }

  get #bytes() { const { buffer } = this.#x.memory; return this.#heap?.buffer === buffer ? this.#heap : this.#heap = new Uint8Array(buffer); }
  #put(bytes) { const at = this.#x.alloc(bytes.length || 1); this.#bytes.set(bytes, at); return at; }
  #text(text) { return this.#put(new TextEncoder().encode(`${text}\0`)); }

  option(key, value) { const k = this.#text(key), v = this.#text(value); this.#x.option(k, v); this.#x.release(k); this.#x.release(v); }

  /** Run one frame with these buttons held. Returns true when there is a new picture. */
  run(one = 0, two = 0) {
    const fresh = this.#x.run(one, two);
    this.frames++;
    return !!fresh;
  }

  /** { pixels, width, height, pitch }, or null before the first picture. Use it before the core does anything else. */
  get frame() {
    const width = this.#x.width(), height = this.#x.height(), pitch = this.#x.pitch() >> 1;
    return width ? { pixels: new Uint16Array(this.#x.memory.buffer, this.#x.picture(), pitch * (height - 1) + width), width, height, pitch } : null;
  }

  /** The sound of the last frame: left and right by turns, 16 bits. */
  get sound() { return new Int16Array(this.#x.memory.buffer, this.#x.sound(), this.#x.sounds() * 2); }
  reset() { this.#x.reset(); }

  /** Everything about this moment, to come back to later. */
  save() {
    const n = this.#x.state_size();
    if (n > this.#stateSize) { if (this.#state) this.#x.release(this.#state); this.#state = this.#x.alloc(n); this.#stateSize = n; }
    if (!this.#x.state_save(this.#state, n)) throw new Error('The emulator could not save');
    return this.#bytes.slice(this.#state, this.#state + n);
  }
  load(bytes) { const at = this.#put(bytes), ok = this.#x.state_load(at, bytes.length); this.#x.release(at); return !!ok; }

  /** The cartridge's own battery-backed memory, or null if it has none. */
  get battery() { const n = this.#x.ram_size(SAVE_RAM), at = n && this.#x.ram(SAVE_RAM); return at ? this.#bytes.slice(at, at + n) : null; }
  set battery(bytes) { const n = this.#x.ram_size(SAVE_RAM), at = n && this.#x.ram(SAVE_RAM); if (at && bytes) this.#bytes.set(bytes.subarray(0, n), at); }
}

/** A frame as three bytes a pixel. */
export function toRGB({ pixels, width, height, pitch }) {
  const out = new Uint8Array(width * height * 3);
  for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, o += 3) {
    const c = pixels[y * pitch + x], r = c >> 11, g = c >> 5 & 63, b = c & 31;
    out[o] = r << 3 | r >> 2; out[o + 1] = g << 2 | g >> 4; out[o + 2] = b << 3 | b >> 2;
  }
  return out;
}
