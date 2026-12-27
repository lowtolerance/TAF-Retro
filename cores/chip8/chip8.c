/* CHIP-8, SUPER-CHIP and XO-CHIP as a libretro core. Behavior follows Octo, whose games disagree about
   small details, so each of those is an option. The second port is the sixteen-key pad, one bit a key. */
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <libretro.h>

enum { W = 128, H = 64, RATE = 44100, PER_FRAME = RATE / 60 };
static struct {
  uint8_t mem[65536], v[16], delay, sound, plane, hires, waiting, wait_for, pitch, pattern[16], over, pixels[W * H];
  uint16_t pc, i, sp, stack[64], keys, before; uint32_t seed; double phase;
} m;
static uint8_t flags[16]; /* the SUPER-CHIP's few bytes of permanent memory */
static uint8_t rom[65536 - 512]; static size_t rom_size;
static uint16_t picture[W * H], colors[4];
/* Presentation hints stay outside the snapshot. A bit means the plane may
   contain lit pixels, never that the plane must contain them. */
static unsigned used_planes;
static bool repaint;
static struct { int rate; bool shift, keep_i, clip, vblank, logic, jump, order; } o;
static retro_environment_t env; static retro_video_refresh_t video; static retro_audio_sample_batch_t audio; static retro_input_poll_t poll; static retro_input_state_t input;

static const uint8_t SMALL[80] = { 0xF0,0x90,0x90,0x90,0xF0, 0x20,0x60,0x20,0x20,0x70, 0xF0,0x10,0xF0,0x80,0xF0, 0xF0,0x10,0xF0,0x10,0xF0, 0x90,0x90,0xF0,0x10,0x10, 0xF0,0x80,0xF0,0x10,0xF0, 0xF0,0x80,0xF0,0x90,0xF0, 0xF0,0x10,0x20,0x40,0x40,
  0xF0,0x90,0xF0,0x90,0xF0, 0xF0,0x90,0xF0,0x10,0xF0, 0xF0,0x90,0xF0,0x90,0x90, 0xE0,0x90,0xE0,0x90,0xE0, 0xF0,0x80,0x80,0x80,0xF0, 0xE0,0x90,0x90,0x90,0xE0, 0xF0,0x80,0xF0,0x80,0xF0, 0xF0,0x80,0xF0,0x80,0x80 };
static const uint8_t LARGE[160] = { 0xFF,0xFF,0xC3,0xC3,0xC3,0xC3,0xC3,0xC3,0xFF,0xFF, 0x18,0x78,0x78,0x18,0x18,0x18,0x18,0x18,0xFF,0xFF, 0xFF,0xFF,0x03,0x03,0xFF,0xFF,0xC0,0xC0,0xFF,0xFF, 0xFF,0xFF,0x03,0x03,0xFF,0xFF,0x03,0x03,0xFF,0xFF,
  0xC3,0xC3,0xC3,0xC3,0xFF,0xFF,0x03,0x03,0x03,0x03, 0xFF,0xFF,0xC0,0xC0,0xFF,0xFF,0x03,0x03,0xFF,0xFF, 0xFF,0xFF,0xC0,0xC0,0xFF,0xFF,0xC3,0xC3,0xFF,0xFF, 0xFF,0xFF,0x03,0x03,0x06,0x0C,0x18,0x18,0x18,0x18,
  0xFF,0xFF,0xC3,0xC3,0xFF,0xFF,0xC3,0xC3,0xFF,0xFF, 0xFF,0xFF,0xC3,0xC3,0xFF,0xFF,0x03,0x03,0xFF,0xFF, 0x7E,0xFF,0xC3,0xC3,0xC3,0xFF,0xFF,0xC3,0xC3,0xC3, 0xFC,0xFC,0xC3,0xC3,0xFC,0xFC,0xC3,0xC3,0xFC,0xFC,
  0x3C,0xFF,0xC3,0xC0,0xC0,0xC0,0xC0,0xC3,0xFF,0x3C, 0xFC,0xFE,0xC3,0xC3,0xC3,0xC3,0xC3,0xC3,0xFE,0xFC, 0xFF,0xFF,0xC0,0xC0,0xFF,0xFF,0xC0,0xC0,0xFF,0xFF, 0xFF,0xFF,0xC0,0xC0,0xFF,0xFF,0xC0,0xC0,0xC0,0xC0 };

