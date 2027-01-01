// SPDX-License-Identifier: GPL-2.0-or-later
// Writes what recover.hpp finds as short records for reader.mjs: M a model, U new places or colors, G a model to forget, D one picture.
#pragma once
#include "recover.hpp"
#include <cstdio>
struct TapPoly { uint32_t list, pass, first, count, isp, tsp, tcw, pcw, clip, tex; };
struct TapFrame { uint32_t rtt, width, height, passes, autosort, fogRam, fogVert, fogDensity, alphaRef, background; float clampMin[4], clampMax[4]; uint32_t clipX, clipY, polys, verts, mods, tris; };
class Emit {
  std::vector<uint8_t> b; FILE *out; recover::Recover r; using u32 = uint32_t;
  template<class T> void put(const T *p, size_t n) { const auto *q = reinterpret_cast<const uint8_t *>(p); b.insert(b.end(), q, q + n * sizeof(T)); }
  void num(u32 v) { put(&v, 1); }
  void send(char k) { fputc(k, out); const u32 n = u32(b.size()); fwrite(&n, 4, 1, out); fwrite(b.data(), 1, n, out); b.clear(); }
public:
  explicit Emit(FILE *f) : out(f) {
    r.made = [this](const recover::Model& m) { const bool two = std::any_of(m.spc.begin(), m.spc.end(), [](u32 v) { return v; }); num(m.id); num(two); num(u32(m.pos.size())); num(u32(m.tris.size() / 3)); put(&m.su, 1); put(&m.sv, 1); put(m.pos.data(), m.pos.size()); put(m.st.data(), m.st.size()); put(m.col.data(), m.col.size()); if (two) put(m.spc.data(), m.spc.size()); put(m.tris.data(), m.tris.size()); send('M'); };
    r.edited = [this](const recover::Model& m, u32 what) { num(m.id); num(what); num(u32(m.pos.size())); if (what & 1) put(m.pos.data(), m.pos.size()); if (what & 2) put(m.col.data(), m.col.size()); if (what & 4) put(m.spc.data(), m.spc.size()); send('U'); };
    r.gone = [this](u32 id) { num(id); send('G'); };
  }
  const recover::Stats& stats() const { return r.stats; }
  // The first polygon is the background. Everything drawn into a texture instead of the screen is left out.
  void frame(u32 tick, const TapFrame& f, const TapPoly *poly, recover::Vert *v, const u32 *fog) {
    if (f.rtt || !f.polys) return; for (u32 i = 0; i < f.polys; i++) if ((poly[i].pcw & 12) != 12) for (u32 j = 0; j < poly[i].count; j++) v[poly[i].first + j].spc = 0;
    r.width = f.width; r.height = f.height; r.frame(reinterpret_cast<const recover::Poly *>(poly) + 1, f.polys - 1, v, f.verts);
    num(tick); put(&f, 1); const float near = float(r.near()); put(&near, 1); put(poly, 1); put(v + poly[0].first, 4); put(fog, 128); num(u32(std::count_if(r.things.begin(), r.things.end(), [](auto& t) { return !t.whole; })));
    for (const auto& t : r.things) { if (t.whole) continue; const auto& m = *t.m; num(m.id); put(&m.mat, 1); num(t.away ? (m.front > 0 ? 1 : 2) : 0); const double step = m.step; put(&step, 1); put(t.body->a.m, 12); const float close = float(t.body->near); put(&close, 1); num(u32(t.hide.size())); for (auto [a, n] : t.hide) { num(a); num(n); } }
    send('D');
  }
};
