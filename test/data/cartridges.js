// The smallest possible cartridge for each system: a plain screen that changes color while a button is held.
// Written for these tests. The machine code is here as hex. Button one is held in the tests.
const hex = s => Buffer.from(s, 'hex');
const fill = (size, ...parts) => { const rom = Buffer.alloc(size); for (const [at, bytes] of parts) Buffer.from(bytes).copy(rom, at); return rom; };
const word = (...v) => Buffer.from(v.flatMap(n => [n & 255, n >> 8 & 255]));

// Original V810 controller probe, 256 bytes mirrored in the cartridge region.
// The seven center pixels encode pairs of input bits, identically in both eyes.
export function vbCartridge() {
  const rom = new Uint8Array(256), bytes = new DataView(rom.buffer);
  let pc = 0;
  const word = v => { bytes.setUint16(pc, v, true); pc += 2; };
  const op = (code, src, dest, imm) => {
    word((code << 10) | (dest << 5) | src);
    if (imm !== undefined) word(imm);
  };
  const branch = (code, target) => word((code << 9) | ((target - pc) & 0x1fe));
  op(0x2f, 0, 1, 6);              // movhi 6,r0,r1  (VIP base + 0x2000)
  op(0x2f, 0, 3, 0x0200);         // movhi 0x200,r0,r3  (controller)
  op(0x2f, 0, 7, 1);              // movhi 1,r0,r7  (right framebuffer)
  for (const [reg, value] of [[0x22, 2], [0x24, 28], [0x26, 64], [0x28, 30]]) {
    op(0x28, 0, 2, value);        // movea value,r0,r2
    op(0x35, 1, 2, reg - 0x2000); // st.h r2,reg[r1]  (DPCTRL and BRTA/B/C)
  }
  op(0x28, 0, 4, 0x84);           // request a hardware read without interrupts
  const read = pc;
  op(0x34, 3, 4, 0x28);           // st.b r4,SCR[r3]
  const wait = pc;
  op(0x30, 3, 5, 0x28);           // ld.b SCR[r3],r5
  op(0x2d, 5, 5, 2);              // andi busy,r5,r5
  branch(0x4a, wait);             // bne wait
  op(0x38, 3, 5, 0x10);           // in.b SDLR[r3],r5
  op(0x38, 3, 6, 0x14);           // in.b SDHR[r3],r6
  op(0x14, 8, 6);                 // shl 8,r6
  op(0x0c, 6, 5);                 // or r6,r5
  op(0x15, 2, 5);                 // shr 2,r5 (drop status bits)
  for (const eye of [0, 7]) op(0x35, eye, 5, 192 * 64 + 112 / 4);
  branch(0x45, read);             // br read
  pc = rom.length - 16;           // reset vector, 0xfffffff0
  branch(0x45, 0);
  return rom;
}

export const CARTRIDGES = {
  vb: vbCartridge(),
  // MINX: test B at $2052. Switch the LCD between normal and all pixels on.
  min: fill(32768, [0x2100, hex('4d4eb420ddfeafdc5202e606ddfea4f1f7ddfea5f1f2')]),
  sms: fill(32768, [0, hex('f3dbdce6100603200206303e10d3bf3ec0d3bf78d3be18e9')]),
  gg: fill(32768, [0, hex('f3dbdce610060f200206f03e20d3bf3ec0d3bf78d3beafd3be18e6')]),
  snes: fill(32768, [0, hex('7818fbe230a98f8d0021a9018d0042a90f8d0021ad124210fbad12424ab0faa21fa000ad19421004a200a07c9c21218e22218c222180dd')], [0x7fc0, Buffer.from('TAF-RETRO TEST       ')], [0x7fd5, [0x20, 0, 5, 0, 1, 0x33, 0]], [0x7fdc, word(0xffff, 0)], [0x7ffc, word(0x8000)]),
  a78: Buffer.concat([fill(128, [0, [1]], [1, Buffer.from('ATARI7800')], [17, Buffer.from('TEST')], [49, [0, 0, 0x40, 0, 0, 0, 1, 1]], [100, Buffer.from('ACTUAL CART DATA STARTS HERE')]), fill(16384, [0, hex('78d8a9078501a9c1852ca9008530a940853ca2462c80023002a28686204c12c0')], [0x100, Buffer.from('0fc140'.repeat(20), 'hex')], [0x3ff8, [0xff, 0xc7]], [0x3ffa, word(0xc000, 0xc000, 0xc000)])]),
  a26: fill(4096, [0, hex('78d8a2ff9aa902850185028500850285028502a9008500a2248502cad0fb8501a046240c3002a0868409a2de8502cad0fbf0d2')], [0xffa, word(0xf000, 0xf000, 0xf000)]),
  pce: fill(8192, [0, hex('78d4d8a9ff5301a9f85302a2ff9aa200bd65e08500bd66e08502bd67e08503e8e8e8e01bd0ea9c0004a9018d0010a9038d0010a9018d00109c0010eaeaeaad0010a2382902d002a2079c02049c03048e04049c05049c0204a9018d03048e04049c050480c40500000a02020b1f040c020d0def000e0400070000080000090000')], [0x1ff6, word(0xe000, 0xe000, 0xe000, 0xe000, 0xe000)]),
  ws: fill(65536, [0, hex('fab000e600b0f0e61cb040e6b59090e4b5b400a8087402b40188e0e601ebea')], [0xfff0, [0xea, 0, 0, 0, 0xf0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0]]),
  // ld (8118),80 / ldw (83e0),000f / loop: bit 4,(6f82) / jr z / ldw blue / jr loop / ldw red / jr loop
  ngp: fill(65536, [0, Buffer.from('COPYRIGHT BY SNK CORPORATION')], [0x1c, [0x40, 0, 0x20, 0, 0, 0, 0, 0x10]], [0x24, Buffer.from('TAFTEST')],
    [0x40, hex('f21881000080f2e08300020f00f2826f00cc6609f2e0830002000f68f0f2e08300020f0068e7')]),
  // v0 = 6 / clear / wait here until key v0 is down / draw 8x8 at 0,0 / wait until it is up / back to clear
  chip8: hex('600600e0e09e12026100a214d118e0a1120e12020000ffffffffffffffff'.replace('12020000', '1202')),
};
