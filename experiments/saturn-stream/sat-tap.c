/* SPDX-License-Identifier: GPL-2.0-or-later */
/* The Saturn tap: what both picture chips and the sound chip are about to use, and the picture that results. Also the program that runs a disc:
   sattap disc.cue buttons.txt frames log. Each line of buttons.txt is a frame and a libretro button mask. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <libretro.h>
#include "core.h"
#include "vdp1.h"
#include "vdp2.h"
#include "vidshared.h"
#include "sat-tap.h"
void VIDSoftSetNumLayerThreads(int n); void VIDSoftSetVdp1ThreadEnable(int on);
const void *TitanTap(int layer); int TitanTapMode(void);
struct PixelData { u32 pixel; u8 priority, linescreen, shadow_type, shadow_enabled; };
extern int vdp2_interlace;
static FILE *out;
int sattap_on(void) { return out != NULL; }
static void w8(int v) { fputc(v & 255, out); }
static void w16(int v) { w8(v); w8(v >> 8); }
/* The chips keep red in the low byte. The log has it on top, as screens do. */
static u32 turnround(u32 c) { return (c & 255) << 16 | (c & 0xFF00) | (c >> 16 & 255); }
static void w32(u32 v) { w16(v); w16(v >> 16); }

/* ---- Drawing into the frame buffer */
/* Artwork as 16-bit dots before its color bank is added. 0 is a hole. Two stop marks end a row. Each new picture is written once. */
static int art(vdp1cmd_struct *c, u8 *ram, int mode, int w, int h, int ends, int solid) {
  static struct { u64 key; int id; } seen[65536]; static int next; static u16 px[504 * 256]; u64 key = 1469598103934665603ULL ^ ((u64)w << 40) ^ ((u64)h << 50);
  u32 at = c->CMDSRCA << 3, lut = (u32)c->CMDCOLR << 3; int n = w * h;
  for (int y = 0, i = 0; y < h; y++) for (int x = 0; x < w; x++, i++) {
    int d;
    if (mode < 2) { d = T1ReadByte(ram, (at + y * (w >> 1) + (x >> 1)) & 0x7FFFF); d = x & 1 ? d & 15 : d >> 4; if (mode) d = ends && d == 15 ? 0x7fff : d || solid ? T1ReadWord(ram, (d * 2 + lut) & 0x7FFFF) : 0; }
    else if (mode < 5) { d = T1ReadByte(ram, (at + y * w + x) & 0x7FFFF) & (mode == 2 ? 63 : mode == 3 ? 127 : 255); if (mode == 2 && ends && d == 63) d = 0; }
    else { d = T1ReadWord(ram, (at + (y * w + x) * 2) & 0x7FFFF); if (!(ends && d == 0x7fff) && !(d & 0x8000) && !solid) d = 0; }
    px[i] = d; key = (key ^ d) * 1099511628211ULL;
  }
  if (!key) key = 1;
  unsigned s = key & 65535; while (seen[s].key && seen[s].key != key) s = (s + 1) & 65535;
  if (!seen[s].key) { seen[s].key = key; seen[s].id = next++; fputc('T', out); w16(w); w16(h); for (int i = 0; i < n; i++) w16(px[i]); }
  return seen[s].id;
}
void sattap_quad(int kind, const int *xy, Vdp1 *regs, vdp1cmd_struct *c, u8 *ram) {
  if (!out) return;
  int m = c->CMDPMOD, mode = m >> 3 & 7, textured = (c->CMDCTRL & 7) < 4, w = (c->CMDSIZE >> 8 & 63) * 8, h = c->CMDSIZE & 255, ends = !(m & 128), solid = m >> 6 & 1;
  static const int mask[8] = { 15, 65535, 63, 127, 255, 65535, 65535, 65535 }, bank[8] = { 0xfff0, 0, 0xffc0, 0xff80, 0xff00, 0, 0, 0 };
  /* Nothing of a plain shape shows when its color looks like a hole. */
  if (!textured && !solid && !(c->CMDCOLR & mask[mode]) && !(m & 0x8000)) return;
  if (textured && (!w || !h)) return;
  int id = textured ? art(c, ram, mode, w, h, ends, solid) : -1, stop = !textured || !ends ? 0 : mode == 0 ? 15 : mode == 4 ? 255 : mode == 1 || mode == 5 || mode == 6 ? 0x7fff : 0;
  fputc('Q', out); w8(kind); for (int i = 0; i < 8; i++) w16(xy[i]);
  w32(id); w16(textured ? c->CMDCOLR & bank[mode] : c->CMDCOLR); w16(m); w8(textured ? c->CMDCTRL >> 4 & 3 : 0); w16(stop); w8(mode != 5 && mode != 1);
  w16(regs->systemclipX2); w16(regs->systemclipY2); w16(regs->userclipX1); w16(regs->userclipY1); w16(regs->userclipX2); w16(regs->userclipY2);
  if (m & 4) for (int i = 0; i < 4; i++) w16(T1ReadWord(ram, ((c->CMDGRDA << 3) + i * 2) & 0x7FFFF));
}
void sattap_erase(int x, int y, int x2, int y2, int v) { if (!out) return; fputc('E', out); w16(x); w16(y); w16(x2); w16(y2); w16(v); }
void sattap_mode(int width, int size, int interlace) { static int was[3]; if (!out || (was[0] == width && was[1] == size && was[2] == interlace)) return; was[0] = width; was[1] = size; was[2] = interlace; fputc('M', out); w16(width); w8(size); w8(interlace); }
void sattap_swap(void) { if (out) fputc('X', out); }

