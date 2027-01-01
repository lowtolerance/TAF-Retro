// SPDX-License-Identifier: GPL-2.0-or-later
// PC Engine test: sprites of every shape, flip and priority over a scrolling map, six voices with their own waveforms, and hiss.
#include <pce.h>
#include <string.h>
#define IO(a) (*(volatile unsigned char *)(a))
#define VDC 0x0100 // The same chip again, past the first page, which the compiler would take for memory
#define W(r, v) (IO(VDC) = (r), IO(VDC + 2) = (v) & 255, IO(VDC + 3) = (v) >> 8)
static unsigned seed = 1;
static unsigned rnd(void) { seed = seed * 25173u + 13849u; return seed >> 3; }
static void put(unsigned v) { IO(VDC + 2) = v; IO(VDC + 3) = v >> 8; }
static void to(unsigned a) { W(0, a); IO(VDC) = 2; }
static unsigned char i, k, c, wave, tick; static unsigned n, x, y, a, f;
static const unsigned char size[6] = { 0x00, 0x01, 0x10, 0x11, 0x30, 0x31 };
static const unsigned note[8] = { 855, 762, 679, 641, 571, 508, 453, 428 };
static void psg(unsigned char ch, unsigned freq, unsigned char vol, unsigned char pan) { IO(0x800) = ch; IO(0x802) = freq; IO(0x803) = freq >> 8; IO(0x804) = 0x80 | vol; IO(0x805) = pan; }
static void shape(unsigned char ch, unsigned char kind) {
  IO(0x800) = ch; IO(0x804) = 0x40; IO(0x804) = 0;
  for (i = 0; i < 32; i++) IO(0x806) = kind == 0 ? (i < 16 ? 31 : 0) : kind == 1 ? i : kind == 2 ? (i < 16 ? i * 2 : 62 - i * 2) : kind == 3 ? (i < 6 ? 31 : 0) : rnd() & 31;
}
void main(void) {
  __asm__("sei");
  IO(0x400) = 4; W(10, 0x0202); W(11, 0x041F); W(12, 0x0F02); W(13, 0x00EF); W(14, 3);
  W(5, 0); W(9, 0x50); // 64 by 64 map
  for (n = 0; n < 512; n++) { IO(0x402) = n; IO(0x403) = n >> 8; a = n & 15 ? rnd() & 511 : 0; IO(0x404) = a; IO(0x405) = a >> 8; }
  to(0); for (n = 0; n < 4096; n++) put(256 + (rnd() & 63) | (n & 15) << 12);
  to(4096); for (n = 0; n < 64; n++) for (k = 0; k < 16; k++) put(n & 1 ? rnd() & rnd() : 0);
  to(8192); for (n = 0; n < 64; n++) for (k = 0; k < 64; k++) put(k < 32 || n & 2 ? rnd() | 0x8001 : 0);
  W(15, 16); W(19, 32512);
  IO(0x801) = 0xFF; IO(0x808) = 0; IO(0x809) = 0x80;
  for (c = 0; c < 6; c++) shape(c, c % 5);
  for (f = 0; ; f++) {
    to(32512);
    for (n = 0; n < 64; n++) {
      k = n % 6; y = 64 + (n * 29 + f * (1 + (n & 1))) % 260; x = 8 + (n * 47 + f * (n & 3)) % 290;
      put(y); put(x); put((128 + (n * 8 & 56)) << 1); put((unsigned)size[k] << 8 | (n & 8 ? 0x0800 : 0) | (n & 16 ? 0x8000u : 0) | (n & 4 ? 0x80 : 0) | (n & 15));
    }
    if (f == 260) W(11, 0x061B); // a narrower picture, with a border
    W(7, f); W(8, f >> 1); W(5, 0xC8);
    tick = f & 15;
    if (f < 1200) {
      for (c = 0; c < 4; c++) psg(c, note[(f / 16 * (c + 1) + c) & 7] >> (c & 1), f / 200 >= c ? 30 - (tick >> 1) - c : 0, c == 1 ? 0xF4 : c == 2 ? 0x4F : 0xFF);
      if (f % 300 == 299) shape(c = f / 300 & 3, wave++ % 5);
      IO(0x800) = 4; IO(0x807) = 0x80 | (f >> 5 & 31); IO(0x804) = 0x80 | (f & 32 ? 28 - tick : 0); IO(0x805) = 0xFF;
      IO(0x800) = 5; IO(0x807) = 0; psg(5, 1700, f & 64 ? 26 : 0, 0xFF);
    } else for (c = 0; c < 6; c++) psg(c, 400, 0, 0);
    while (!(IO(VDC) & 0x20)) ;
  }
}
