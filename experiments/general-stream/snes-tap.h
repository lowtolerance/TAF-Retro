/* SPDX-License-Identifier: GPL-2.0-or-later */
#ifndef SNES_TAP_H
#define SNES_TAP_H
struct Ppu; struct Dsp;
void snestap_pixel(int x, int color);
void snestap_line(struct Ppu *ppu, int line);
void snestap_dsp(struct Dsp *dsp);
#endif