/* ---- 3D points. The console has no 3D chip: a program divides the zoom by a point's depth, then multiplies the result by its two other
   coordinates. Seen from the divider, that gives every point as the camera sees it, whoever turned it: either processor or the DSP. */
/* A program often starts the next division before it has used the last one, so a few are kept. */
static struct { s64 up; s32 z, q, x; int step; } D3[2][4]; static int D3at[2];
void sattap_divide(int cpu, long long up, int down, int q) { if (!out || down <= 0 || q <= 256) return; int i = D3at[cpu] = (D3at[cpu] + 1) & 3; D3[cpu][i].up = up; D3[cpu][i].z = down; D3[cpu][i].q = q; D3[cpu][i].step = 1; }
void sattap_multiply(int cpu, int a, int b) {
  if (!out) return;
  for (int k = 3; k >= 0; k--) {
    int i = (D3at[cpu] - k) & 3, other; if (!D3[cpu][i].step) continue; if (b == D3[cpu][i].q) other = a; else if (a == D3[cpu][i].q) other = b; else continue;
    if (D3[cpu][i].step++ == 1) { D3[cpu][i].x = other; return; }
    D3[cpu][i].step = 0; fputc('V', out); w8(cpu); w32(D3[cpu][i].x); w32(other); w32(D3[cpu][i].z); w32(D3[cpu][i].q); w32((u32)(D3[cpu][i].up >> 32)); return;
  }
}

