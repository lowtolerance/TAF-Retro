// SPDX-License-Identifier: GPL-2.0-or-later
// Runs an Amiga program in vAmiga and logs what its chips are asked to do. Usage: tap rom ext disk keys.txt frames out.log [chip KB] [slow KB]
// TAP_FROM in the environment leaves out pictures before that frame.
// keys.txt holds "frame buttons" lines: 1 up, 2 down, 4 left, 8 right, 16 fire, 32 left mouse, 64 space. Each lasts until the next.
// Build it without access control, since it reads the chips' private state.
#include "vaconfig.h"
#include "VAmiga.h"
#include "Amiga.h"
#include "Emulator.h"
#include "tap.h"
#include <cstdio>
#include <cstring>
#include <map>
#include <atomic>
#include <vector>
using namespace vamiga;
static FILE *out; static std::vector<u8> buf; static u8 *seen; static isize chip; static std::map<long, int> keys; static long frame, last; static long from = getenv("TAP_FROM") ? atol(getenv("TAP_FROM")) : 0; static std::atomic<bool> done{false}; static int pad;
static void w(const void *p, size_t n) { buf.insert(buf.end(), (const u8 *)p, (const u8 *)p + n); }
template <class T> static void n(T v) { w(&v, sizeof v); }
static void put(char k) { if (done) { buf.clear(); return; } u32 s = (u32)buf.size(); fputc(k, out); fwrite(&s, 4, 1, out); fwrite(buf.data(), 1, s, out); buf.clear(); }
// Log every byte of main memory that changed since the log last knew it.
static void memory(Amiga &a) {
  u8 *m = a.mem.chip; isize now = a.mem.getConfig().chipSize; if (!seen || now != chip) { u8 *s = (u8 *)calloc(1, now); if (seen) memcpy(s, seen, std::min(now, chip)); free(seen); seen = s; chip = now; }
  for (isize p = 0; p < chip; p += 1024) {
    if (!memcmp(m + p, seen + p, 1024)) continue;
    for (isize i = p; i < p + 1024;) { if (m[i] == seen[i]) { i++; continue; } isize e = i + 1, l = e; while (l < p + 1024 && l < e + 6) { if (m[l] != seen[l]) e = l + 1; l++; } n((u32)i); w(m + i, e - i); put('M'); memcpy(seen + i, m + i, e - i); i = e; }
  }
}
static void place(Amiga &a) { n((u16)frame); n((u16)a.agnus.pos.v); n((u16)a.agnus.pos.h); }
void tap_blit(Blitter &b) {
  Amiga &a = b.amiga; memory(a); u32 k = a.agnus.ptrMask;
  place(a); n(b.bltcon0); n(b.bltcon1); n(b.bltafwm); n(b.bltalwm); n(b.anew); n(b.bnew); n(b.chold); n((u16)b.bltsizeH); n((u16)b.bltsizeV); n((i16)b.bltamod); n((i16)b.bltbmod); n((i16)b.bltcmod); n((i16)b.bltdmod); n(b.bltapt & k); n(b.bltbpt & k); n(b.bltcpt & k); n(b.bltdpt & k); n(b.bhold); put('B');
}
struct Plane { u32 at; std::vector<u16> v; bool broken; }; static Plane planes[8]; static long first[2] = { -1, -1 }, drawn[2]; static std::vector<u16> control;
void tap_fetch(int p, unsigned at, unsigned short v) { auto &q = planes[p]; if (q.v.empty()) q.at = at; else if (at != q.at + q.v.size() * 2) q.broken = true; q.v.push_back(v); }
void tap_draw(int k, long x) { for (int i = 0; i < 2; i++) if (k != 1 - i) { if (first[i] < 0) first[i] = x; drawn[i]++; } }
void tap_control(Denise &d) { control.clear(); for (isize i = d.conChanges.begin(); i != d.conChanges.end(); i++) { control.push_back((u16)d.conChanges.keys[i]); control.push_back((u16)(int)d.conChanges.elements[i].reg); control.push_back(d.conChanges.elements[i].value); } }
static std::vector<u16> loads; void tap_sprite(int i, long x, bool two, unsigned short a, unsigned short b) { bool was = a | b; for (size_t k = 0; k < loads.size(); k += 4) was |= (loads[k] & 7) == i; if (was) for (u16 v : { (u16)(i | two << 3), (u16)x, a, b }) loads.push_back(v); }
void tap_line(Denise &d, long y) {
  Amiga &a = d.amiga; memory(a);
  static u16 known[32]; u16 now[32]; for (int i = 0; i < 32; i++) { auto c = d.pixelEngine.color[i]; now[i] = (u16)((c.r >> 4) << 8 | (c.g >> 4) << 4 | c.b >> 4); }
  if (memcmp(known, now, sizeof now)) { memcpy(known, now, sizeof now); w(now, sizeof now); put('P'); }
  // Where the window is open.
  int l = 0, r = Denise::PIXEL_CNT; while (l < r && d.bBuffer[l] != PixelEngine::BORDER_NONE) l++; while (r > l && d.bBuffer[r - 1] != PixelEngine::BORDER_NONE) r--;
  n((u16)frame); n((u16)y); n(d.initialBplcon0); n(d.initialBplcon1); n(d.initialBplcon2); n(d.initialBplcon3); n((i16)first[0]); n((i16)first[1]); n((u16)l); n((u16)r); n((u16)(control.size() / 3)); w(control.data(), control.size() * 2);
  auto &c = d.pixelEngine; n((u16)c.colChanges.count()); for (isize i = c.colChanges.begin(); i != c.colChanges.end(); i++) { n((u16)c.colChanges.keys[i]); n((u16)((int)c.colChanges.elements[i].reg)); n(c.colChanges.elements[i].value); }
  n((u16)std::max(d.spriteClipBegin, d.bBufferDiwOpen)); n((u16)(loads.size() / 4)); w(loads.data(), loads.size() * 2); loads.clear();
  for (int p = 0; p < 6; p++) { auto &q = planes[p]; n(q.at); n((u16)q.v.size()); n((u16)q.broken); for (u16 v : q.v) n((u16)(v >> 8 | v << 8)); q.v.clear(); q.broken = false; }
  n((u16)drawn[0]); n((u16)drawn[1]); first[0] = first[1] = -1; drawn[0] = drawn[1] = 0; if (frame < from) buf.clear(); else put('L');
}
void tap_sound(Amiga &a, int reg, unsigned short v) { if (!out) return; if (reg == 32) memory(a); place(a); n((u16)reg); n(v); put('A'); }
void tap_frame(Amiga &a) {
  if (done) return; frame++; memory(a);
  for (int i = 0; i < 32; i++) { auto c = a.denise.pixelEngine.color[i]; n((u16)((c.r >> 4) << 8 | (c.g >> 4) << 4 | c.b >> 4)); } put('C');
  if (frame >= from) {
  auto *t = (const u32 *)a.denise.pixelEngine.getWorkingBuffer().pixels.ptr; n((u16)HPIXELS); n((u16)313); for (int y = 0; y < 313; y++) for (int x = 0; x < HPIXELS; x++) { u32 c = t[y * HPIXELS * 2 + x * 2]; n((u16)((c >> 4 & 15) << 8 | (c >> 12 & 15) << 4 | (c >> 20 & 15))); } put('V'); }
{ auto &q = a.audioPort; q.setSampleRate(44100); q.config.asr = false; q.volL.current = q.volR.current = 1; utl::AutoMutex lock(q.stream.mutex); while (!q.stream.isEmpty()) { auto v = q.stream.read(); for (float f : { v.l, v.r }) n((i16)std::max(-32767.f, std::min(32767.f, f * 32767.f))); } } put('S');
  auto k = keys.upper_bound(frame); int b = k == keys.begin() ? 0 : std::prev(k)->second; using G = GamePadAction; auto &j = a.controlPort2.joystick; auto &m = a.controlPort1.mouse;
  if ((b ^ pad) & 3) j.trigger(b & 1 ? G::PULL_UP : b & 2 ? G::PULL_DOWN : G::RELEASE_Y); if ((b ^ pad) & 12) j.trigger(b & 4 ? G::PULL_LEFT : b & 8 ? G::PULL_RIGHT : G::RELEASE_X); if ((b ^ pad) & 16) j.trigger(b & 16 ? G::PRESS_FIRE : G::RELEASE_FIRE); if ((b ^ pad) & 32) m.trigger(b & 32 ? G::PRESS_LEFT : G::RELEASE_LEFT); if ((b ^ pad) & 64) { if (b & 64) a.keyboard.press(KeyCode(0x40)); else a.keyboard.release(KeyCode(0x40)); } pad = b;
  if (frame >= last) { fclose(out); done = true; }
}
static void hear(const void *, Message, std::exception_ptr) {}
int main(int c, char **v) {
  if (c < 7) return 1; FILE *k = fopen(v[4], "r"); long f; int b; while (k && fscanf(k, "%ld %d", &f, &b) == 2) keys[f] = b; last = atol(v[5]); out = fopen(v[6], "wb");
  try {
    auto *e = new VAmiga; e->launch(nullptr, hear); e->set(Opt::MEM_CHIP_RAM, c > 7 ? atoi(v[7]) : 512); e->set(Opt::MEM_SLOW_RAM, c > 8 ? atoi(v[8]) : 512); e->set(Opt::MEM_FAST_RAM, 0); e->set(Opt::BLITTER_ACCURACY, 0); e->set(Opt::MON_PALETTE, (i64)Palette::RGB); e->set(Opt::DENISE_FRAME_SKIPPING, 0); e->set(Opt::AMIGA_WARP_MODE, (i64)Warp::ALWAYS);
    e->mem.loadRom(v[1]); if (strcmp(v[2], "-")) e->mem.loadExt(v[2]); e->df0.insert(std::filesystem::path(v[3]), true); e->powerOn(); e->run();
    while (!done) std::this_thread::sleep_for(std::chrono::milliseconds(20));
  } catch (std::exception &x) { fprintf(stderr, "%s\n", x.what()); return 2; }
  _exit(0);
}
