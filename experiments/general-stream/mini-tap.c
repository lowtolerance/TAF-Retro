// SPDX-License-Identifier: GPL-2.0-or-later
// A libretro front end with no screen: mini-tap game buttons.txt frames log. TAP_OPTIONS="key=value;key=value" sets core options.
#include <stdarg.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "libretro.h"
#include "mini-tap.h"
static FILE *out;
static struct { uint8_t *was; int size; } mem[16];
static struct { int at; unsigned mask; } script[100000];
static int steps, frame_no, format = RETRO_PIXEL_FORMAT_0RGB1555;
static unsigned held; static int16_t sound[65536]; static int heard; static uint32_t total;
static char options[8192]; static bool drew;

static void rec(int kind, uint32_t n) { fputc(kind, out); fwrite(&n, 4, 1, out); }
void tap_mem(int id, const void *p, int size) {
  const uint8_t *now = p; uint8_t *was = mem[id].was;
  if (!was || mem[id].size != size) { was = mem[id].was = realloc(was, size); mem[id].size = size; for (int i = 0; i < size; i++) was[i] = ~now[i]; }
  if (!memcmp(was, now, size)) return;
  for (int i = 0; i < size; i++) if (was[i] != now[i]) {
    int e = i + 1, last = e; while (e < size && e - last < 6) if (was[e] != now[e]) last = ++e; else e++;
    uint32_t head = i | id << 24; rec('M', 4 + last - i); fwrite(&head, 4, 1, out); fwrite(now + i, 1, last - i, out); memcpy(was + i, now + i, last - i); i = last - 1;
  }
}
void tap_line(const void *p, int n) { rec('L', n); fwrite(p, 1, n, out); }
static uint32_t voices[32][4]; static uint8_t waves[32][600]; static int lengths[32];
void tap_voice(uint32_t t, int v, uint32_t step, int left, int right, int shape) {
  uint32_t now[6] = { t, v, step, left, right, shape }; if (!memcmp(voices[v], now + 2, 16)) return;
  memcpy(voices[v], now + 2, 16); rec('V', 24); fwrite(now, 4, 6, out);
}
void tap_start(uint32_t t, int v) { uint32_t now[2] = { t, v }; rec('R', 8); fwrite(now, 4, 2, out); }
void tap_wave(uint32_t t, int at, const uint8_t *p, int n) {
  uint32_t head[2] = { t, at }; if (lengths[at] == n && !memcmp(waves[at], p, n)) return;
  lengths[at] = n; memcpy(waves[at], p, n); rec('W', 8 + n); fwrite(head, 4, 2, out); fwrite(p, 1, n, out);
}
void tap_dac(uint32_t t, int side, int value) { uint32_t now[3] = { t, side, value }; rec('D', 12); fwrite(now, 4, 3, out); }
void tap_total(uint32_t t) { total = t; }

static void say(enum retro_log_level l, const char *f, ...) { va_list a; if (l < RETRO_LOG_ERROR) return; va_start(a, f); vfprintf(stderr, f, a); va_end(a); }
static bool env(unsigned c, void *d) {
  static char value[256];
  switch (c) {
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: format = *(enum retro_pixel_format *)d; return format == RETRO_PIXEL_FORMAT_RGB565 || format == RETRO_PIXEL_FORMAT_0RGB1555;
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: ((struct retro_log_callback *)d)->log = say; return true;
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY: case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: *(const char **)d = "/tmp"; return true;
    case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool *)d = true; return true;
    case RETRO_ENVIRONMENT_GET_INPUT_BITMASKS: return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: {
      struct retro_variable *v = d; size_t n = strlen(v->key); v->value = NULL;
      for (const char *p = options; p && *p; p = strchr(p, ';') ? strchr(p, ';') + 1 : NULL)
        if (!strncmp(p, v->key, n) && p[n] == '=') { size_t k = strcspn(p + n + 1, ";"); if (k > 255) k = 255; memcpy(value, p + n + 1, k); value[k] = 0; v->value = value; return true; }
      return false;
    }
  }
  return false;
}
static void video(const void *p, unsigned w, unsigned h, size_t pitch) {
  if (!p || drew) return;
  uint16_t size[2] = { w, h }; drew = true; rec('F', 4 + w * h * 2); fwrite(size, 2, 2, out);
  for (unsigned y = 0; y < h; y++) {
    const uint16_t *s = (const uint16_t *)((const char *)p + y * pitch); uint16_t row[4096];
    if (format == RETRO_PIXEL_FORMAT_RGB565) fwrite(s, 2, w, out);
    else { for (unsigned x = 0; x < w; x++) row[x] = (s[x] & 0x7FE0) << 1 | (s[x] & 31) | (s[x] >> 4 & 32); fwrite(row, 2, w, out); }
  }
}
static size_t batch(const int16_t *s, size_t n) { for (size_t i = 0; i < n * 2 && heard < 65536; i++) sound[heard++] = s[i]; return n; }
static void one(int16_t l, int16_t r) { int16_t s[2] = { l, r }; batch(s, 1); }
static void poll(void) {}
static int16_t input(unsigned port, unsigned dev, unsigned i, unsigned id) { return port || (dev & 255) != RETRO_DEVICE_JOYPAD ? 0 : id == RETRO_DEVICE_ID_JOYPAD_MASK ? held : held >> id & 1; }

int main(int n, char **a) {
  if (n < 5) { fprintf(stderr, "mini-tap game buttons.txt frames log\n"); return 2; }
  if (getenv("TAP_OPTIONS")) snprintf(options, sizeof options, "%s", getenv("TAP_OPTIONS"));
  FILE *f = fopen(a[2], "r"); if (f) { while (steps < 100000 && fscanf(f, "%d %u", &script[steps].at, &script[steps].mask) == 2) steps++; fclose(f); }
  if (!(f = fopen(a[1], "rb"))) { perror(a[1]); return 1; }
  fseek(f, 0, SEEK_END); long size = ftell(f); rewind(f); char *data = malloc(size + 1); if (fread(data, 1, size, f) != (size_t)size) return 1; fclose(f);
  if (!(out = fopen(a[4], "wb"))) { perror(a[4]); return 1; }
  retro_set_environment(env); retro_set_video_refresh(video); retro_set_audio_sample(one); retro_set_audio_sample_batch(batch); retro_set_input_poll(poll); retro_set_input_state(input);
  retro_init();
  struct retro_game_info g = { a[1], data, size, NULL };
  if (!retro_load_game(&g)) { fprintf(stderr, "The emulator refused this game\n"); return 1; }
  struct retro_system_av_info av; retro_get_system_av_info(&av);
  uint32_t head[2] = { (uint32_t)av.timing.sample_rate, (uint32_t)(av.timing.fps * 1000) }; rec('H', 8); fwrite(head, 4, 2, out);
  for (int s = 0; frame_no < atoi(a[3]); frame_no++) {
    while (s < steps && script[s].at <= frame_no) held = script[s++].mask;
    heard = 0; drew = false; retro_run();
    rec('A', 4 + heard * 2); fwrite(&total, 4, 1, out); fwrite(sound, 2, heard, out);
  }
  fclose(out); return 0;
}
