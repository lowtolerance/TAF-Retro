// SPDX-License-Identifier: GPL-2.0-or-later
// The Atari sound chip, shared by the 2600 and the 7800: two voices, sixteen fixed waveforms, clocked twice a line.
#include "mini-tap.h"
#ifndef TAP_LOUD
#define TAP_LOUD 1
#endif
static void tap_tia(uint32_t time, int address, int value) {
  static int kind[2], pitch[2], loud[2];
  if (address < 0x15 || address > 0x1A) return;
  int v = (address - 0x15) & 1, *field = address < 0x17 ? kind : address < 0x19 ? pitch : loud;
  field[v] = value & (address >= 0x17 && address < 0x19 ? 31 : 15);
  int still = kind[v] == 0 || kind[v] == 11;
  tap_voice(time, v, still ? 0 : (pitch[v] + 1) * (kind[v] >= 12 && kind[v] < 15 ? 3 : 1) * 38, loud[v] * TAP_LOUD, loud[v] * TAP_LOUD, kind[v]);
}
