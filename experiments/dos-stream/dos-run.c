/* SPDX-License-Identifier: GPL-2.0-or-later */
/* Runs the tapped core: dos-run core.so game.conf keys.txt seconds. keys.txt lines: milliseconds key 1|0 */
#include <dlfcn.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <libretro.h>
static retro_keyboard_event_t key; static double fps = 60;
static void logs(enum retro_log_level l, const char *f, ...) { if (l < RETRO_LOG_WARN) return; va_list a; va_start(a, f); vfprintf(stderr, f, a); va_end(a); }
static bool env(unsigned c, void *x) {
  switch (c) {
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: return true;
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: ((struct retro_log_callback *)x)->log = logs; return true;
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY: case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: *(const char **)x = "/tmp"; return true;
    case RETRO_ENVIRONMENT_SET_KEYBOARD_CALLBACK: key = ((struct retro_keyboard_callback *)x)->callback; return true;
    case RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO: fps = ((struct retro_system_av_info *)x)->timing.fps; return true;
    case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool *)x = true; return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: { struct retro_variable *v = x; v->value = !strcmp(v->key, "dosbox_svn_use_options") ? "false" : !strcmp(v->key, "dosbox_svn_core_timing") ? "external" : NULL; return v->value != NULL; }
  }
  return false;
}
static void video(const void *a, unsigned b, unsigned c, size_t d) { (void)a; (void)b; (void)c; (void)d; }
static void sample(int16_t a, int16_t b) { (void)a; (void)b; }
static size_t batch(const int16_t *a, size_t n) { (void)a; return n; }
static void poll(void) {}
static int16_t state(unsigned a, unsigned b, unsigned c, unsigned d) { (void)a; (void)b; (void)c; (void)d; return 0; }
#define F(n) __typeof__(n) *p_##n = dlsym(h, #n)
int main(int n, char **a) {
  void *h = dlopen(a[1], RTLD_NOW); if (n < 5 || !h) { puts(dlerror()); return 2; }
  F(retro_set_environment); F(retro_set_video_refresh); F(retro_set_audio_sample); F(retro_set_audio_sample_batch); F(retro_set_input_poll); F(retro_set_input_state); F(retro_init); F(retro_load_game); F(retro_run); F(retro_set_controller_port_device);
  FILE *k = fopen(a[3], "r"); static volatile double t, end; static double at = 1e9; end = atof(a[4]) * 1000; int code = 0, down = 0;
  p_retro_set_environment(env); p_retro_set_video_refresh(video); p_retro_set_audio_sample(sample); p_retro_set_audio_sample_batch(batch); p_retro_set_input_poll(poll); p_retro_set_input_state(state);
  p_retro_init(); struct retro_game_info g = {0}; g.path = a[2]; if (!p_retro_load_game(&g)) return 1;
  p_retro_set_controller_port_device(0, RETRO_DEVICE_KEYBOARD);
  if (k && fscanf(k, "%lf %d %d", &at, &code, &down) != 3) at = 1e9;
  while (t < end) { while (t >= at) { if (key) key(down, code, 0, 0); if (fscanf(k, "%lf %d %d", &at, &code, &down) != 3) at = 1e9; } p_retro_run(); t += 1000 / (fps > 20 && fps < 200 ? fps : 70); }
  fflush(NULL); _Exit(0);
}
