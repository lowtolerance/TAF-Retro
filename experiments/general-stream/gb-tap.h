/* SPDX-License-Identifier: GPL-2.0-or-later */
#ifndef GB_TAP_H
#define GB_TAP_H
void gbtap_line(int ly, int lcdc, int scx, int scy, int wx, int window, bool color, unsigned char const *vram, unsigned char const *oam, unsigned short const *bg, unsigned short const *obj);
void gbtap_window(int ly, int wx, int row);
void gbtap_voice(int voice, unsigned long at, unsigned step, unsigned volume, unsigned long loudness, int shape, int pos, unsigned char const *wave);
void gbtap_time(unsigned long cycles);
#endif