static const char *setting(const char *key) { struct retro_variable v = { key, NULL }; return env(RETRO_ENVIRONMENT_GET_VARIABLE, &v) ? v.value : NULL; }
static bool on(const char *key) { const char *v = setting(key); return v && !strcmp(v, "true"); }
static uint16_t color(const char *key, uint32_t other) {
  const char *v = setting(key); uint32_t c = v && v[0] == '#' && strlen(v) == 7 ? strtoul(v + 1, NULL, 16) : other;
  return (c >> 8 & 0xF800) | (c >> 5 & 0x07E0) | (c >> 3 & 0x1F);
}
static void settings(void) {
  repaint = true;
  const char *rate = setting("chip8_tickrate"); o.rate = rate ? atoi(rate) : 20; if (o.rate < 1) o.rate = 1; if (o.rate > 200000) o.rate = 200000;
  o.shift = on("chip8_shiftQuirks"); o.keep_i = on("chip8_loadStoreQuirks"); o.clip = on("chip8_clipQuirks"); o.vblank = on("chip8_vBlankQuirks");
  o.logic = on("chip8_logicQuirks"); o.jump = on("chip8_jumpQuirks"); o.order = on("chip8_vfOrderQuirks");
  colors[0] = color("chip8_backgroundColor", 0x101820); colors[1] = color("chip8_fillColor", 0x9CF0B0); colors[2] = color("chip8_fillColor2", 0xFF6A5A); colors[3] = color("chip8_blendColor", 0xFFE08A);
}

static void clear(void) {
  if (!(used_planes & m.plane)) return;
  for (int i = 0; i < W * H; i++) m.pixels[i] &= ~m.plane;
  used_planes &= ~m.plane;
  repaint = true;
}
static void scroll(int dx, int dy) { /* in the pixels of the current mode */
  if (!(used_planes & m.plane)) return;
  repaint = true;
  int w = m.hires ? 128 : 64, h = m.hires ? 64 : 32; uint8_t old[W * H]; memcpy(old, m.pixels, sizeof old);
  for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
    int fx = x - dx, fy = y - dy; uint8_t moved = fx >= 0 && fx < w && fy >= 0 && fy < h ? old[fy * W + fx] : 0;
    m.pixels[y * W + x] = (old[y * W + x] & ~m.plane) | (moved & m.plane);
  }
}
static void mode(int hires) { used_planes = 0; repaint = true; m.hires = hires; memset(m.pixels, 0, sizeof m.pixels); }
static void draw(int x, int y, int n) {
  used_planes |= m.plane; repaint = true;
  int w = m.hires ? 128 : 64, h = m.hires ? 64 : 32, wide = n ? 8 : 16, tall = n ? n : 16; uint16_t at = m.i; uint8_t hit = 0;
  x &= w - 1; y &= h - 1;
  for (int p = 1; p < 4; p <<= 1) if (m.plane & p) for (int j = 0; j < tall; j++) {
    unsigned row = wide == 8 ? m.mem[at] << 8 : m.mem[at] << 8 | m.mem[(uint16_t)(at + 1)]; at += wide / 8;
    for (int i = 0; i < wide; i++) if (row << i & 0x8000) {
      int px = x + i, py = y + j;
      if (px >= w || py >= h) { if (o.clip) continue; px &= w - 1; py &= h - 1; }
      uint8_t *to = &m.pixels[py * W + px]; if (*to & p) hit = 1; *to ^= p;
    }
  }
  m.v[15] = hit;
}
static void skip(void) { m.pc += m.mem[m.pc] == 0xF0 && m.mem[(uint16_t)(m.pc + 1)] == 0 ? 4 : 2; }
static void result(int x, int value, int flag) { m.v[x] = value; m.v[15] = flag; if (o.order) m.v[x] = value; }

