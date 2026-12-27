import assert from 'node:assert/strict';
import test from 'node:test';
import { Core, PAD } from '../src/engine.js';
import { SYSTEMS } from '../src/systems.js';
import { loadCore } from '../src/library.js';

// A self-contained SM83 program. Its GBX footer identifies a 32 KiB ROM
// without embedding any platform logo or relying on a BIOS.
function cartridge() {
  const rom = Buffer.alloc(0x8000 + 64);
  rom.set([0xc3, 0x50, 0x01], 0x100); // JP $0150
  rom.write('TAF PALETTE', 0x134);
  rom[0x146] = 3; // SGB support
  rom[0x14b] = 0x33;
  rom[0x14d] = rom.subarray(0x134, 0x14d).reduce((sum, n) => sum - n - 1, 0);
  rom.write('ROM', 0x8000);
  rom.writeUInt32BE(0x8000, 0x8008);
  rom.writeUInt32BE(64, rom.length - 16);
  rom.writeUInt32BE(1, rom.length - 12);
  rom.write('GBX!', rom.length - 4);

  const code = [0xf3, 0xaf, 0xe0, 0x40]; // DI, XOR A, disable LCD
  const write = (address, value) => code.push(0x3e, value, 0xea, address & 255, address >> 8);
  const joyp = value => code.push(0x3e, value, 0xe0, 0); // LD A,value / LDH (JOYP),A
  function packet(command, ...data) {
    const bytes = [command << 3 | 1, ...data];
    joyp(0); joyp(0x30);
    for (let i = 0; i < 16; i++) for (let bit = 0; bit < 8; bit++) {
      joyp((bytes[i] ?? 0) >> bit & 1 ? 0x10 : 0x20);
      joyp(0x30);
    }
    joyp(0x20); joyp(0x30);
  }
  function transfer(command) {
    code.push(0x3e, 0xe4, 0xe0, 0x47, 0x3e, 0x91, 0xe0, 0x40); // identity palette, LCD on
    packet(command);
    // Wait for the transfer by counting down BC, then turn off the LCD for VRAM writes.
    code.push(0x01, 0x00, 0x60, 0x0b, 0x78, 0xb1, 0x20, 0xfb, 0xaf, 0xe0, 0x40);
  }
  code.push(0x21, 0, 0x80, 0xaf, 0x22, 0xcb, 0x6c, 0x28, 0xfb); // clear VRAM
  for (let y = 0; y < 8; y++) write(0x8010 + 2 * y, 0xff);
  write(0x9802, 1);
  transfer(0x13); // CHR_TRN, upload a solid 8×8 tile
  write(0x9802, 0);
  write(0x8020, 1); write(0x8021, 0x10); // tile 1 with border palette 4
  write(0x8032, 0xe0); write(0x8033, 3); // green
  write(0x9800, 2); write(0x98c8, 3);
  transfer(0x14); // PCT_TRN, set the map and border colors
  write(0x9800, 0); write(0x98c8, 0);
  packet(0, 31, 0, 0, 124); // PAL01, red and blue
  code.push(0x3e, 0x91, 0xe0, 0x40); // enable display
  joyp(0x10); // select buttons
  // Repeatedly read A, invert and mask bit 0, then write the resulting background color index.
  code.push(0xf0, 0, 0x2f, 0xe6, 1, 0xe0, 0x47, 0x18, 0xf7);
  rom.set(code, 0x150);
  return rom;
}

test('Super Game Boy receives border tiles, a palette and button presses, including across a save', async () => {
  const module = await loadCore('mgba');
  const start = () => new Core({ module, rom: cartridge(), name: 'colors.sgb',
    options: SYSTEMS.sgb.options });
  const core = start();
  for (let i = 0; i < 32; i++) core.run();
  assert.ok(core.fps > 61 && core.fps < 61.3);
  const red = 0xf800, green = 0x07c0, blue = 0x001f;
  function check({ frame: f }, center) {
    assert.deepEqual([f.width, f.height], [256, 224]);
    const at = (x, y) => f.pixels[f.pitch * y + x];
    assert.equal(at(0, 0), green);
    assert.equal(at(7, 7), green);
    assert.equal(at(8, 7), red);
    assert.equal(at(47, 40), red);
    assert.equal(at(48, 40), center);
    assert.equal(at(207, 183), center);
    assert.equal(at(208, 183), red);
  }
  check(core, red);
  const saved = core.save();
  core.run(PAD.a); core.run(PAD.a);
  check(core, blue);
  const resumed = start();
  resumed.run();
  assert.ok(resumed.load(saved));
  resumed.run(PAD.a); resumed.run(PAD.a);
  check(resumed, blue);
  resumed.run(); resumed.run();
  check(resumed, red);
  let samples = 0;
  for (let i = 0; i < 120; i++) { resumed.run(); samples += resumed.sound.length / 2; }
  assert.ok(Math.abs(samples * resumed.fps / (120 * resumed.rate) - 1) < 0.005);
});