/* ---- Planes. Each record is written only when it differs from the same plane's last one. */
unsigned char sattap_seen[7][512 * 512];
static struct { s32 v[32 + 512 * 8]; int n; unsigned char show[512 * 704]; } P[7], W[7];
static int tall, wide;
static unsigned char calc[512 * 704], calcwas[512 * 704];
static void put(int which, char tag) {
  if (P[which].n != W[which].n || memcmp(P[which].v, W[which].v, P[which].n * 4)) { fputc(tag, out); w8(which); w16(P[which].n); for (int i = 0; i < P[which].n; i++) w32(P[which].v[i]); W[which].n = P[which].n; memcpy(W[which].v, P[which].v, P[which].n * 4); }
}
/* Which pixels of each line a window lets through, as runs. */
static void spans(int id, const unsigned char *now, unsigned char *was) {
  if (!memcmp(now, was, 704 * 512)) return; memcpy(was, now, 704 * 512); fputc('W', out); w8(id); w16(tall);
  for (int y = 0; y < tall; y++) { int n = 0, x = 0, r[64]; while (x < wide && n < 64) { while (x < wide && !now[y * 704 + x]) x++; if (x >= wide) break; r[n++] = x; while (x < wide && now[y * 704 + x]) x++; r[n++] = x; } w8(n); for (int i = 0; i < n; i++) w16(r[i]); }
}
static int used[7];
static void common(int cur, vdp2draw_struct *i, int kind) {
  s32 *v = P[cur].v; memset(v, 0, 32 * 4); P[cur].n = 32 + 512 * 8; memset(v + 32, 0, 512 * 32); memset(P[cur].show, 0, sizeof P[cur].show);
  v[0] = kind; v[1] = i->specialprimode ? i->priority & 14 : i->priority; v[2] = i->alpha & 255; v[3] = i->linescreen; v[4] = i->titan_shadow_enabled; v[5] = i->mosaicxmask; used[cur] = 1;
}
void sattap_plane(int id, vdp2draw_struct *i, int turned) { if (!out) return; common(id, i, turned); memset(sattap_seen[id], 0, 512 * 512); }
void sattap_turn(int id, const vdp2rotationparameterfp_struct *p, int xmul, int ymul, int c, int f) {
  if (!out) return; s32 *v = P[id].v; v[6] = p->coefenab ? p->screenover : 0; v[7] = xmul; v[8] = ymul; v[9] = p->deltaXst; v[10] = p->deltaYst; v[11] = p->A; v[12] = p->B; v[13] = c; v[14] = p->D; v[15] = p->E; v[16] = f; v[17] = p->dX; v[18] = p->dY;
  v[21] = p->kx; v[22] = p->ky; v[23] = p->Xp; v[24] = p->Yp; if (p->coefenab) { static const int part[4] = { 3, 1, 2, 4 }; v[25] = part[p->coefmode & 3]; v[26] = p->coeftbladdr / p->coefdatasize; v[27] = p->deltaKAx; v[28] = p->deltaKAst; if (v[25] & 1) v[21] = 0; if (v[25] & 2) v[22] = 0; if (v[25] & 4) v[23] = 0; }
}
static s32 *line(int id, int y) { return P[id].v + 32 + y * 8; }
static s32 shade(vdp2draw_struct *i) { extern u32 FASTCALL SatTapOffset(vdp2draw_struct *); return SatTapOffset(i); }
void sattap_line(int id, int y, int on, int left, int step, int row, vdp2draw_struct *i) { if (!out) return; s32 *v = line(id, y); v[0] = on; v[1] = left; v[2] = step; v[3] = row; v[7] = shade(i); }
/* Entries of the scale tables, written when a plane reads them and they have changed. The top bit means nothing is drawn there. */
void sattap_scale(const vdp2rotationparameterfp_struct *p, int place) {
  static s64 was[1 << 18]; if (!out) return; int i = (p->coeftbladdr / p->coefdatasize + place) & 0x3FFFF; s32 k = p->coefmode == 3 ? p->Xp : p->coefmode == 2 ? p->ky : p->kx; s64 v = ((s64)k * 2 + p->msb) * 2 + 1;
  if (was[i] == v) return; was[i] = v; fputc('K', out); w32(i); w32(k); w8(p->msb);
}
void sattap_show(int id, int x, int y, int b) { P[id].show[y * 704 + x] = 1; if (b >= 0) calc[y * 704 + x] = b; }
void sattap_see(int id, int u, int v) { sattap_seen[id][(v >> 3 & 511) * 512 + (u >> 3 & 511)] = 1; }
void sattap_clip(int which, int x, int y) { if (which) calc[y * 704 + x] = 1; else P[5].show[y * 704 + x] = 1; }
/* Map squares are remembered per plane, so each is written when it is first seen and when it changes. */
static u64 *squares[7];
static void square(int id, int u, int v, const u32 *px) {
  u64 h = 1469598103934665603ULL; for (int i = 0; i < 64; i++) h = (h ^ px[i]) * 1099511628211ULL; if (!h) h = 1;
  if (!squares[id]) squares[id] = calloc(512 * 512, 8); if (squares[id][v * 512 + u] == h) return; squares[id][v * 512 + u] = h;
  fputc('C', out); w8(id); w16(u); w16(v); int big = 0; for (int i = 0; i < 64; i++) big |= px[i] >> 16; w8(big != 0); for (int i = 0; i < 64; i++) if (big) w32(px[i]); else w16(px[i]);
}
void sattap_cell(int id, int u, int v, const u32 *px) { square(id, u, v, px); }
void sattap_planeend(int id, int mx, int my) { if (!out) return; P[id].v[19] = mx; P[id].v[20] = my; put(id, 'L'); }
/* Planes too unusual to describe: what they put on the screen, as squares of finished color. */
static void flat(int which) {
  const struct PixelData *d = TitanTap(which); int low = 99, high = 0, a = -1, other = 0; for (int i = 0; i < wide * tall; i++) if (d[i].priority) { if (d[i].priority < low) low = d[i].priority; if (d[i].priority > high) high = d[i].priority; int q = d[i].pixel >> 24; if (q != 63) { if (a >= 0 && a != q) other = 1; a = q; } }
  s32 *v = P[which].v; memset(v, 0, 128); v[0] = 2; v[1] = low == 99 ? 0 : low; v[2] = a < 0 ? 63 : a; v[19] = other || high > low + 1; P[which].n = 32; for (int i = 0; i < wide * tall; i++) if (d[i].priority) { v[3] = d[i].linescreen; v[4] = d[i].shadow_enabled; break; }
  for (int y = 0; y < tall; y += 8) for (int x = 0; x < wide; x += 8) { u32 px[64]; for (int j = 0; j < 64; j++) { int X = x + (j & 7), Y = y + (j >> 3); const struct PixelData *q = X < wide && Y < tall ? d + Y * wide + X : NULL; px[j] = q && q->priority ? turnround(q->pixel) | 0x1000000 | (q->priority > low ? 0x2000000 : 0) | (v[2] != 63 && q->pixel >> 24 == 63 ? 0x4000000 : 0) : 0x1000; } square(which, x >> 3, y >> 3, px); }
  used[which] = 1; put(which, 'L');
}
static int flats[6]; void sattap_flat(int which) { if (out) flats[which] = 1; }

