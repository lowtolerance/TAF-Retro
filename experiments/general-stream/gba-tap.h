/* SPDX-License-Identifier: MPL-2.0 */
#ifndef GBA_TAP_H
#define GBA_TAP_H
#include <stdbool.h>
struct GBAVideoSoftwareRenderer; struct GBAAudio;
void gbatap_line(struct GBAVideoSoftwareRenderer *r, int y, bool blank);
void gbatap_sound(struct GBAAudio *a, int sample);
#endif
