/* SPDX-License-Identifier: GPL-2.0-or-later */
/* The Game Boy tap. Logs what the picture and sound hardware is about to use, only when it changed. */
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include "libretro.h"
#include "gb-tap.h"
static FILE *pic, *snd;
static void b(FILE *f, int v) { fputc(v & 255, f); }
static void w(FILE *f, unsigned v) { b(f, v); b(f, v >> 8); }
static void d(FILE *f, unsigned long v) { w(f, v & 0xffff); w(f, v >> 16 & 0xffff); }
static void diff(int region, unsigned char *old, unsigned char const *now, int n) {
  for (int i = 0; i < n;) {
    if (old[i] == now[i]) { i++; continue; }
    int k = i;
    for (int j = i; j < n && j - k < 4 && j - i < 255; j++) if (old[j] != now[j]) k = j;
    k++;
    b(pic, 'M'); b(pic, region); w(pic, i); b(pic, k - i); fwrite(now + i, 1, k - i, pic); memcpy(old + i, now + i, k - i);
    i = k;
  }
}
void gbtap_line(int ly, int lcdc, int scx, int scy, int wx, int window, bool color, unsigned char const *vram, unsigned char const *oam, unsigned short const *bg, unsigned short const *obj) {
  static unsigned char v[0x4000], o[160], p[128];
  if (!pic) return;
  if (memcmp(v, vram, 0x4000)) diff(0, v, vram, 0x4000);
  diff(1, o, oam, 160); unsigned char now[128]; memcpy(now, bg, 64); memcpy(now + 64, obj, 64); diff(2, p, now, 128);
  b(pic, 'L'); b(pic, ly); b(pic, lcdc); b(pic, scx); b(pic, scy); b(pic, wx); b(pic, window); b(pic, color);
}
void gbtap_window(int ly, int wx, int row) { if (pic) { b(pic, 'W'); b(pic, ly); b(pic, wx); b(pic, row); } }

static unsigned long now;
struct Voice { unsigned step, volume; unsigned long loudness; int shape; unsigned char wave[16]; };
static Voice was[4];
void gbtap_voice(int voice, unsigned long at, unsigned step, unsigned volume, unsigned long loudness, int shape, int pos, unsigned char const *wave) {
  Voice &p = was[voice];
  if (!snd) return;
  bool waved = wave && memcmp(p.wave, wave, 16);
  if (p.step == step && p.volume == volume && p.loudness == loudness && p.shape == shape && !waved) return;
  p.step = step; p.volume = volume; p.loudness = loudness; p.shape = shape;
  if (waved) { memcpy(p.wave, wave, 16); b(snd, 'R'); fwrite(wave, 1, 16, snd); }
  /* Loudness is 64 to 512 on each side. */
  b(snd, 'V'); b(snd, voice); d(snd, now + at); d(snd, step); b(snd, volume); b(snd, (loudness & 0xffff) >> 6); b(snd, (loudness >> 16) >> 6); b(snd, shape); b(snd, pos);
}
void gbtap_time(unsigned long cycles) { now += cycles; }

static int pad;
static int16_t pcm[1 << 16]; static size_t have;
static void video(void const *data, unsigned width, unsigned height, size_t pitch) {
  if (!pic) return;
  b(pic, 'F');
  static unsigned short last[160 * 144];
  if (data) for (unsigned y = 0; y < height; y++) memcpy(last + y * width, (char const *)data + y * pitch, width * 2);
  fwrite(last, 2, 160 * 144, pic);
}
static void sample(int16_t, int16_t) {}
static size_t batch(int16_t const *p, size_t n) { for (size_t i = 0; i < n && have < (1 << 16) - 1; i++) { pcm[have++] = p[2 * i]; pcm[have++] = p[2 * i + 1]; } return n; }
static void poll() {}
static int16_t state(unsigned port, unsigned, unsigned, unsigned id) { return port ? 0 : id == RETRO_DEVICE_ID_JOYPAD_MASK ? pad : pad >> id & 1; }
static bool env(unsigned c, void *data) {
  if (c == RETRO_ENVIRONMENT_SET_PIXEL_FORMAT || c == RETRO_ENVIRONMENT_GET_INPUT_BITMASKS) return true;
  if (c == RETRO_ENVIRONMENT_GET_CAN_DUPE) { *(bool *)data = true; return true; }
  if (c == RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY || c == RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY) { *(char const **)data = "/tmp"; return true; }
  return false;
}
int main(int n, char **a) { /* game buttons frames picture-log sound-log */
  if (n < 6) return 2;
  static char rom[1 << 23];
  FILE *f = fopen(a[1], "rb"), *s = fopen(a[2], "r");
  if (!f || !s) return 2;
  retro_game_info g = {}; g.path = a[1]; g.size = fread(rom, 1, sizeof rom, f); g.data = rom;
  int count = atoi(a[3]), at = 0, m = 0;
  retro_set_environment(env); retro_set_video_refresh(video); retro_set_audio_sample(sample); retro_set_audio_sample_batch(batch); retro_set_input_poll(poll); retro_set_input_state(state);
  retro_init();
  if (!retro_load_game(&g)) { puts("load failed"); return 1; }
  pic = fopen(a[4], "wb"); snd = fopen(a[5], "wb"); now = 0;
  retro_system_av_info info; retro_get_system_av_info(&info); fprintf(stderr, "rate %f fps %f\n", info.timing.sample_rate, info.timing.fps);
  if (fscanf(s, "%d %i", &at, &m) != 2) at = 1 << 30;
  for (int i = 0; i < count; i++) {
    while (i >= at) { pad = m; if (fscanf(s, "%d %i", &at, &m) != 2) at = 1 << 30; }
    have = 0; retro_run();
    b(snd, 'F'); d(snd, now); d(snd, have); fwrite(pcm, 2, have, snd); now = 0;
  }
  fclose(pic); fclose(snd);
  return 0;
}
