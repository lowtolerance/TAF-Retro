import test from 'node:test';
import assert from 'node:assert/strict';
import { Core, PAD } from '../src/engine.js';
import { loadCore } from '../src/library.js';
import { nameFor, systemOf } from '../src/systems.js';

// Original HuC6280 diagnostic. A blue screen requires independent work RAM
// and two separate video memories. II latches red in VDC 1, so a restore
// has to recover the second chip's state even after the button comes up.
function diagnostic() {
  const code = [];
  const emit = (...bytes) => code.push(...bytes);
  const store = (addr, value) => emit(0xa9, value, 0x8d, addr & 255, addr >> 8);
  function ifZero(body) {
    emit(0xd0, 0); // BNE over the following block
    const start = code.length;
    body();
    code[start - 1] = code.length - start;
  }
  function writeVRAM(chip, value) {
    store(chip, 0); store(chip + 2, 0); store(chip + 3, 0); // MAWR = 0
    store(chip, 2); store(chip + 2, value); store(chip + 3, 0);
  }
  function readVRAM(chip) {
    store(chip, 1); store(chip + 2, 0); store(chip + 3, 0); // MARR = 0
    store(chip, 2); emit(0xad, chip + 2, 0);
  }

  emit(0x78, 0xd8, 0xd4); // SEI, CLD, CSH
  for (const [bank, mask] of [[0xff, 1], [0xf8, 2], [0xfb, 4]]) emit(0xa9, bank, 0x53, mask);
  store(0x2000, 0x11); store(0x4000, 0x22); // mirrored on a regular PC Engine
  writeVRAM(0, 0x11); writeVRAM(0x10, 7);
  const loop = code.length;
  for (const select of [1, 3, 0]) store(0x1000, select);
  emit(0xad, 0, 0x10, 0x29, 2); // II is active low
  ifZero(() => writeVRAM(0x10, 0x38));
  store(0x402, 0); store(0x403, 1); // backdrop palette entry
  emit(0xa2, 0); // X = black on failure
  readVRAM(0);
  emit(0xcd, 0, 0x20); // compare VDC 0 with bank F8
  ifZero(() => { readVRAM(0x10); emit(0xaa); }); // X = color from VDC 1
  emit(0x8e, 4, 4, 0x9c, 5, 4, 0x4c, loop & 255, 0xe0 + (loop >> 8));

  const rom = new Uint8Array(8192);
  rom.set(code);
  rom.set([0, 0xe0], 0x1ffe); // reset vector
  return rom;
}

test('SuperGrafx HuCard uses expanded RAM, both video chips, joypad and snapshot state', async () => {
  const rom = diagnostic(), system = systemOf('diagnostic.SGX', rom);
  assert.equal(system?.id, 'sgx');
  const name = nameFor({ id: 'diagnostic', system: system.id });
  const module = await loadCore(system.core);
  const game = new Core({ module, name, rom, options: system.options });
  function color(core, buttons = 0) {
    for (let i = 0; i < 8; i++) core.run(buttons);
    const { pixels, pitch, width, height } = core.frame;
    return pixels[(height >> 1) * pitch + (width >> 1)];
  }
  assert.equal(color(game), 0x001f);
  assert.equal(game.frame.height, system.lines);
  assert.ok(Math.abs(game.sound.length / 2 * game.fps / game.rate - 1) < 0.05);
  const saved = game.save();
  assert.equal(color(game, PAD.a), 0x001f);
  assert.equal(color(game, PAD.b), 0xf800);
  assert.equal(color(game), 0xf800);
  assert.ok(game.load(saved));
  assert.equal(color(game), 0x001f);
  const headed = new Uint8Array(rom.length + 512);
  headed.set(rom, 512);
  assert.equal(systemOf(name, headed), system);
  assert.equal(systemOf(name, headed.subarray(1)), null);
  assert.equal(color(new Core({ module, name, rom: headed, options: system.options })), 0x001f);
  const basic = new Core({ module, name: 'diagnostic.pce', rom, options: { sgx_forcesgx: 'disabled' } });
  assert.equal(color(basic), 0, 'the same program must detect the ordinary PC Engine');
});
