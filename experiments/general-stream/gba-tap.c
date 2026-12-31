/* SPDX-License-Identifier: MPL-2.0 */
/* Runs a game: gbatap game buttons.txt frames picture-log sound-log. Each line of buttons.txt is a frame and a libretro button mask. */
/* The GBA tap. Logs what the picture and sound hardware is about to use, only when it changed. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <libretro.h>
#include <mgba/internal/gba/audio.h>
#include <mgba/internal/gba/gba.h>
#include <mgba/internal/gba/renderers/video-software.h>
#include "gba-tap.h"
static FILE *pic, *snd;
static void b(FILE *f, int v) { fputc(v & 255, f); }
static void w(FILE *f, unsigned v) { b(f, (int)v); b(f, (int)(v >> 8)); }
static void d(FILE *f, unsigned long v) { w(f, v & 0xffff); w(f, v >> 16 & 0xffff); }
static void diff(int region, uint8_t *old, const uint8_t *now, int n) {
  for (int i = 0; i < n;) {
    int j, k;
    if (!memcmp(old + i, now + i, n - i > 64 ? 64 : n - i)) { i += 64; continue; }
    if (old[i] == now[i]) { i++; continue; }
    for (j = k = i; j < n && j - k < 6 && j - i < 255; j++) if (old[j] != now[j]) k = j;
    k++;
    b(pic, 'M'); b(pic, region); b(pic, i >> 16); w(pic, i & 0xffff); b(pic, k - i); fwrite(now + i, 1, k - i, pic); memcpy(old + i, now + i, k - i);
    i = k;
  }
}
static uint16_t shown[160][240];
void gbatap_line(struct GBAVideoSoftwareRenderer *r, int y, bool blank) {
  static uint8_t vram[0x18000], pal[1024], oam[1024];
  if (!pic) return;
  diff(0, vram, (uint8_t *)r->d.vram, 0x18000); diff(1, pal, (uint8_t *)r->d.palette, 1024); diff(2, oam, (uint8_t *)r->d.oam->raw, 1024);
  uint16_t io[44]; memcpy(io, r->nextIo, 88);
  int on = 0; for (int i = 0; i < 4; i++) on |= (r->bg[i].enabled == 4) << i;
  b(pic, 'L'); b(pic, y); b(pic, blank); b(pic, on); b(pic, r->winN[0].on | r->winN[1].on << 1); fwrite(io, 2, 44, pic);
  d(pic, r->bg[2].sx); d(pic, r->bg[2].sy); d(pic, r->bg[3].sx); d(pic, r->bg[3].sy); w(pic, r->bg[2].dx); w(pic, r->bg[2].dy); w(pic, r->bg[3].dx); w(pic, r->bg[3].dy);
  uint16_t now[240]; for (int x = 0; x < 240; x++) { unsigned c = blank ? 0xffff : r->row[x] & 0xffff; now[x] = (c >> 11 & 31) | (c >> 6 & 31) << 5 | (c & 31) << 10; }
  if (memcmp(now, shown[y], 480)) { memcpy(shown[y], now, 480); b(pic, 'P'); b(pic, y); fwrite(now, 2, 240, pic); }
}
static unsigned long now; static int step = 1;
void gbatap_sound(struct GBAAudio *a, int s) {
  static uint16_t was[24]; uint16_t v[24] = {0}; struct GBAudio *p = &a->psg; int shift = 4 - a->volume, l = 1 + p->volumeLeft, r = 1 + p->volumeRight, on = a->enable;
  if (!snd) return;
  v[0] = p->ch1.control.frequency; v[1] = p->playingCh1 ? p->ch1.envelope.currentVolume : 0; v[2] = p->ch1.envelope.duty;
  v[3] = p->ch2.control.frequency; v[4] = p->playingCh2 ? p->ch2.envelope.currentVolume : 0; v[5] = p->ch2.envelope.duty;
  v[6] = p->ch3.rate; v[7] = p->playingCh3 && p->ch3.enable ? p->ch3.volume : 0; v[8] = p->ch3.size | p->ch3.bank << 1;
  v[9] = p->ch4.ratio; v[10] = p->playingCh4 ? p->ch4.envelope.currentVolume : 0; v[11] = p->ch4.frequency | p->ch4.power << 8;
  v[12] = p->ch1Left | p->ch2Left << 1 | p->ch3Left << 2 | p->ch4Left << 3 | p->ch1Right << 4 | p->ch2Right << 5 | p->ch3Right << 6 | p->ch4Right << 7;
  v[13] = on ? l : 0; v[14] = on ? r : 0; v[15] = shift; v[16] = a->chALeft | a->chARight << 1 | a->chBLeft << 2 | a->chBRight << 3 | a->volumeChA << 4 | a->volumeChB << 5;
  if (memcmp(v, was, sizeof v)) { memcpy(was, v, sizeof v); b(snd, 'S'); d(snd, now); fwrite(v, 2, 17, snd); }
  static uint8_t wave[32]; if (memcmp(wave, p->ch3.wavedata32, 32)) { memcpy(wave, p->ch3.wavedata32, 32); b(snd, 'W'); d(snd, now); fwrite(wave, 1, 32, snd); }
  static int8_t A, B; int8_t x = a->chA.samples[s], y = a->chB.samples[s];
  if (x != A) { A = x; b(snd, 'A'); w(snd, now); b(snd, x); }
  if (y != B) { B = y; b(snd, 'B'); w(snd, now); b(snd, y); }
  now++; step = a->sampleInterval;
}
static int pad; static int16_t pcm[1 << 16]; static size_t have;
static void video(const void *x, unsigned a, unsigned c, size_t p) { (void)x; (void)a; (void)c; (void)p; if (pic) b(pic, 'F'); }
static void sample(int16_t l, int16_t r) { (void)l; (void)r; }
static size_t batch(const int16_t *p, size_t n) { for (size_t i = 0; i < n && have < (1 << 16) - 1; i++) { pcm[have++] = p[2 * i]; pcm[have++] = p[2 * i + 1]; } return n; }
static void poll(void) {}
static int16_t state(unsigned port, unsigned dev, unsigned i, unsigned id) { (void)i; return port || dev != RETRO_DEVICE_JOYPAD ? 0 : id == RETRO_DEVICE_ID_JOYPAD_MASK ? pad : pad >> id & 1; }
static bool env(unsigned c, void *x) {
  if (c == RETRO_ENVIRONMENT_SET_PIXEL_FORMAT || c == RETRO_ENVIRONMENT_GET_INPUT_BITMASKS) return true;
  if (c == RETRO_ENVIRONMENT_GET_CAN_DUPE) { *(bool *)x = true; return true; }
  if (c == RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY || c == RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY) { *(const char **)x = "/tmp"; return true; }
  return false;
}
int main(int n, char **a) { /* game buttons frames picture-log sound-log */
  if (n < 6) return 2;
  static char rom[1 << 25]; FILE *f = fopen(a[1], "rb"), *s = fopen(a[2], "r"); if (!f || !s) return 2;
  struct retro_game_info g = {0}; g.path = a[1]; g.size = fread(rom, 1, sizeof rom, f); g.data = rom; int count = atoi(a[3]), at = 0, m = 0;
  retro_set_environment(env); retro_set_video_refresh(video); retro_set_audio_sample(sample); retro_set_audio_sample_batch(batch); retro_set_input_poll(poll); retro_set_input_state(state);
  retro_init(); if (!retro_load_game(&g)) { puts("load failed"); return 1; }
  pic = fopen(a[4], "wb"); snd = fopen(a[5], "wb"); struct retro_system_av_info info; retro_get_system_av_info(&info); fprintf(stderr, "rate %f fps %f\n", info.timing.sample_rate, info.timing.fps);
  if (fscanf(s, "%d %i", &at, &m) != 2) at = 1 << 30;
  for (int i = 0; i < count; i++) {
    while (i >= at) { pad = m; if (fscanf(s, "%d %i", &at, &m) != 2) at = 1 << 30; }
    have = 0; retro_run(); b(snd, 'F'); d(snd, now); d(snd, step); d(snd, have); fwrite(pcm, 2, have, snd); now = 0;
  }
  fclose(pic); fclose(snd); return 0;
}
