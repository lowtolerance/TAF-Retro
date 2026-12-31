/* SPDX-License-Identifier: GPL-2.0-or-later */
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>
#include "dosbox.h"
#include "pic.h"
#include "render.h"
#include "vga.h"
#include "../src/gui/render_scalers.h"
#include "dos-tap.h"
static FILE *out; static bool looked;
static bool on() { if (!looked) { looked = true; const char *n = getenv("DOSTAP"); if (n) out = fopen(n, "wb"); } return out != nullptr; }
static void head(char k) { double t = PIC_FullIndex(); fputc(k, out); fwrite(&t, 8, 1, out); }
static void w(unsigned v) { fputc(v & 255, out); fputc(v >> 8 & 255, out); }
static Bitu start; void dostap_start(void) { start = vga.draw.address; }
static void d(unsigned long v) { w(v & 0xffff); w(v >> 16 & 0xffff); }
/* Video memory as the card reads it: one byte a pixel. */
static void memory(void) {
  static Bit8u was[1 << 19]; unsigned long n = vga.draw.linear_mask + 1; const Bit8u *m = vga.draw.linear_base;
  if (!m || n > sizeof was || (vga.mode != M_EGA && vga.mode != M_VGA)) return;
  head('M'); d(start & vga.draw.linear_mask); d(vga.draw.address_add); d(n); w(vga.draw.split_line > 65535 ? 65535 : vga.draw.split_line); fputc(vga.mode == M_EGA, out);
  for (unsigned long i = 0; i < n;) {
    if (i + 64 <= n && !memcmp(was + i, m + i, 64)) { i += 64; continue; }
    if (was[i] == m[i]) { i++; continue; }
    unsigned long j = i, k = i; for (; j < n && j - k < 8 && j - i < 65000; j++) if (was[j] != m[j]) k = j;
    k++; d(i); w(k - i); fwrite(m + i, 1, k - i, out); memcpy(was + i, m + i, k - i); i = k;
  }
  d(0xffffffff);
}
void dostap_picture(void) {
  if (!on()) return;
  memory();
  static std::vector<Bit8u> was; static Bit8u pal[768]; static unsigned ww, wh, wb;
  unsigned W = render.src.width, H = render.src.height, bpp = render.src.bpp, per = bpp == 8 ? 1 : bpp == 32 ? 4 : bpp == 24 ? 3 : 2;
  std::vector<Bit8u> now(W * H * per); const Bit8u *s = (const Bit8u *)&scalerSourceCache;
  for (unsigned y = 0; y < H; y++) memcpy(&now[y * W * per], s + y * render.scale.cachePitch, W * per);
  Bit8u p[768]; for (int i = 0; i < 256; i++) { p[i * 3] = render.pal.rgb[i].red; p[i * 3 + 1] = render.pal.rgb[i].green; p[i * 3 + 2] = render.pal.rgb[i].blue; }
  bool same = now == was && !memcmp(p, pal, 768) && W == ww && H == wh && bpp == wb;
  head('V'); w(W); w(H); fputc(bpp, out); fputc(same, out);
  if (!same) { fwrite(p, 1, 768, out); fwrite(now.data(), 1, now.size(), out); was = now; memcpy(pal, p, 768); ww = W; wh = H; wb = bpp; }
}
void dostap_fm(unsigned r, unsigned v) { if (on()) { head('O'); w(r); fputc(v, out); } }
void dostap_speaker(int k, unsigned a, unsigned b) { if (on()) { head('P'); fputc(k, out); w(a > 65535 ? 65535 : a); w(b); } }
static struct { char id; unsigned at; std::vector<Bit16s> v; } part[3] = {{'F', 0, {}}, {'S', 0, {}}, {'K', 0, {}}};
static Bit16s clip(long v) { v >>= 13; return v > 32767 ? 32767 : v < -32768 ? -32768 : v; }
void dostap_mix(const char *n, unsigned pos, long l, long r) {
  if (!on()) return;
  int i = !strcmp(n, "FM") ? 0 : !strcmp(n, "SB") ? 1 : !strcmp(n, "SPKR") ? 2 : -1; if (i < 0) return;
  if (part[i].v.empty()) part[i].at = pos;
  part[i].v.push_back(clip(l)); part[i].v.push_back(clip(r));
}
void dostap_mixed(void) {
  if (!on()) return;
  for (auto &p : part) if (!p.v.empty()) { head(p.id); w(p.at); w(p.v.size()); fwrite(p.v.data(), 2, p.v.size(), out); p.v.clear(); }
}
