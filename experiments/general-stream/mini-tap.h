// SPDX-License-Identifier: GPL-2.0-or-later
// One small tap for every simple console. An emulator calls these four as it draws; mini-tap.c is the program around it.
#ifndef MINI_TAP_H
#define MINI_TAP_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
void tap_mem(int id, const void *now, int size);          // Log what changed in a piece of memory since the last call.
void tap_line(const void *regs, int size);                // One line of the picture, with whatever decided how it looks.
// Sound, already worked out as voices. time counts from the start of the frame. Values that did not change are dropped.
void tap_voice(uint32_t time, int voice, uint32_t step, int left, int right, int shape); // step: clocks for each piece of its waveform.
void tap_start(uint32_t time, int voice);                                                // The waveform begins again.
void tap_wave(uint32_t time, int shape, const uint8_t *data, int size);                 // A waveform the game drew itself.
void tap_dac(uint32_t time, int side, int value);                                       // A recording played one value at a time, 0 to 255.
void tap_total(uint32_t time);                            // How long this frame's sound is, on the same clock.
#ifdef __cplusplus
}
#endif
#endif
