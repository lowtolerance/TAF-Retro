// SPDX-License-Identifier: GPL-2.0-or-later
// node check-taf-dos.mjs path/to/TAF/packages/taf-scene-draft path/to/TAF-DOS folder-with-bios
// Feeds TAF-DOS's own VGA capture to the general engine. Boots vga-probe.asm on v86, so no DOS image is needed, only nasm,
// TAF-DOS with its packages installed, and the seabios.bin and vgabios.bin that its setup downloads.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ScreenTranslator, memoryOf } from './screen.mjs';

const [kit, dos, bios] = process.argv.slice(2).map(p => resolve(p));
if (!bios) { console.error('Usage: node check-taf-dos.mjs path/to/TAF/packages/taf-scene-draft path/to/TAF-DOS folder-with-bios'); process.exit(2); }
const load = f => import(pathToFileURL(f)), { V86 } = await load(join(dos, 'node_modules/v86/build/libv86.mjs')), { captureVga } = await load(join(dos, 'src/vga-capture.mjs'));
const { Engine } = await load(join(kit, 'engine.mjs')), { Encoder, quantize } = await load(join(kit, 'encoder.mjs')), { repaint } = await load(join(kit, 'paint.mjs'));
const dir = mkdtempSync(join(tmpdir(), 'probe-')), disk = join(dir, 'probe.img');
execFileSync('nasm', ['-f', 'bin', fileURLToPath(new URL('vga-probe.asm', import.meta.url)), '-o', disk]);
const file = f => ({ buffer: Uint8Array.from(readFileSync(f)).buffer });
const vm = new V86({ wasm_path: join(dos, 'node_modules/v86/build/v86.wasm'), bios: file(join(bios, 'seabios.bin')), vga_bios: file(join(bios, 'vgabios.bin')), fda: file(disk), boot_order: 0x321, fastboot: true, memory_size: 16 << 20, vga_memory_size: 8 << 20, disable_keyboard: true, disable_mouse: true, disable_speaker: true, net_device: { type: 'none' }, acpi: false, autostart: false });
rmSync(dir, { recursive: true });
await new Promise(done => vm.add_listener('emulator-loaded', done));
const capture = captureVga(vm), screen = vm.screen_adapter, show = screen.update_buffer, results = {};
let layers = [], over = false, server, client, shape;
capture.start();
// Keep the layers of the frame being captured. v86 replaces them right after.
screen.update_buffer = l => { layers = l.map(x => ({ ...x, image_data: null })); show.call(screen, l); };
vm.v86.cpu.io.register_write(0xe9, {}, () => (over = true));
await vm.run();
const began = performance.now();
while (!over && performance.now() - began < 40000) {
  const f = capture.read();
  if (f?.mode === 'graphics' && f.indices) {
    const { vga } = vm.v86.cpu.devices, memory = memoryOf(vga, layers), now = [f.layout, f.width, f.height, memory?.pitch].join(' ');
    if (now !== shape) { shape = now; server = new ScreenTranslator({ Engine, Encoder, quantize, repaint, width: f.width, height: f.height, memory }); client = new Engine(server.setup); results[now] = { frames: 0, bytes: 0, wrong: 0 }; }
    const p = f.palette, packet = server.frame(Uint16Array.from(f.indices), Array.from({ length: 256 }, (_, i) => ((p[i * 3] >> 2) << 12) | ((p[i * 3 + 1] >> 2) << 6) | (p[i * 3 + 2] >> 2)), [], { vga: memory }), { picture } = client.frame(packet), r = results[now];
    r.frames++; r.bytes += packet.length;
    // The card has six bits a channel, so that is what has to match.
    for (let i = 0; i < picture.length; i++) if (((picture[i] ^ ((f.rgba[i * 4] << 16) | (f.rgba[i * 4 + 1] << 8) | f.rgba[i * 4 + 2])) & 0xfcfcfc) !== 0) r.wrong++;
  }
  await new Promise(done => setTimeout(done, 16));
}
for (const [name, r] of Object.entries(results)) console.log(`${name}: ${r.frames} frames, wrong pixels ${r.wrong}, average ${(r.bytes / r.frames).toFixed(1)} bytes`);
process.exit(!over || Object.keys(results).length < 3 || Object.values(results).some(r => r.wrong) ? 1 : 0);
