// SPDX-License-Identifier: GPL-2.0-or-later
// Runs a Dreamcast program in Flycast and logs what it asks the graphics chip to draw.
// Recording: tap program keys.txt ticks out.log [every]. With "every", each so many pictures is drawn by Flycast too, for comparison.
// Live: tap program - 0 -. Each request on standard input is four numbers: buttons, stick x and y in two halves, triggers, ticks to run.
// Records follow as a letter, a length and that many bytes: X a texture, F a drawing list, S sound, V a picture, E the end of a live request.
// Live runs send the records of emit.hpp in place of F.
// keys.txt holds "tick buttons stickx sticky" lines, each lasting until the next.
#include "emit.hpp"
using u8 = uint8_t; using u32 = uint32_t;
// These follow Flycast's ta_ctx.h and rbi_tap.h.
struct Vertex { float x, y, z; u8 col[4], spc[4]; float u, v; u8 col1[4], spc1[4]; float u1, v1, nx, ny, nz; };
struct ModTriangle { float at[9]; };
struct TapMod { u32 pass, translucent, first, count, isp, clip; };
#include <libretro.h>
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GL/gl.h>
#include <dlfcn.h>
#include <unistd.h>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <cstring>
static FILE *out;
static u32 tick, pad, trig, drawn, every;
static int sx, sy;
static bool live;
static float rate = 44100;
static retro_hw_render_callback hw;
static const char *folder = ".";
static void put(char k, u32 n) { fputc(k, out); fwrite(&n, 4, 1, out); }
static void texture(u32 id, u32 w, u32 h, const void *p) { const u32 q[] = { id, w, h }; put('X', 12 + w * h * 4); fwrite(q, 4, 3, out); fwrite(p, 4, size_t(w) * h, out); }
static void draw(const TapFrame *f, const TapPoly *p, const Vertex *v, const TapMod *m, const ModTriangle *t, const u32 *fog) {
  drawn++;
  if (live) { // straight through the model recovery
    static Emit emit(out); static std::vector<recover::Vert> w; w.resize(f->verts); for (u32 i = 0; i < f->verts; i++) { w[i].x = v[i].x; w[i].y = v[i].y; w[i].z = v[i].z; memcpy(&w[i].col, v[i].col, 4); memcpy(&w[i].spc, v[i].spc, 4); w[i].u = v[i].u; w[i].v = v[i].v; }
    return emit.frame(drawn, *f, p, w.data(), fog);
  }
  put('F', 8 + sizeof *f + f->polys * sizeof *p + f->verts * 28 + f->mods * sizeof *m + f->tris * sizeof *t + 512);
  const u32 q[] = { tick, drawn }; fwrite(q, 4, 2, out); fwrite(f, sizeof *f, 1, out); fwrite(p, sizeof *p, f->polys, out);
  for (u32 i = 0; i < f->verts; i++) { fwrite(&v[i].x, 4, 3, out); fwrite(v[i].col, 1, 4, out); fwrite(v[i].spc, 1, 4, out); fwrite(&v[i].u, 4, 2, out); }
  fwrite(m, sizeof *m, f->mods, out); fwrite(t, sizeof *t, f->tris, out); fwrite(fog, 4, 128, out);
}
static void logger(retro_log_level l, const char *s, ...) { if (l < RETRO_LOG_WARN && !getenv("TAP_TALK")) return; va_list a; va_start(a, s); vfprintf(stderr, s, a); va_end(a); }
static uintptr_t fb() { return 0; }
static retro_proc_address_t proc(const char *n) { return (retro_proc_address_t)eglGetProcAddress(n); }
static EGLDisplay dpy; static EGLSurface surf;
static bool context(retro_hw_render_callback *c) {
  auto get = (PFNEGLGETPLATFORMDISPLAYEXTPROC)eglGetProcAddress("eglGetPlatformDisplayEXT");
  dpy = get(EGL_PLATFORM_SURFACELESS_MESA, EGL_DEFAULT_DISPLAY, nullptr);
  if (!eglInitialize(dpy, nullptr, nullptr) || !eglBindAPI(EGL_OPENGL_API)) return false;
  const EGLint a[] = { EGL_SURFACE_TYPE, EGL_PBUFFER_BIT, EGL_RENDERABLE_TYPE, EGL_OPENGL_BIT, EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8, EGL_ALPHA_SIZE, 8, EGL_DEPTH_SIZE, 24, EGL_STENCIL_SIZE, 8, EGL_NONE };
  EGLConfig cfg; EGLint n; if (!eglChooseConfig(dpy, a, &cfg, 1, &n) || !n) return false;
  const EGLint p[] = { EGL_WIDTH, 1280, EGL_HEIGHT, 960, EGL_NONE }; surf = eglCreatePbufferSurface(dpy, cfg, p);
  const EGLint v[] = { EGL_CONTEXT_MAJOR_VERSION, 3, EGL_CONTEXT_MINOR_VERSION, 3, EGL_CONTEXT_OPENGL_PROFILE_MASK, EGL_CONTEXT_OPENGL_CORE_PROFILE_BIT, EGL_NONE };
  const EGLContext x = eglCreateContext(dpy, cfg, EGL_NO_CONTEXT, v);
  if (x == EGL_NO_CONTEXT || !eglMakeCurrent(dpy, surf, surf, x)) return false;
  c->get_current_framebuffer = fb; c->get_proc_address = proc; hw = *c; return true;
}
static bool env(unsigned c, void *data) {
  switch (c) {
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: ((retro_log_callback *)data)->log = logger; return true;
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: return true;
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY: case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: *(const char **)data = folder; return true;
    case RETRO_ENVIRONMENT_GET_PREFERRED_HW_RENDER: *(unsigned *)data = RETRO_HW_CONTEXT_OPENGL_CORE; return true;
    case RETRO_ENVIRONMENT_SET_HW_RENDER: return context((retro_hw_render_callback *)data);
    case RETRO_ENVIRONMENT_GET_VARIABLE: {
      static const char *const set[][2] = { { "threaded_rendering", "disabled" }, { "internal_resolution", "640x480" }, { "hle_bios", "enabled" }, { "boot_to_bios", "disabled" }, { "alpha_sorting", "per-triangle (normal)" }, { "mipmapping", "disabled" }, { "anisotropic_filtering", "off" }, { "cable_type", "VGA" }, { "delay_frame_swapping", "disabled" }, { "gdrom_fast_loading", "enabled" } };
      auto *v = (retro_variable *)data; v->value = nullptr; const char *k = strchr(v->key, '_'); if (!k) return false;
      for (auto& s : set) if (!strcmp(k + 1, s[0])) v->value = s[1];
      return v->value != nullptr;
    }
    case RETRO_ENVIRONMENT_SET_SYSTEM_AV_INFO: rate = ((retro_system_av_info *)data)->timing.sample_rate; return true;
    case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool *)data = true; return true;
  }
  return false;
}
static void poll() {}
static int16_t input(unsigned p, unsigned d, unsigned i, unsigned id) {
  if (p) return 0;
  if (d == RETRO_DEVICE_ANALOG && i == RETRO_DEVICE_INDEX_ANALOG_LEFT && id < 2) return int16_t((id ? sy : sx) * 256);
  if (d == RETRO_DEVICE_ANALOG && i == RETRO_DEVICE_INDEX_ANALOG_BUTTON) return id == RETRO_DEVICE_ID_JOYPAD_L2 ? int16_t((trig & 255) * 128) : id == RETRO_DEVICE_ID_JOYPAD_R2 ? int16_t((trig >> 8 & 255) * 128) : 0;
  if (d == RETRO_DEVICE_JOYPAD) return id == RETRO_DEVICE_ID_JOYPAD_MASK ? int16_t(pad) : id < 16 ? pad >> id & 1 : 0;
  return 0;
}
static void video(const void *data, unsigned w, unsigned h, size_t) {
  static u32 last;
  if (live || !every || data != RETRO_HW_FRAME_BUFFER_VALID || drawn == last || drawn % every) return;
  last = drawn; put('V', 12 + w * h * 3); const u32 q[] = { drawn, w, h }; fwrite(q, 4, 3, out);
  u8 *b = (u8 *)malloc(w * h * 3); auto bind = (void (*)(unsigned, unsigned))eglGetProcAddress("glBindFramebuffer"); bind(0x8D40, 0);
  glPixelStorei(GL_PACK_ALIGNMENT, 1); glReadPixels(0, 0, w, h, GL_RGB, GL_UNSIGNED_BYTE, b);
  for (unsigned y = h; y--;) fwrite(b + y * w * 3, 3, w, out);
  free(b);
}
static size_t batch(const int16_t *a, size_t n) { if (n && out) { put('S', 4 + n * 4); fwrite(&rate, 4, 1, out); fwrite(a, 4, n, out); } return n; }
static void sample(int16_t l, int16_t r) { const int16_t a[] = { l, r }; batch(a, 1); }
int main(int argc, char **argv) {
  if (argc < 5) { fprintf(stderr, "Usage: tap program keys.txt ticks out.log [every]\n"); return 1; }
  live = !strcmp(argv[2], "-"); every = argc > 5 ? atoi(argv[5]) : 0;
  if (getenv("TAP_DATA")) folder = getenv("TAP_DATA");
  FILE *keys = live ? stdin : fopen(argv[2], "r");
  if (live) { const int fd = dup(1); dup2(2, 1); out = fdopen(fd, "wb"); } else out = fopen(argv[4], "wb");
  if (!keys || !out) return 2;
  if (!every) setenv("RBI_NOREND", "1", 1);
  char lib[4096]; const ssize_t n = readlink("/proc/self/exe", lib, sizeof lib - 32); if (n < 0) return 3;
  lib[n] = 0; strcpy(strrchr(lib, '/') + 1, "flycast_libretro.so");
  void *so = dlopen(getenv("TAP_CORE") ? getenv("TAP_CORE") : lib, RTLD_NOW); if (!so) { fprintf(stderr, "%s\n", dlerror()); return 4; }
#define CORE(name) auto name = (decltype(&::name))dlsym(so, #name); if (!name) return 5
  CORE(retro_set_environment); CORE(retro_set_input_poll); CORE(retro_set_input_state); CORE(retro_set_video_refresh); CORE(retro_set_audio_sample); CORE(retro_set_audio_sample_batch);
  CORE(retro_init); CORE(retro_load_game); CORE(retro_get_system_av_info); CORE(retro_run); CORE(retro_set_controller_port_device);
  *(void **)dlsym(so, "rbi_texture") = (void *)texture; *(void **)dlsym(so, "rbi_draw") = (void *)draw;
  retro_set_environment(env); retro_set_input_poll(poll); retro_set_input_state(input); retro_set_video_refresh(video); retro_set_audio_sample(sample); retro_set_audio_sample_batch(batch);
  retro_init(); retro_game_info g{}; g.path = argv[1]; if (!retro_load_game(&g)) { fprintf(stderr, "The program did not load\n"); return 6; }
  hw.context_reset(); retro_set_controller_port_device(0, RETRO_DEVICE_JOYPAD);
  retro_system_av_info av; retro_get_system_av_info(&av); rate = av.timing.sample_rate; fprintf(stderr, "%.3f fps %.0f Hz\n", av.timing.fps, rate);
  for (u32 q[4]; live;) {
    if (fread(q, 4, 4, keys) != 4) _exit(0);
    pad = q[0]; sx = int16_t(q[1]); sy = int16_t(q[1] >> 16); trig = q[2];
    for (u32 k = q[3] > 60 ? 60 : q[3]; k--; tick++) retro_run();
    put('E', 4); fwrite(&tick, 4, 1, out); if (fflush(out)) _exit(0);
  }
  u32 at, b; const u32 end = atoi(argv[3]); int x, y; bool more = fscanf(keys, "%u %u %d %d", &at, &b, &x, &y) == 4;
  for (tick = 0; tick < end; tick++) { while (more && at <= tick) { pad = b; sx = x; sy = y; more = fscanf(keys, "%u %u %d %d", &at, &b, &x, &y) == 4; } retro_run(); }
  fclose(out); fprintf(stderr, "%u drawing lists in %u ticks\n", drawn, tick); _exit(0);
}
