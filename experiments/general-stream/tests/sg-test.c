// SPDX-License-Identifier: GPL-2.0-or-later
// SG-1000 test: the bitmap-like tile mode, 32 big sprites, and three voices with hiss.
#include "SGlib.h"
__sfr __at 0x7F PSG;
static unsigned seed = 1;
static unsigned char rnd(void) { seed = seed * 25173u + 13849u; return seed >> 8; }
static unsigned char line[32];
void main(void) {
  unsigned n, f = 0; unsigned char i, k;
  SG_displayOff();
  SG_setSpriteMode(SG_SPRITEMODE_LARGE);
  for (n = 0; n < 192; n++) { for (i = 0; i < 32; i++) line[i] = n & 8 ? rnd() & rnd() : 0x0F << (i & 4); SG_VRAMmemcpy(n * 32, line, 32); for (i = 0; i < 32; i++) line[i] = i & 7 ? line[i] : rnd(); SG_VRAMmemcpy(0x2000 + n * 32, line, 32); }
  for (n = 0; n < 24; n++) { for (i = 0; i < 32; i++) line[i] = rnd(); SG_VRAMmemcpy(0x1800 + n * 32, line, 32); }
  for (n = 0; n < 64; n++) { for (i = 0; i < 32; i++) line[i] = rnd() | rnd(); SG_VRAMmemcpy(0x3800 + n * 32, line, 32); }
  SG_setBackdropColor(4);
  SG_displayOn();
  for (;; f++) {
    SG_initSprites();
    for (i = 0; i < 32; i++) { k = i & 3; SG_addSprite(i * 41 + (f & 255) * k, (i * 23 + (f & 255)) % 190, i * 4, i & 15); }
    SG_finalizeSprites();
    k = f & 15;
    n = 254 - (f >> 4 & 7) * 16; PSG = 0x80 | n & 15; PSG = n >> 4; PSG = 0x90 | k;
    n += 90; PSG = 0xA0 | n & 15; PSG = n >> 4; PSG = 0xB0 | (k >> 1) + 4;
    if (!(f & 63)) PSG = 0xE4 | f >> 6 & 3;
    PSG = 0xF0 | (k < 8 ? k * 2 : 15);
    SG_waitForVBlank();
    SG_copySpritestoSAT();
    if (f == 400) SG_setBackdropColor(8);
  }
}
