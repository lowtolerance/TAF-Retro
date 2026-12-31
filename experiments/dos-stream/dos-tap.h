/* SPDX-License-Identifier: GPL-2.0-or-later */
/* The DOS tap. Logs the picture in color numbers, FM register writes, speaker settings and each sound source by itself. */
#ifndef DOS_TAP_H
#define DOS_TAP_H
void dostap_start(void);
void dostap_picture(void);
void dostap_fm(unsigned reg, unsigned val);
void dostap_speaker(int kind, unsigned a, unsigned b);
void dostap_mix(const char *name, unsigned pos, long left, long right);
void dostap_mixed(void);
#endif