/* Programs can change colors while a picture is being put together, so they are read when the layers are drawn. */
static void palette(void) {
  static u32 colors[2048];
  for (int i = 0; i < 2048; i++) { u32 c; if (Vdp2Internal.ColorMode == 2) c = T2ReadLong(Vdp2ColorRam, i * 4 & 0xFFF) & 0x80FFFFFF; else { int t = T2ReadWord(Vdp2ColorRam, i * 2); c = (t & 31) << 3 | (t & 0x3E0) << 6 | (t & 0x7C00) << 9 | (t & 0x8000) << 16; }
    c = (c & 0x80000000) | turnround(c); if (c != colors[i]) { colors[i] = c; fputc('P', out); w16(i); w32(c); } }
}

/* ---- The frame buffer as a layer */
void sattap_sprites(const u8 *level, const u8 *ratio, Vdp2 *r, vdp2draw_struct *i, int width, int turned) {
  if (!out) return; palette(); common(5, i, 3); s32 *v = P[5].v; v[1] = r->SPCTL; v[2] = r->CCCTL; v[5] = width; v[6] = turned; v[7] = (r->CRAOFB & 0x70) << 4; for (int k = 0; k < 8; k++) v[8 + k] = level[k] | ratio[k] << 8; 
}
void sattap_spriteline(int y, vdp2draw_struct *i) { if (!out) return; line(5, y)[0] = 1; line(5, y)[7] = shade(i); }

