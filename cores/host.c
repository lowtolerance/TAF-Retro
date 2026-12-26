/* A libretro front end small enough to live inside the core's own WebAssembly file. JavaScript sees
   plain numbers and memory: load a game, run a frame, read the picture and the sound. */
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <libretro.h>

#define OUT(name) __attribute__((export_name(#name)))
#define SOUND 16384 /* stereo frames */
#define OPTIONS 32

static struct { char key[64], value[64]; } options[OPTIONS];
static int option_count; static bool options_changed;
static const uint8_t *picture; static unsigned width, height, pitch;
static int format = RETRO_PIXEL_FORMAT_0RGB1555, fresh;
static int16_t sound[SOUND * 2]; static unsigned sounds;
static unsigned pads[2];
static struct retro_system_av_info av;
#ifdef RETRO_ENVIRONMENT_GET_GAME_INFO_EXT
static struct retro_game_info_ext extra; static char stem[64];
#endif

static void quiet(enum retro_log_level level, const char *format, ...) { (void)level; (void)format; } /* some cores log without asking first */
static bool environment(unsigned command, void *data) {
  switch (command) {
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: ((struct retro_log_callback *)data)->log = quiet; return true;
    case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool *)data = true; return true;
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: format = *(enum retro_pixel_format *)data; return format == RETRO_PIXEL_FORMAT_RGB565;
    case RETRO_ENVIRONMENT_GET_INPUT_BITMASKS: return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE: *(bool *)data = options_changed; options_changed = false; return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: {
      struct retro_variable *v = data;
      for (int i = 0; i < option_count; i++) if (!strcmp(options[i].key, v->key)) { v->value = options[i].value; return true; }
      v->value = NULL; return false;
    }
#ifdef RETRO_ENVIRONMENT_GET_GAME_INFO_EXT
    case RETRO_ENVIRONMENT_GET_GAME_INFO_EXT: if (!extra.data) return false; *(const struct retro_game_info_ext **)data = &extra; return true;
#endif
    case RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO: av = *(struct retro_system_av_info *)data; return true;
    case RETRO_ENVIRONMENT_SET_GEOMETRY: av.geometry = *(struct retro_game_geometry *)data; return true;
    default: return false;
  }
}
static void video(const void *data, unsigned w, unsigned h, size_t p) { if (data) { picture = data; width = w; height = h; pitch = p; fresh = 1; } }
/* A Genesis makes 223,721 samples a second. Average those down to something a sound card would take. */
static unsigned thin = 1, thinned; static int left, right;
static size_t samples(const int16_t *data, size_t n) {
  for (size_t i = 0; i < n && sounds < SOUND; i++) {
    left += data[i * 2]; right += data[i * 2 + 1];
    if (++thinned < thin) continue;
    sound[sounds * 2] = left / (int)thin; sound[sounds++ * 2 + 1] = right / (int)thin; left = right = thinned = 0;
  }
  return n;
}
static void sample(int16_t l, int16_t r) { int16_t both[2] = { l, r }; samples(both, 1); }
static void poll(void) {}
static int16_t input(unsigned port, unsigned device, unsigned index, unsigned id) {
  if (port > 1 || index || (device & RETRO_DEVICE_MASK) != RETRO_DEVICE_JOYPAD) return 0;
  return id == RETRO_DEVICE_ID_JOYPAD_MASK ? (int16_t)pads[port] : pads[port] >> id & 1;
}

OUT(alloc) void *host_alloc(unsigned n) { return malloc(n); }
OUT(release) void host_release(void *p) { free(p); }
OUT(option) void host_option(const char *key, const char *value) {
  int i = 0; while (i < option_count && strcmp(options[i].key, key)) i++;
  if (i == OPTIONS) return;
  if (i == option_count) option_count++;
  strncpy(options[i].key, key, 63); strncpy(options[i].value, value, 63); options_changed = true;
}
/* The game's bytes must stay allocated while it runs: some cores play straight out of them. */
OUT(load) int host_load(const char *name, const void *data, unsigned size) {
#ifdef RETRO_ENVIRONMENT_GET_GAME_INFO_EXT
  const char *dot = strrchr(name, '.'); size_t long_ = dot ? (size_t)(dot - name) : strlen(name);
  memcpy(stem, name, long_ < 63 ? long_ : 63);
  extra.full_path = name; extra.dir = "."; extra.name = stem; extra.ext = dot ? dot + 1 : ""; extra.data = data; extra.size = size; extra.persistent_data = true;
#endif
  retro_set_environment(environment); retro_init();
  retro_set_video_refresh(video); retro_set_audio_sample(sample); retro_set_audio_sample_batch(samples);
  retro_set_input_poll(poll); retro_set_input_state(input);
  struct retro_game_info game = { name, data, size, NULL };
  if (!retro_load_game(&game)) return 0;
  retro_get_system_av_info(&av);
  while (av.timing.sample_rate / thin > 66000) thin++;
  retro_set_controller_port_device(0, RETRO_DEVICE_JOYPAD); retro_set_controller_port_device(1, RETRO_DEVICE_JOYPAD);
  return format == RETRO_PIXEL_FORMAT_RGB565;
}
OUT(run) int host_run(unsigned one, unsigned two) { pads[0] = one; pads[1] = two; sounds = 0; fresh = 0; retro_run(); return fresh; }
OUT(reset) void host_reset(void) { retro_reset(); }
OUT(picture) const void *host_picture(void) { return picture; }
OUT(width) unsigned host_width(void) { return width; }
OUT(height) unsigned host_height(void) { return height; }
OUT(pitch) unsigned host_pitch(void) { return pitch; }
OUT(sound) const void *host_sound(void) { return sound; }
OUT(sounds) unsigned host_sounds(void) { return sounds; }
OUT(fps) double host_fps(void) { return av.timing.fps; }
OUT(rate) double host_rate(void) { return av.timing.sample_rate / thin; }
OUT(state_size) unsigned host_state_size(void) { return retro_serialize_size(); }
OUT(state_save) int host_state_save(void *to, unsigned n) { return retro_serialize(to, n); }
OUT(state_load) int host_state_load(const void *from, unsigned n) { return retro_unserialize(from, n); }
OUT(ram) void *host_memory(unsigned id) { return retro_get_memory_data(id); }
OUT(ram_size) unsigned host_memory_size(unsigned id) { return retro_get_memory_size(id); }
