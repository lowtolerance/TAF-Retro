/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* The Genesis tap. Logs what the picture and sound chips are about to use, only when it changed. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "libretro.h"
#include "vdp.h"
#include "fm.h"
#include "psg.h"
#include "md-tap.h"
static FILE *pic, *snd;
static void b(FILE *f, int v) { fputc(v & 255, f); }
static void w(FILE *f, unsigned v) { b(f, (int)v); b(f, (int)(v >> 8)); }
static void d(FILE *f, unsigned long v) { w(f, v & 0xffff); w(f, v >> 16 & 0xffff); }
static void diff(int region, uint8_t *old, const uint8_t *now, int n) {
  for (int i = 0; i < n;) {
    int j, k;
    if (!memcmp(old + i, now + i, n - i > 64 ? 64 : n - i)) { i += 64; continue; }
    if (old[i] == now[i]) { i++; continue; }
    for (j = k = i; j < n && j - k < 5 && j - i < 255; j++) if (old[j] != now[j]) k = j;
    k++;
    b(pic, 'M'); b(pic, region); w(pic, i); b(pic, k - i); fwrite(now + i, 1, k - i, pic); memcpy(old + i, now + i, k - i);
    i = k;
  }
}
static uint16_t shown[240][320];
void mdtap_line(const VDP *vdp, unsigned line, const unsigned char *pixels, unsigned width) {
  static uint8_t vram[0x10000], cram[128], vs[160];
  const VDP_State *s = &vdp->state;
  if (!pic || line >= 240) return;
  diff(0, vram, s->vram, 0x10000);
  uint8_t c[128], v[160]; for (int i = 0; i < 64; i++) { c[i * 2] = s->cram[i]; c[i * 2 + 1] = s->cram[i] >> 8; }
  for (int i = 0; i < 80; i++) { unsigned x = i < 2 ? s->vsram_cache[i] : s->vsram[(i - 2) % 40]; v[i * 2] = x; v[i * 2 + 1] = x >> 8; }
  diff(1, cram, c, 128); diff(2, vs, v, 160);
  uint8_t r[20] = {line, s->display_enabled, s->h40_enabled, s->plane_a_address >> 10, s->plane_b_address >> 10, s->window_address >> 10, s->sprite_table_address >> 8, s->hscroll_address >> 8, s->window.aligned_right, s->window.aligned_bottom,
    s->window.horizontal_boundary, s->window.vertical_boundary, s->plane_width_shift, s->plane_height_bitmask, s->background_colour, s->hscroll_mask, s->vscroll_mode, s->shadow_highlight_enabled, s->double_resolution_enabled, s->v30_enabled};
  b(pic, 'L'); fwrite(r, 1, 20, pic);
  uint16_t want[320] = {0};
  for (unsigned x = 0; x < width && x < 320; x++) { unsigned col = s->cram[pixels[x] & 63]; want[x] = ((pixels[x] >> 6) * 512) | (col >> 1 & 7) | (col >> 5 & 7) << 3 | (col >> 9 & 7) << 6; }
  if (memcmp(want, shown[line], sizeof want)) { memcpy(shown[line], want, sizeof want); b(pic, 'P'); b(pic, line); fwrite(want, 2, 320, pic); }
}
static unsigned long fmnow, psgnow;
/* One operator: step, total level, envelope mode, rate, sustain level, starting level. */
struct Op { uint32_t step; uint16_t level, sustain; uint8_t mode, rate, am, ssg; };
struct Ch { struct Op op[4]; uint8_t algorithm, feedback, pan, amshift; };
void mdtap_fm(const FM *fm) {
  static struct Ch was[6]; static int dac = -1; static uint8_t key[6][4];
  if (!snd) return;
  for (int c = 0; c < 6; c++) {
    const FM_Channel *ch = &fm->state.channels[c].state; struct Ch now; memset(&now, 0, sizeof now);
    int on = 0;
    for (int i = 0; i < 4; i++) {
      const FM_Operator *o = &ch->operators[i];
      int rate = o->rates[o->envelope_mode] ? o->rates[o->envelope_mode] * 2 + (FM_Phase_GetKeyCode(&o->phase) >> o->key_scale) : 0; if (rate > 63) rate = 63;
      now.op[i] = (struct Op){o->phase.step, o->total_level, o->sustain_level, o->envelope_mode, rate, o->amplitude_modulation_on, o->ssgeg.enabled};
      if (o->key_on && !key[c][i]) on |= 1 << i;
      key[c][i] = o->key_on;
    }
    now.algorithm = ch->algorithm; now.feedback = 9 - ch->feedback_divisor; now.pan = fm->state.channels[c].pan_left | fm->state.channels[c].pan_right << 1; now.amshift = ch->amplitude_modulation_shift;
    if (on || memcmp(&now, &was[c], sizeof now)) {
      was[c] = now; b(snd, 'O'); b(snd, c); d(snd, fmnow); b(snd, on); b(snd, now.algorithm); b(snd, now.feedback); b(snd, now.pan); b(snd, now.amshift);
      for (int i = 0; i < 4; i++) { d(snd, now.op[i].step); w(snd, now.op[i].level); w(snd, now.op[i].sustain); b(snd, now.op[i].mode); b(snd, now.op[i].rate); w(snd, ch->operators[i].attenuation); b(snd, now.op[i].am | now.op[i].ssg << 1); }
    }
  }
  int v = fm->state.dac_enabled ? fm->state.dac_sample >> 1 : 128;
  if (v != dac) { dac = v; b(snd, 'D'); d(snd, fmnow); b(snd, v); }
  fmnow++;
}
void mdtap_psg(const PSG *p) {
  static uint16_t was[10]; uint16_t now[10]; if (!snd) return;
  for (int i = 0; i < 3; i++) { now[i * 2] = p->state.tones[i].countdown_master; now[i * 2 + 1] = p->state.tones[i].attenuation; }
  now[6] = p->state.noise.frequency_mode; now[7] = p->state.noise.attenuation; now[8] = p->state.noise.type == PSG_NOISE_TYPE_WHITE; now[9] = 0;
  if (memcmp(now, was, sizeof now)) { memcpy(was, now, sizeof now); b(snd, 'Q'); d(snd, psgnow); fwrite(now, 2, 9, snd); }
  psgnow++;
}
static int pad; static int16_t pcm[1 << 16]; static size_t have; static retro_environment_t dummy;
static void video(const void *x, unsigned a, unsigned c, size_t p) { (void)x; (void)a; (void)c; (void)p; if (pic) b(pic, 'F'); }
static void sample(int16_t l, int16_t r) { (void)l; (void)r; }
static size_t batch(const int16_t *p, size_t n) { for (size_t i = 0; i < n && have < (1 << 16) - 1; i++) { pcm[have++] = p[2 * i]; pcm[have++] = p[2 * i + 1]; } return n; }
static void poll(void) {}
static int16_t state(unsigned port, unsigned dev, unsigned i, unsigned id) { (void)dev; (void)i; return port ? 0 : id == RETRO_DEVICE_ID_JOYPAD_MASK ? pad : pad >> id & 1; }
static bool env(unsigned c, void *x) {
  if (c == RETRO_ENVIRONMENT_SET_PIXEL_FORMAT || c == RETRO_ENVIRONMENT_GET_INPUT_BITMASKS) return true;
  if (c == RETRO_ENVIRONMENT_GET_CAN_DUPE) { *(bool *)x = true; return true; }
  if (c == RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY || c == RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY) { *(const char **)x = "/tmp"; return true; }
  if (c == RETRO_ENVIRONMENT_GET_VARIABLE) { struct retro_variable *v = x; if (strstr(v->key, "low_pass")) { v->value = "disabled"; return true; } if (strstr(v->key, "ladder")) { v->value = "disabled"; return true; } return false; }
  return false;
}
int main(int n, char **a) { /* game buttons frames picture-log sound-log */
  if (n < 6) return 2;
  static char rom[1 << 23]; FILE *f = fopen(a[1], "rb"), *s = fopen(a[2], "r"); if (!f || !s) return 2;
  struct retro_game_info g = {0}; g.path = a[1]; g.size = fread(rom, 1, sizeof rom, f); g.data = rom; int count = atoi(a[3]), at = 0, m = 0; (void)dummy;
  retro_set_environment(env); retro_set_video_refresh(video); retro_set_audio_sample(sample); retro_set_audio_sample_batch(batch); retro_set_input_poll(poll); retro_set_input_state(state);
  retro_init(); if (!retro_load_game(&g)) { puts("load failed"); return 1; }
  pic = fopen(a[4], "wb"); snd = fopen(a[5], "wb"); struct retro_system_av_info info; retro_get_system_av_info(&info); fprintf(stderr, "rate %f fps %f\n", info.timing.sample_rate, info.timing.fps);
  if (fscanf(s, "%d %i", &at, &m) != 2) at = 1 << 30;
  for (int i = 0; i < count; i++) {
    while (i >= at) { pad = m; if (fscanf(s, "%d %i", &at, &m) != 2) at = 1 << 30; }
    have = 0; retro_run(); b(snd, 'F'); d(snd, fmnow); d(snd, psgnow); d(snd, have); fwrite(pcm, 2, have, snd); fmnow = psgnow = 0;
  }
  fclose(pic); fclose(snd); return 0;
}
