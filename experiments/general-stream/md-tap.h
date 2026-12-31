/* SPDX-License-Identifier: AGPL-3.0-or-later */
#ifndef MD_TAP_H
#define MD_TAP_H
struct VDP; struct FM; struct PSG;
void mdtap_line(const struct VDP *vdp, unsigned line, const unsigned char *pixels, unsigned width);
void mdtap_fm(const struct FM *fm);
void mdtap_psg(const struct PSG *psg);
#endif
