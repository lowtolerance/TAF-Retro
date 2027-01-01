/* SPDX-License-Identifier: GPL-2.0-or-later */
#ifndef SAT_TAP_H
#define SAT_TAP_H
/* Included by vidsoft.c after its own declarations. Everything the picture chips are about to use goes to a log. */
int sattap_on(void);
void sattap_quad(int kind, const int *xy, Vdp1 *regs, vdp1cmd_struct *cmd, u8 *ram);
void sattap_erase(int x, int y, int x2, int y2, int value);
void sattap_mode(int width, int size, int interlace);
void sattap_swap(void);
/* One scrolling or turning plane: begin, one call a line, one a visible pixel, its map squares, end. Plane 6 is the second half of plane 4,
   for lines where its scale table says so. */
extern unsigned char sattap_seen[7][512 * 512];
void sattap_plane(int id, vdp2draw_struct *info, int turned);
void sattap_line(int id, int y, int on, int left, int step, int row, vdp2draw_struct *info);
void sattap_turn(int id, const vdp2rotationparameterfp_struct *p, int xmul, int ymul, int c, int f);
/* One entry of a scale table that a turning plane reads, by its place after the plane's first entry. */
void sattap_scale(const vdp2rotationparameterfp_struct *p, int place);
void sattap_show(int id, int x, int y, int blend);
void sattap_see(int id, int u, int v);
void sattap_cell(int id, int u, int v, const u32 *pixels);
void sattap_planeend(int id, int right, int bottom);
/* A plane too unusual to describe is logged as finished squares. */
void sattap_flat(int id);
void sattap_clip(int which, int x, int y);
void sattap_sprites(const u8 *level, const u8 *ratio, Vdp2 *regs, vdp2draw_struct *info, int width, int turned);
void sattap_spriteline(int y, vdp2draw_struct *info);
void sattap_frame(const void *picture, int w, int h, const u8 *front, const u8 *back);
#endif
