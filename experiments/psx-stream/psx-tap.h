/* SPDX-License-Identifier: GPL-2.0-or-later */
#ifndef PSX_TAP_H
#define PSX_TAP_H
#include <stdint.h>
struct psx_gpu;
void psxtap_draw(const uint32_t *words, int n, const uint32_t *settings);
void psxtap_copy(const uint32_t *words, const uint32_t *settings);
void psxtap_upload(struct psx_gpu *g, int x, int y, int w, int h);
/* A 3D point that the console projected: its settings (matrix, translation, center, zoom), the point and where it landed. */
void psxtap_point(const int32_t *settings, int x, int y, int z, uint32_t at);
/* A color the console worked out from its lamps: the settings, where the surface points, its own color (or ~0 for none), and the result. */
void psxtap_light(const int32_t *settings, int x, int y, int z, uint32_t base, uint32_t color);
/* Sound: is the tap running, a voice starts a recording, how each sounding voice stands, and how many samples went by. */
int psxtap_on(void);
void psxtap_start(int voice, const unsigned char *data, int size, int loop);
void psxtap_voice(int voice, int step, int left, int right, int level, int flags);
void psxtap_sound(int samples, const unsigned short *registers, const unsigned char *memory);
/* Music from the disc, found by looking at the mix before and after it is added. volume is 0 before, then the main volume in 1/16384. */
void psxtap_disc(const int *mix, int samples, int volume);
void psxtap_frame(struct psx_gpu *g);
#endif