static void memory(char tag, const u16 *now, u16 *was, int w, int h) {
  fputc(tag, out); for (int j = 0; j < h; j++) { const u16 *a = now + j * w; u16 *b = was + j * w; if (!memcmp(a, b, w * 2)) continue; for (int i = 0; i < w;) { while (i < w && a[i] == b[i]) i++; if (i == w) break; int k = i, e = i; for (; k < w && k - e < 8; k++) if (a[k] != b[k]) e = k; e++; w16(j); w16(i); w16(e - i); for (k = i; k < e; k++) w16(a[k]); i = e; } memcpy(b, a, w * 2); } w16(-1);
}
void sattap_sound(void);
__attribute__((weak)) void sattap_sound(void) {}
void sattap_frame(const void *picture, int w, int h, const u8 *front, const u8 *back) {
  static u16 fb[2][0x20000]; static u32 *was; static s32 side[1024 * 2]; if (!out) return;
  wide = w; tall = h;
  for (int i = 0; i < 6; i++) if (flats[i]) { flat(i); flats[i] = 0; }
  for (int i = 0; i < 7; i++) { if (!used[i]) { P[i].n = 1; P[i].v[0] = -1; put(i, 'L'); } else if (P[i].v[0] != 2) { put(i, 'L'); spans(i, P[i].show, W[i].show); } used[i] = 0; }
  spans(7, calc, calcwas); memset(calc, 0, sizeof calc);
  /* The back color of each line, and the three line color lists. */
  { static s32 now[2048]; memset(now, 0, sizeof now); const struct PixelData *b = TitanTap(6); for (int y = 0; y < h; y++) now[y] = turnround(b[y * w].pixel); for (int k = 1; k < 4; k++) { const u32 *l = TitanTap(6 + k); for (int y = 0; y < h; y++) now[k * 512 + y] = (l[y] & 0xFF000000) | turnround(l[y]); } static s32 old[2048]; static int first = 1; if (first || memcmp(now, old, sizeof now)) { first = 0; memcpy(old, now, sizeof now); fputc('B', out); for (int i = 0; i < 2048; i++) w32(now[i]); } (void)side; }
  sattap_sound();
  fputc('F', out); w16(w); w16(h); w8(TitanTapMode()); w8(vdp2_interlace); w16(Vdp2Regs->SPCTL);
  if (!was) was = calloc(704 * 512, 4); static int size; if (size != w * 1024 + h) { size = w * 1024 + h; memset(was, 255, 704 * 512 * 4); }
  const u32 *p = picture; for (int i = 0; i < w * h;) { while (i < w * h && (p[i] & 0xFFFFFF) == was[i]) i++; if (i >= w * h) break; int e = i, k = i; for (; k < w * h && k - e < 6 && k - i < 60000; k++) if ((p[k] & 0xFFFFFF) != was[k]) e = k; e++; w32(i); w16(e - i); for (k = i; k < e; k++) { was[k] = p[k] & 0xFFFFFF; w8(was[k]); w8(was[k] >> 8); w8(was[k] >> 16); } i = e; } w32(-1);
  static const u8 *one; if (!one) one = front; (void)one;
  /* Both halves of the frame buffer, named by which one was shown. */
  static const u8 *name[2]; if (!name[0]) { name[0] = front; name[1] = back; } int f = name[0] == front ? 0 : 1; w8(f); memory('0', (const u16 *)name[0], fb[0], 512, 256); memory('1', (const u16 *)name[1], fb[1], 512, 256);
}

/* ---- The program */
static int pad; static long heard;
static void video(const void *a, unsigned b, unsigned c, size_t d) { (void)a; (void)b; (void)c; (void)d; }
static void sample(int16_t a, int16_t b) { (void)a; (void)b; }
static size_t batch(const int16_t *a, size_t n) { if (out) { fputc('A', out); w32(n); fwrite(a, 4, n, out); } heard += n; return n; }
static void poll(void) {}
static int16_t state(unsigned p, unsigned d, unsigned i, unsigned id) { (void)i; return p || (d & 255) != RETRO_DEVICE_JOYPAD ? 0 : id == RETRO_DEVICE_ID_JOYPAD_MASK ? pad : pad >> id & 1; }
static void logs(enum retro_log_level l, const char *f, ...) { (void)l; (void)f; }
static bool env(unsigned c, void *x) {
  switch (c) {
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: case RETRO_ENVIRONMENT_GET_INPUT_BITMASKS: return true;
    case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool *)x = true; return true;
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: ((struct retro_log_callback *)x)->log = logs; return true;
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY: case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: *(const char **)x = "/tmp"; return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: { struct retro_variable *v = x; v->value = strstr(v->key, "hle_bios") ? "enabled" : strstr(v->key, "frameskip") ? "disabled" : strstr(v->key, "numthreads") ? "1" : NULL; return v->value != NULL; }
  }
  return false;
}
int main(int n, char **a) {
  if (n < 5) return 2; FILE *s = fopen(a[2], "r"); int at = 1 << 30, m = 0; if (s && fscanf(s, "%d %i", &at, &m) != 2) at = 1 << 30;
  retro_set_environment(env); retro_set_video_refresh(video); retro_set_audio_sample(sample); retro_set_audio_sample_batch(batch); retro_set_input_poll(poll); retro_set_input_state(state);
  retro_init(); struct retro_game_info g = {0}; g.path = a[1]; if (!retro_load_game(&g)) { puts("load failed"); return 1; }
  /* Draw in step with the program. On threads of their own the layers race it, and no two runs are alike. */
  VIDSoftSetNumLayerThreads(0); VIDSoftSetVdp1ThreadEnable(0);
  retro_set_controller_port_device(0, RETRO_DEVICE_JOYPAD); retro_set_controller_port_device(1, RETRO_DEVICE_NONE);
  out = fopen(a[4], "wb"); for (int i = 0; i < atoi(a[3]); i++) { while (i >= at) { pad = m; if (fscanf(s, "%d %i", &at, &m) != 2) at = 1 << 30; } retro_run(); }
  fclose(out); _Exit(0);
}
