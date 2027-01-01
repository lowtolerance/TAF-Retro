// SPDX-License-Identifier: GPL-2.0-or-later
// Runs an N64 program in ParaLLEl-N64 and logs what it asks the graphics chip to draw: main memory as each graphics task starts.
// Also logs the finished picture and the sound, for comparison. Usage: tap rom keys.txt ticks out.log
// Live: tap rom - 0 -. Each request on standard input is three numbers: buttons, stick x and y in two halves, ticks to run.
// The graphics tasks follow on standard output, then an 'E' with the tick and the gamma setting.
// Sound comes as 'S': the rate as a float, then stereo samples. Pictures are left out.
// keys.txt holds "tick buttons stickx sticky" lines, each lasting until the next.
#include <libretro.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <unistd.h>
enum { PAGE = 4096, PAGES = 2048 };
static FILE *out;
static uint8_t seen[PAGES * PAGE], known[PAGES];
static uint32_t origin, tick, pad, gamma_on; static int sx, sy, every = 2, live; static float rate = 32040;
static void put(char k, uint32_t n) { fputc(k, out); fwrite(&n, 4, 1, out); }
// Unused taps from the shared core patch.
void rbi_cmd(const uint32_t *p, unsigned n) { (void)p; (void)n; }
void rbi_write(uint32_t a, uint16_t v) { (void)a; (void)v; }
void rbi_pixel(unsigned x, unsigned y, uint32_t a, uint16_t p, unsigned g) { (void)x; (void)y; (void)a; (void)p; gamma_on = g; }
void rbi_begin() {}
int mesh_room(void) { return 0; }
void mesh_record(const uint32_t *h, const uint32_t *p, const uint16_t *t) { (void)h; (void)p; (void)t; }
void geo_read(unsigned a) { (void)a; }
void geo_end(void) {}
void rbi_vi(uint32_t o) { origin = o; }
void geo_begin(const void *memory, unsigned size, const void *spmem) {
  const uint8_t *m = memory; const uint32_t *d = spmem;
  if (size > sizeof seen) size = sizeof seen;
  uint16_t list[PAGES]; uint32_t n = 0;
  for (unsigned i = 0; i < size / PAGE; i++) if (!known[i] || memcmp(seen + i * PAGE, m + i * PAGE, PAGE)) { known[i] = 1; memcpy(seen + i * PAGE, m + i * PAGE, PAGE); list[n++] = i; }
  uint32_t h[] = { tick, d[0xff0 / 4] & 0xffffff, d[0xff4 / 4], d[0xfd0 / 4] & 0xffffff, d[0xfd8 / 4] & 0xffffff, n };
  put('T', 24 + n * (2 + PAGE)); fwrite(h, 4, 6, out); fwrite(list, 2, n, out);
  for (uint32_t i = 0; i < n; i++) fwrite(seen + list[i] * PAGE, 1, PAGE, out);
}
void rbi_dma(const void *src, size_t size) {
  if (live) return;
  const uint8_t *p = src; put('A', size & ~3u);
  for (size_t i = 0; i + 3 < size; i += 4, p += 4) { uint8_t b[] = { p[2], p[3], p[0], p[1] }; fwrite(b, 1, 4, out); }
}
static void logger(enum retro_log_level l, const char *s, ...) { if (l < RETRO_LOG_ERROR) return; va_list a; va_start(a, s); vfprintf(stderr, s, a); va_end(a); }
static bool env(unsigned c, void *data) {
  switch (c) {
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: ((struct retro_log_callback *)data)->log = logger; return true;
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: return *(enum retro_pixel_format *)data == RETRO_PIXEL_FORMAT_XRGB8888;
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY: case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: *(const char **)data = "."; return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: {
      static const char *const set[][2] = { { "parallel-n64-gfxplugin", "angrylion" }, { "parallel-n64-rspplugin", "cxd4" }, { "parallel-n64-angrylion-multithread", "off" }, { "parallel-n64-angrylion-vioverlay", "Unfiltered" } };
      struct retro_variable *v = data; v->value = NULL;
      for (unsigned i = 0; i < 4; i++) if (!strcmp(v->key, set[i][0])) v->value = set[i][1];
      return v->value != NULL;
    }
    case RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO: rate = ((struct retro_system_av_info *)data)->timing.sample_rate; return true;
    case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool *)data = true; return true;
  }
  return false;
}
static void poll(void) {}
static int16_t input(unsigned p, unsigned d, unsigned i, unsigned id) {
  if (p) return 0;
  if (d == RETRO_DEVICE_ANALOG && !i && id < 2) return id ? -sy * 256 : sx * 256;
  return d == RETRO_DEVICE_JOYPAD && id < 16 ? pad >> id & 1 : 0;
}
static void video(const void *data, unsigned w, unsigned h, size_t pitch) {
  if (live || !data || !w || !h || tick % every) return;
  put('V', 16 + w * h * 3); uint32_t q[] = { tick, origin, w, h | gamma_on << 31 }; fwrite(q, 4, 4, out);
  for (unsigned y = 0; y < h; y++) { const uint32_t *r = (const void *)((const char *)data + y * pitch); for (unsigned x = 0; x < w; x++) { uint8_t c[] = { r[x] >> 16, r[x] >> 8, r[x] }; fwrite(c, 1, 3, out); } }
}
static size_t batch(const int16_t *a, size_t n) { if (live && n) { put('S', 4 + n * 4); fwrite(&rate, 4, 1, out); fwrite(a, 4, n, out); } return n; }
static void sample(int16_t l, int16_t r) { (void)l; (void)r; }
int main(int argc, char **argv) {
  if (argc < 5) return 1;
  live = !strcmp(argv[2], "-"); FILE *f = fopen(argv[1], "rb"), *keys = live ? stdin : fopen(argv[2], "r");
  // The core may print, so keep the real output to ourselves.
  if (live) { int fd = dup(1); dup2(2, 1); out = fdopen(fd, "wb"); } else out = fopen(argv[4], "wb");
  if (!f || !keys || !out) return 2;
  fseek(f, 0, SEEK_END); long size = ftell(f); rewind(f); void *rom = malloc(size); if (fread(rom, 1, size, f) != (size_t)size) return 3;
  retro_set_environment(env); retro_set_input_poll(poll); retro_set_input_state(input); retro_set_video_refresh(video); retro_set_audio_sample(sample); retro_set_audio_sample_batch(batch);
  retro_init(); struct retro_game_info g = { argv[1], rom, size, NULL }; if (!retro_load_game(&g)) return 4;
  struct retro_system_av_info av; retro_get_system_av_info(&av); fprintf(stderr, "%.3f fps\n", av.timing.fps);
  for (uint32_t q[3]; live;) {
    if (fread(q, 4, 3, keys) != 3) _exit(0);
    pad = q[0]; sx = (int16_t)q[1]; sy = (int16_t)(q[1] >> 16);
    for (uint32_t n = q[2] > 60 ? 60 : q[2]; n--; tick++) retro_run();
    uint32_t e[] = { tick, gamma_on }; put('E', 8); fwrite(e, 4, 2, out); if (fflush(out)) _exit(0);
  }
  uint32_t at, b, end = atoi(argv[3]); int x, y; int more = fscanf(keys, "%u %u %d %d", &at, &b, &x, &y) == 4;
  for (tick = 0; tick < end; tick++) { while (more && at <= tick) { pad = b; sx = x; sy = y; more = fscanf(keys, "%u %u %d %d", &at, &b, &x, &y) == 4; } retro_run(); }
  fclose(out); _exit(0);
}
