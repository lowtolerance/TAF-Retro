/* LakeSnes as a libretro core. It draws twice the width and height, for its high resolution modes. Half of that is plenty here. */
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <libretro.h>
#include "snes.h"

enum { RATE = 44100 };
static Snes *snes; static uint32_t big[512 * 480]; static uint16_t picture[256 * 240]; static int16_t sound[(RATE / 50 + 1) * 2];
static retro_environment_t env; static retro_video_refresh_t video; static retro_audio_sample_batch_t audio; static retro_input_poll_t poll; static retro_input_state_t input;

void retro_run(void) {
  poll();
  for (int p = 0; p < 2; p++) { unsigned b = input(p, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_MASK); for (int k = 0; k < 12; k++) snes_setButtonState(snes, p + 1, k, b >> k & 1); }
  snes_runFrame(snes);
  int n = RATE / (snes->palTiming ? 50 : 60);
  snes_setSamples(snes, sound, n); audio(sound, n);
  snes_setPixels(snes, (uint8_t *)big);
  for (int y = 0; y < 240; y++) for (int x = 0; x < 256; x++) {
    uint32_t a = big[y * 1024 + x * 2], b = big[y * 1024 + x * 2 + 1], c = ((a & 0xFEFEFE) >> 1) + ((b & 0xFEFEFE) >> 1) + (a & b & 0x010101);
    picture[y * 256 + x] = (c >> 8 & 0xF800) | (c >> 5 & 0x07E0) | (c >> 3 & 0x1F);
  }
  video(picture, 256, 240, 512);
}
bool retro_load_game(const struct retro_game_info *g) {
  enum retro_pixel_format f = RETRO_PIXEL_FORMAT_RGB565; env(RETRO_ENVIRONMENT_SET_PIXEL_FORMAT, &f);
  if (!g || !g->data || !snes_loadRom(snes, g->data, g->size)) return false;
  snes_setPixelFormat(snes, pixelFormatXRGB); return true;
}
void retro_init(void) { snes = snes_init(); }
void retro_reset(void) { snes_reset(snes, false); }
void retro_get_system_av_info(struct retro_system_av_info *i) { memset(i, 0, sizeof *i); i->geometry = (struct retro_game_geometry){ 256, 240, 256, 240, 4.0f / 3 }; i->timing.fps = snes->palTiming ? 50 : 60; i->timing.sample_rate = RATE; }
size_t retro_serialize_size(void) { return snes_saveState(snes, NULL); }
bool retro_serialize(void *to, size_t n) { return snes_saveState(snes, to) <= (int)n; }
bool retro_unserialize(const void *from, size_t n) { return snes_loadState(snes, (uint8_t *)from, n); }
void *retro_get_memory_data(unsigned id) { return id == RETRO_MEMORY_SAVE_RAM && snes->cart->ramSize ? snes->cart->ram : NULL; }
size_t retro_get_memory_size(unsigned id) { return id == RETRO_MEMORY_SAVE_RAM ? snes->cart->ramSize : 0; }
void retro_set_environment(retro_environment_t f) { env = f; } void retro_set_video_refresh(retro_video_refresh_t f) { video = f; }
void retro_set_audio_sample(retro_audio_sample_t f) { (void)f; } void retro_set_audio_sample_batch(retro_audio_sample_batch_t f) { audio = f; }
void retro_set_input_poll(retro_input_poll_t f) { poll = f; } void retro_set_input_state(retro_input_state_t f) { input = f; }
void retro_set_controller_port_device(unsigned p, unsigned d) { (void)p; (void)d; }
