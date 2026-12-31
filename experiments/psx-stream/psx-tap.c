/* SPDX-License-Identifier: GPL-2.0-or-later */
/* The PlayStation tap: every drawing command, picture upload and the screen that results. Also the program that runs a game:
   psxtap game buttons.txt frames log. Each line of buttons.txt is a frame and a libretro button mask. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <libretro.h>
#include "plugins/gpulib/gpu.h"
#include "psx-tap.h"
static FILE *out;
static void w16(unsigned v) { fputc(v & 255, out); fputc(v >> 8 & 255, out); }
static void w32(uint32_t v) { w16(v & 65535); w16(v >> 16); }
/* The clip, offset, texture and mask settings the next commands start from. */
void psxtap_draw(const uint32_t *p, int n, const uint32_t *e) { if (!out || n <= 0) return; (void)e; fputc('G', out); w16(n); for (int i = 0; i < n; i++) w32(LE32TOH(p[i])); }
void psxtap_copy(const uint32_t *p, const uint32_t *e) { if (!out) return; (void)e; fputc('C', out); for (int i = 1; i < 4; i++) w32(LE32TOH(p[i])); }
void psxtap_upload(struct psx_gpu *g, int x, int y, int w, int h) {
  if (!out) return; fputc('U', out); w16(x); w16(y); w16(w); w16(h);
  for (int j = 0; j < h; j++) for (int i = 0; i < w; i++) w16(LE16TOH(g->vram[((y + j) & 511) * 1024 + ((x + i) & 1023)]));
}
void psxtap_point(const int32_t *r, int x, int y, int z, uint32_t at) {
  static int32_t was[11]; if (!out) return; int32_t now[11]; memcpy(now, r, 32); memcpy(now + 8, r + 24, 12);
  if (memcmp(now, was, sizeof now)) { memcpy(was, now, sizeof now); fputc('M', out); for (int i = 0; i < 11; i++) w32(now[i]); }
  fputc('V', out); w16(x & 65535); w16(y & 65535); w16(z & 65535); w32(at);
}
void psxtap_light(const int32_t *r, int x, int y, int z, uint32_t base, uint32_t color) {
  static int32_t was[13]; if (!out) return;
  if (memcmp(r + 8, was, sizeof was)) { memcpy(was, r + 8, sizeof was); fputc('B', out); for (int i = 0; i < 13; i++) w32(was[i]); }
  fputc('L', out); w16(x & 65535); w16(y & 65535); w16(z & 65535); w32(base); w32(color);
}
int psxtap_on(void) { return out != NULL; }
void psxtap_start(int v, const unsigned char *d, int n, int loop) { if (!out) return; fputc('K', out); w16(v); w32(n); w32(loop); fwrite(d, 1, n, out); }
void psxtap_voice(int v, int step, int l, int r, int level, int flags) {
  static int was[24][5]; if (!out) return; int now[5] = { step, l, r, level, flags }; if (!memcmp(was[v], now, sizeof now)) return; memcpy(was[v], now, sizeof now);
  fputc('W', out); w16(v); w32(step); w16(l & 65535); w16(r & 65535); w16(level & 65535); w16(flags);
}
static const unsigned char *spuram;
void psxtap_sound(int n, const unsigned short *r, const unsigned char *m) {
  spuram = m;
  static unsigned short was[36]; if (!out) return; unsigned short now[36]; memcpy(now, r + 0xe0, 64);
  /* Loudness of the reverb on both sides, where its memory starts, and whether it is on. */
  now[32] = r[0xc2]; now[33] = r[0xc3]; now[34] = r[0xd1]; now[35] = r[0xd5] >> 7 & 1;
  if (memcmp(was, now, sizeof now)) { memcpy(was, now, sizeof now); fputc('H', out); for (int i = 0; i < 36; i++) w16(now[i]); }
  fputc('N', out); w16(n);
}
void psxtap_disc(const int *mix, int n, int volume) {
  static int was[4096], ready; if (!out || n > 2048) return; if (!ready) { ready = 1; memcpy(was, mix, n * 8); return; }
  ready = 0; int any = 0; for (int i = 0; i < n * 2; i++) any |= mix[i] - was[i]; if (!any) return;
  fputc('D', out); w16(n); for (int i = 0; i < n * 2; i++) w16(((mix[i] - was[i]) * volume >> 14) & 65535);
}
/* Sound memory that changed, in blocks of 16. The first 4 KB is scratch space, and reverb has its own part at the end. */
static void sounds(void) {
  static unsigned char was[0x80000]; if (!spuram) return;
  for (int i = 0x1000; i < 0x80000;) { while (i < 0x80000 && !memcmp(spuram + i, was + i, 16)) i += 16; if (i >= 0x80000) break; int e = i; while (e < 0x80000 && memcmp(spuram + e, was + e, 16)) e += 16; fputc('R', out); w32(i); w32(e - i); fwrite(spuram + i, 1, e - i, out); memcpy(was + i, spuram + i, e - i); i = e; }
}
void psxtap_frame(struct psx_gpu *g) {
  static uint16_t *was; if (!out) return; sounds(); if (!was) was = calloc(1024 * 512, 2);
  int x = g->screen.src_x, y = g->screen.src_y, w = g->screen.hres, h = g->screen.vres; fputc('F', out); w16(x); w16(y); w16(w); w16(h); w32(g->status);
  /* All of video memory that changed, row by row, since what is drawn now can be a texture later. */
  for (int j = 0; j < 512; j++) { const uint16_t *a = g->vram + j * 1024; uint16_t *b = was + j * 1024; int i = 0; while (i < 1024) { while (i < 1024 && a[i] == b[i]) i++; if (i == 1024) break; int k = i, e = i; for (; k < 1024 && k - e < 8; k++) if (a[k] != b[k]) e = k; e++; w16(j); w16(i); w16(e - i); for (k = i; k < e; k++) w16(LE16TOH(a[k])); memcpy(b + i, a + i, (e - i) * 2); i = e; } }
  w16(65535);
}
static int pad;
static void video(const void *a, unsigned b, unsigned c, size_t d) { (void)a; (void)b; (void)c; (void)d; }
static void sample(int16_t a, int16_t b) { (void)a; (void)b; }
static size_t batch(const int16_t *a, size_t n) { if (out) { fputc('A', out); w32(n); fwrite(a, 4, n, out); } return n; }
static void poll(void) {}
static int16_t state(unsigned p, unsigned d, unsigned i, unsigned id) { (void)i; return p || (d & 255) != RETRO_DEVICE_JOYPAD ? 0 : id == RETRO_DEVICE_ID_JOYPAD_MASK ? pad : pad >> id & 1; }
static void logs(enum retro_log_level l, const char *f, ...) { (void)l; (void)f; }
static bool env(unsigned c, void *x) {
  switch (c) {
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: case RETRO_ENVIRONMENT_GET_INPUT_BITMASKS: return true;
    case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool *)x = true; return true;
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: ((struct retro_log_callback *)x)->log = logs; return true;
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY: case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: *(const char **)x = "/tmp"; return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: { struct retro_variable *v = x; v->value = strstr(v->key, "_bios") ? "HLE" : strstr(v->key, "frameskip_type") || strstr(v->key, "gpu_thread") ? "disabled" : strstr(v->key, "interpolation") ? "gaussian" : strstr(v->key, "_reverb") ? (getenv("DRY") ? "disabled" : "enabled") : strstr(v->key, "_dithering") ? "enabled" : NULL; return v->value != NULL; }
  }
  return false;
}
int main(int n, char **a) {
  if (n < 5) return 2; FILE *s = fopen(a[2], "r"); int at = 1 << 30, m = 0; if (s && fscanf(s, "%d %i", &at, &m) != 2) at = 1 << 30;
  retro_set_environment(env); retro_set_video_refresh(video); retro_set_audio_sample(sample); retro_set_audio_sample_batch(batch); retro_set_input_poll(poll); retro_set_input_state(state);
  retro_init(); struct retro_game_info g = {0}; g.path = a[1]; if (!retro_load_game(&g)) { puts("load failed"); return 1; }
  out = fopen(a[4], "wb"); for (int i = 0; i < atoi(a[3]); i++) { while (i >= at) { pad = m; if (fscanf(s, "%d %i", &at, &m) != 2) at = 1 << 30; } retro_run(); }
  fclose(out); _Exit(0);
}
