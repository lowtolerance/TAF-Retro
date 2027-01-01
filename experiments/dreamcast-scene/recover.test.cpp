// SPDX-License-Identifier: GPL-2.0-or-later
// Checks the model recovery on shapes whose true movement is known. No game needed:
//   g++ -std=c++20 -O2 recover.test.cpp -o recover.test && ./recover.test
#include "recover.hpp"
#include <cstdio>
#include <random>
#include <stdexcept>
#include <string>
using namespace recover;
namespace {
void check(bool ok, const std::string& why) { if (!ok) throw std::runtime_error(why); }
struct Point { double x, y, z, u, v; u32 color = 0xffffffff; };
struct Shape { std::vector<std::array<Point, 3>> faces; };
// A box whose faces each have their own place in the artwork.
Shape box(double w, double h, double d, std::mt19937& r, int cuts) {
  Shape s; std::uniform_real_distribution<double> p(0, 1);
  for (int side = 0; side < 6; side++) for (int i = 0; i < cuts; i++) for (int j = 0; j < cuts; j++) {
    const double U = p(r), V = p(r); auto at = [&](double a, double b) { a = a / cuts * 2 - 1; b = b / cuts * 2 - 1; const double c = side & 1 ? 1 : -1; Point q{}; if (side < 2) q = { a * w, b * h, c * d }; else if (side < 4) q = { a * w, c * h, b * d }; else q = { c * w, a * h, b * d }; q.u = U + a * .1; q.v = V + b * .1; return q; };
    const Point a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), e = at(i, j + 1); s.faces.push_back({ a, b, c }); s.faces.push_back({ a, c, e });
  }
  return s;
}
struct Pose { double turn, x, y, z; };
struct World {
  std::vector<Poly> polys; std::vector<Vert> verts;
  Point move(const Point& p, const Pose& m) const { const double c = std::cos(m.turn), s = std::sin(m.turn); Point q = p; q.x = p.x * c + p.z * s + m.x; q.z = -p.x * s + p.z * c + m.z; q.y = p.y + m.y; return q; }
  void clear() { polys.clear(); verts.clear(); }
  // Draws the way a game does: cut at distance 1, then divide.
  void draw(const Shape& s, const Pose& own, const Pose& eye, u32 art, bool cull = false) {
    for (const auto& f : s.faces) {
      std::vector<Point> in, out; for (const auto& p : f) in.push_back(move(move(p, own), eye));
      for (size_t i = 0; i < in.size(); i++) { const auto &a = in[i], &b = in[(i + 1) % in.size()]; if (a.z >= 1) out.push_back(a); if ((a.z >= 1) != (b.z >= 1)) { const double t = (1 - a.z) / (b.z - a.z); Point q = a; q.x += (b.x - a.x) * t; q.y += (b.y - a.y) * t; q.z = 1; q.u += (b.u - a.u) * t; q.v += (b.v - a.v) * t; out.push_back(q); } }
      if (out.size() < 3) continue; if (out.size() == 4) std::swap(out[2], out[3]); // four corners as a strip
      std::vector<Vert> v; for (const auto& p : out) v.push_back({ float(320 + p.x / p.z * 500), float(240 + p.y / p.z * 500), float(1 / p.z), p.color, 0, float(p.u), float(p.v) });
      const double area = double(v[1].x - v[0].x) * (v[2].y - v[0].y) - double(v[2].x - v[0].x) * (v[1].y - v[0].y); if (cull && area > 0) continue;
      polys.push_back({ 0, 0, u32(verts.size()), u32(v.size()), 0xc0000000, 0x2080246d, art, 10, 0, art }); verts.insert(verts.end(), v.begin(), v.end());
    }
  }
};
// Everything in view has to be shown exactly once, close to where the game put it.
void exact(const Recover& r, const char *what) { const auto [none, twice] = r.audit(); check(!none && !twice, std::string(what) + ": " + std::to_string(none) + " missing, " + std::to_string(twice) + " twice"); for (const auto& t : r.things) { auto& m = Recover::load(t); const double e = r.miss(m, t.body->a); check(t.m->soft || e < .2, std::string(what) + ": off by " + std::to_string(e)); } }
size_t bodies(const Recover& r) { std::vector<const Body *> b; for (const auto& t : r.things) if (std::find(b.begin(), b.end(), t.body.get()) == b.end()) b.push_back(t.body.get()); return b.size(); }
}
int main() try {
  std::mt19937 random(5); const Shape room = box(40, 12, 40, random, 6), crate = box(2, 2, 2, random, 3), figure = box(1, 3, 1, random, 4); World w;
  {
    Recover r; size_t corners = 0, late = 0, most = 0; bool settled = false; r.made = [&](const Model& m) { corners += m.pos.size(); if (settled) late += m.pos.size(); }; r.edited = [](const Model&, u32) { throw std::runtime_error("solid things should not bend"); }; r.gone = [](u32) {};
    for (int f = 0; f < 200; f++) { settled = f > 130; w.clear(); const Pose eye{ f * .05, 3 * std::sin(f * .03), 0, 5 }; w.draw(room, { 0, 0, 0, 0 }, eye, 1); w.draw(crate, { f * .07, 8, 9, 12 }, eye, 2); w.draw(crate, { 1, -9, 9, 14 }, eye, 2); r.frame(w.polys.data(), u32(w.polys.size()), w.verts.data(), u32(w.verts.size())); exact(r, "room and crates"); most = std::max(most, bodies(r)); }
    check(most > 1 && most <= 5, std::to_string(most) + " bodies for one room and two crates"); check(late < 80, std::to_string(late) + " corners sent again after a full turn");
    printf("PASS a room and two crates are never more than %zu bodies over 200 pictures, with %zu corners sent\n", most, corners);
  }
  {
    // The game leaves out faces that point away. They must not be hidden one by one, or come back as new models.
    Recover r; size_t made = 0, hidden = 0; r.made = [&](const Model& m) { made += m.pos.size(); }; r.edited = [](const Model&, u32) {}; r.gone = [](u32) {};
    for (int f = 0; f < 150; f++) { w.clear(); w.draw(crate, { f * .06, 0, 1, 20 }, { 0, 0, 0, 0 }, 2, true); r.frame(w.polys.data(), u32(w.polys.size()), w.verts.data(), u32(w.verts.size())); exact(r, "turning crate"); hidden = 0; for (const auto& t : r.things) hidden += t.hide.size(); }
    check(made < 200, std::to_string(made) + " corners for one crate"); check(hidden < 6, std::to_string(hidden) + " hidden ranges"); printf("PASS a crate without its far sides costs %zu corners over four turns\n", made);
  }
  {
    // A figure that sways keeps its corners, and only their places change.
    Recover r; size_t late = 0, edits = 0; int now = 0; r.made = [&](const Model& m) { if (now > 60) late += m.pos.size(); }; r.edited = [&](const Model&, u32 what) { edits += what & 1; }; r.gone = [](u32) {};
    for (int f = 0; f < 200; f++) { now = f; w.clear(); const Pose eye{ 0, 0, 0, 20 }; w.draw(room, { 0, 0, 0, 20 }, eye, 1); Shape s = figure; for (auto& t : s.faces) for (auto& p : t) { p.x += std::sin(f * .2 + p.y) * .8; p.z += std::cos(f * .13 + p.y * 2) * .4; } w.draw(s, { 0, 2, 0, -8 }, eye, 3); r.frame(w.polys.data(), u32(w.polys.size()), w.verts.data(), u32(w.verts.size())); exact(r, "swaying figure"); }
    check(edits > 50, "no edits"); check(late < 60, std::to_string(late) + " corners sent again"); printf("PASS a swaying figure is %zu edits and %zu corners sent late\n", edits, late);
  }
  {
    // Lights that the game works out itself arrive as new corner colors.
    Recover r; size_t tints = 0, made = 0; r.made = [&](const Model&) { made++; }; r.edited = [&](const Model&, u32 what) { check(what == 2, "only colors change"); tints++; }; r.gone = [](u32) {}; Shape s = crate;
    for (int f = 0; f < 60; f++) { w.clear(); const u32 c = 100 + f * 2; for (auto& t : s.faces) for (auto& p : t) p.color = c | c << 8 | c << 16 | 0xff000000; w.draw(s, { 0, 0, 0, 12 }, { 0, 0, 0, 0 }, 2); r.frame(w.polys.data(), u32(w.polys.size()), w.verts.data(), u32(w.verts.size())); exact(r, "lit crate"); }
    check(made == 1 && tints > 20 && tints < 40, std::to_string(tints) + " color edits"); printf("PASS changing light is %zu color edits to one model\n", tints);
  }
  {
    // Six faces with the very same artwork, which start alike and are then lit apart. Their corners have to part too.
    Recover r; std::vector<std::vector<u32>> shown; r.made = [](const Model&) {}; r.edited = [](const Model&, u32) {}; r.gone = [](u32) {}; Shape s = box(1, 1, 1, random, 1); for (size_t i = 0; i < s.faces.size(); i++) for (auto& p : s.faces[i]) { const Point& o = s.faces[i % 2][&p - &s.faces[i][0]]; p.u = o.u; p.v = o.v; }
    for (int f = 0; f < 80; f++) {
      w.clear(); for (size_t i = 0; i < s.faces.size(); i++) for (auto& p : s.faces[i]) p.color = f < 10 ? 0xff404040 : 0xff000000 | u32(40 + i / 2 * 30);
      w.draw(s, { f * .05, 1, 1, 12 }, { 0, 0, 0, 0 }, 2); r.frame(w.polys.data(), u32(w.polys.size()), w.verts.data(), u32(w.verts.size())); exact(r, "same faces");
      for (const auto& t : r.things) for (size_t i = 0; i < t.at.size(); i++) if (t.at[i] >= 0) for (u32 k = 0; k < t.m->strips[i].count; k++) check(t.m->col[t.m->slot[t.m->strips[i].first + k]] == w.verts[w.polys[r.poly(t.at[i])].first + k].col, "a face has another face's color");
    }
    printf("PASS faces with the same artwork keep their own colors\n");
  }
} catch (const std::exception& e) { fprintf(stderr, "FAIL %s\n", e.what()); return 1; }