static void step(void) {
  uint8_t hi = m.mem[m.pc], lo = m.mem[(uint16_t)(m.pc + 1)]; m.pc += 2;
  int x = hi & 15, y = lo >> 4, n = lo & 15, nnn = x << 8 | lo; uint8_t *v = m.v;
  switch (hi >> 4) {
    case 0:
      if (hi) break;
      if (y == 0xC) scroll(0, n); else if (y == 0xD) scroll(0, -n);
      else switch (lo) {
        case 0xE0: clear(); break;
        case 0xEE: m.sp = (m.sp - 1) & 63; m.pc = m.stack[m.sp]; break;
        case 0xFB: scroll(4, 0); break; case 0xFC: scroll(-4, 0); break;
        case 0xFD: m.over = 1; break; case 0xFE: mode(0); break; case 0xFF: mode(1); break;
      }
      break;
    case 1: m.pc = nnn; break;
    case 2: m.stack[m.sp] = m.pc; m.sp = (m.sp + 1) & 63; m.pc = nnn; break;
    case 3: if (v[x] == lo) skip(); break;
    case 4: if (v[x] != lo) skip(); break;
    case 5:
      if (n == 0) { if (v[x] == v[y]) skip(); }
      else if (n == 2 || n == 3) { int d = x <= y ? 1 : -1, c = abs(x - y); for (int k = 0; k <= c; k++) { uint8_t *a = &m.mem[(uint16_t)(m.i + k)]; if (n == 2) *a = v[x + k * d]; else v[x + k * d] = *a; } }
      break;
    case 6: v[x] = lo; break;
    case 7: v[x] += lo; break;
    case 8: {
      int a = v[x], b = v[y], s = o.shift ? a : b;
      switch (n) {
        case 0: v[x] = b; break;
        case 1: v[x] |= b; if (o.logic) v[15] = 0; break;
        case 2: v[x] &= b; if (o.logic) v[15] = 0; break;
        case 3: v[x] ^= b; if (o.logic) v[15] = 0; break;
        case 4: result(x, a + b, a + b > 255); break;
        case 5: result(x, a - b, a >= b); break;
        case 6: result(x, s >> 1, s & 1); break;
        case 7: result(x, b - a, b >= a); break;
        case 14: result(x, s << 1, s >> 7); break;
      }
      break;
    }
    case 9: if (v[x] != v[y]) skip(); break;
    case 10: m.i = nnn; break;
    case 11: m.pc = nnn + (o.jump ? v[x] : v[0]); break;
    case 12: m.seed ^= m.seed << 13; m.seed ^= m.seed >> 17; m.seed ^= m.seed << 5; v[x] = m.seed >> 11 & lo; break;
    case 13: draw(v[x], v[y], n); break;
    case 14: if (lo == 0x9E) { if (m.keys >> (v[x] & 15) & 1) skip(); } else if (lo == 0xA1) { if (!(m.keys >> (v[x] & 15) & 1)) skip(); } break;
    case 15: switch (lo) {
      case 0x00: if (!x) { m.i = m.mem[m.pc] << 8 | m.mem[(uint16_t)(m.pc + 1)]; m.pc += 2; } break;
      case 0x01: m.plane = x & 3; break;
      case 0x02: for (int k = 0; k < 16; k++) m.pattern[k] = m.mem[(uint16_t)(m.i + k)]; break;
      case 0x07: v[x] = m.delay; break;
      case 0x0A: m.waiting = 1; m.wait_for = x; break;
      case 0x15: m.delay = v[x]; break;
      case 0x18: m.sound = v[x]; break;
      case 0x1E: m.i += v[x]; break;
      case 0x29: m.i = (v[x] & 15) * 5; break;
      case 0x30: m.i = 80 + (v[x] & 15) * 10; break;
      case 0x33: m.mem[m.i] = v[x] / 100; m.mem[(uint16_t)(m.i + 1)] = v[x] / 10 % 10; m.mem[(uint16_t)(m.i + 2)] = v[x] % 10; break;
      case 0x3A: m.pitch = v[x]; break;
      case 0x55: for (int k = 0; k <= x; k++) m.mem[(uint16_t)(m.i + k)] = v[k]; if (!o.keep_i) m.i += x + 1; break;
      case 0x65: for (int k = 0; k <= x; k++) v[k] = m.mem[(uint16_t)(m.i + k)]; if (!o.keep_i) m.i += x + 1; break;
      case 0x75: memcpy(flags, v, x + 1); break;
      case 0x85: memcpy(v, flags, x + 1); break;
    } break;
  }
}

void retro_reset(void) {
  used_planes = 0; repaint = true;
  memset(&m, 0, sizeof m); memcpy(m.mem, SMALL, 80); memcpy(m.mem + 80, LARGE, 160); memcpy(m.mem + 512, rom, rom_size);
  m.pc = 512; m.plane = 1; m.pitch = 64; m.seed = 0x2545F491; memset(m.pattern, 0xF0, 16);
}
void retro_run(void) {
  bool changed = false; env(RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE, &changed); if (changed) settings();
  poll();
  /* Octo's games mostly steer with 5 7 8 9 and act with 6. The pad presses those, the second port any key. */
  static const struct { uint8_t button, key; } PAD[] = { { RETRO_DEVICE_ID_JOYPAD_UP, 5 }, { RETRO_DEVICE_ID_JOYPAD_DOWN, 8 }, { RETRO_DEVICE_ID_JOYPAD_LEFT, 7 }, { RETRO_DEVICE_ID_JOYPAD_RIGHT, 9 },
    { RETRO_DEVICE_ID_JOYPAD_A, 6 }, { RETRO_DEVICE_ID_JOYPAD_B, 4 }, { RETRO_DEVICE_ID_JOYPAD_START, 15 }, { RETRO_DEVICE_ID_JOYPAD_SELECT, 0 } };
  unsigned pad = input(0, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_MASK); m.before = m.keys; m.keys = input(1, RETRO_DEVICE_JOYPAD, 0, RETRO_DEVICE_ID_JOYPAD_MASK);
  for (unsigned k = 0; k < sizeof PAD / sizeof *PAD; k++) if (pad >> PAD[k].button & 1) m.keys |= 1 << PAD[k].key;
  m.seed += pad + 1; if (!m.seed) m.seed = 1;
  if (m.waiting) { unsigned up = m.before & ~m.keys; if (up) { m.v[m.wait_for] = __builtin_ctz(up); m.waiting = 0; } } /* answered when a key comes up */
  for (int k = 0; k < o.rate && !m.waiting && !m.over; k++) { if (o.vblank && k && m.mem[m.pc] >> 4 == 13) break; step(); }
  if (m.delay) m.delay--;

  int16_t out[PER_FRAME * 2];
  if (!m.sound) {
    memset(out, 0, sizeof out);
    m.phase = 0;
  } else {
    double speed = 4000 * __builtin_exp2((m.pitch - 64) / 48.0) / RATE;
    for (int k = 0; k < PER_FRAME; k++) {
      int bit = (int)m.phase & 127, level = m.pattern[bit >> 3] >> (7 - (bit & 7)) & 1 ? 5000 : -5000;
      out[k * 2] = out[k * 2 + 1] = level; m.phase += speed; if (m.phase >= 128) m.phase -= 128;
    }
    m.sound--;
  }
  audio(out, PER_FRAME);
  if (repaint) {
    int s = m.hires ? 0 : 1;
    for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) picture[y * W + x] = colors[m.pixels[(y >> s) * W + (x >> s)] & 3];
    repaint = false;
  }
  video(picture, W, H, W * 2);
}
bool retro_load_game(const struct retro_game_info *g) {
  if (!g || !g->data || g->size < 2 || g->size > sizeof rom) return false;
  enum retro_pixel_format f = RETRO_PIXEL_FORMAT_RGB565; env(RETRO_ENVIRONMENT_SET_PIXEL_FORMAT, &f);
  memcpy(rom, g->data, rom_size = g->size); settings(); retro_reset(); return true;
}
void retro_get_system_av_info(struct retro_system_av_info *i) { memset(i, 0, sizeof *i); i->geometry = (struct retro_game_geometry){ W, H, W, H, 2 }; i->timing.fps = 60; i->timing.sample_rate = RATE; }
size_t retro_serialize_size(void) { return sizeof m; }
bool retro_serialize(void *to, size_t n) { if (n < sizeof m) return false; memcpy(to, &m, sizeof m); return true; }
bool retro_unserialize(const void *from, size_t n) { if (n != sizeof m) return false; memcpy(&m, from, sizeof m); used_planes = 3; repaint = true; m.sp &= 63; m.wait_for &= 15; return true; }
void *retro_get_memory_data(unsigned id) { return id == RETRO_MEMORY_SAVE_RAM ? flags : NULL; }
size_t retro_get_memory_size(unsigned id) { return id == RETRO_MEMORY_SAVE_RAM ? sizeof flags : 0; }
void retro_set_environment(retro_environment_t f) { env = f; } void retro_set_video_refresh(retro_video_refresh_t f) { video = f; }
void retro_set_audio_sample(retro_audio_sample_t f) { (void)f; } void retro_set_audio_sample_batch(retro_audio_sample_batch_t f) { audio = f; }
void retro_set_input_poll(retro_input_poll_t f) { poll = f; } void retro_set_input_state(retro_input_state_t f) { input = f; }
void retro_init(void) {} void retro_set_controller_port_device(unsigned p, unsigned d) { (void)p; (void)d; }
