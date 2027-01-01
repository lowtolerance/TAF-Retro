// SPDX-License-Identifier: GPL-2.0-or-later
// Finds the models behind a Dreamcast picture. The console gets polygons that the game has already moved to the screen, so
// there are no models or matrices to read. But x/z, y/z and 1/z give back a point (X, Y, W), and however a solid thing
// moves, its points in one picture are a fixed linear change of its points in the last. So: recognize strips by material
// and texture coordinates, solve for that change, and keep what moves together as one body.
#pragma once
#include <algorithm>
#include <array>
#include <bit>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <functional>
#include <memory>
#include <unordered_map>
#include <unordered_set>
#include <vector>
namespace recover {
using u32 = uint32_t; using u64 = uint64_t; using i32 = int32_t;
struct Poly { u32 list, pass, first, count, isp, tsp, tcw, pcw, clip, tex; };
struct Vert { float x, y, z; u32 col, spc; float u, v; }; // spc should be 0 where the material has no second color
struct P3 { double x, y, w; };
constexpr double ZOOM = 512; // screen pixels across one unit at distance 1, near what games use, so that turns look like turns
// Row vectors: (x, y, z, 1) times four rows of three.
struct Map {
  double m[12] = { 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0 };
  P3 operator()(const P3& p) const { return { p.x * m[0] + p.y * m[3] + p.w * m[6] + m[9], p.x * m[1] + p.y * m[4] + p.w * m[7] + m[10], p.x * m[2] + p.y * m[5] + p.w * m[8] + m[11] }; }
  Map then(const Map& b) const { Map o; for (int r = 0; r < 4; r++) for (int c = 0; c < 3; c++) o.m[r * 3 + c] = m[r * 3] * b.m[c] + m[r * 3 + 1] * b.m[3 + c] + m[r * 3 + 2] * b.m[6 + c] + (r == 3 ? b.m[9 + c] : 0); return o; }
  bool inverse(Map& o) const {
    const double *a = m, d = a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]); if (!(std::abs(d) > 1e-30)) return false;
    const double r[9] = { (a[4] * a[8] - a[5] * a[7]) / d, (a[2] * a[7] - a[1] * a[8]) / d, (a[1] * a[5] - a[2] * a[4]) / d, (a[5] * a[6] - a[3] * a[8]) / d, (a[0] * a[8] - a[2] * a[6]) / d, (a[2] * a[3] - a[0] * a[5]) / d, (a[3] * a[7] - a[4] * a[6]) / d, (a[1] * a[6] - a[0] * a[7]) / d, (a[0] * a[4] - a[1] * a[3]) / d };
    std::copy(r, r + 9, o.m); for (int c = 0; c < 3; c++) o.m[9 + c] = -(a[9] * r[c] + a[10] * r[3 + c] + a[11] * r[6 + c]); return true;
  }
};
struct Body { Map a, before; double step; u64 last = 0; u32 size = 0; double near = 1e30; }; // near: the closest it was ever drawn, which is where the game cuts
struct Strip { u64 key; u32 first, count, tri; int8_t side; bool hidden = false; i32 at = -1; };
struct Model {
  u32 id, tex; Poly mat; std::vector<Strip> strips; std::vector<u32> slot; // slot: each strip corner's place in the vertex list
  std::vector<std::array<i32, 3>> pos; std::vector<std::array<i32, 2>> st; std::vector<u32> col, spc, tris; double step; float su, sv; bool soft = false; int front = 0; u64 last = 0; u32 age = 0;
  P3 at(u32 i) const { const auto& p = pos[slot[i]]; return { p[0] * step, p[1] * step, p[2] * step }; }
};
struct Thing { Model *m; std::shared_ptr<Body> body; u32 order = 0; bool away = false, done = false, part = false, whole = false, strict = false; // part: one turn of a whole, which is then not drawn itself
  std::vector<std::pair<u32, u32>> hide; std::vector<i32> at; std::vector<u32> gone; }; // at: which polygon each strip was. gone: strips the game left out // one model, drawn once
inline u64 mix(u64 h, u64 v) { h = (h ^ v) * 0x9e3779b97f4a7c15ull; return h ^ h >> 29; }
struct Stats { u64 frames = 0, strips = 0, rigid = 0, soft = 0, fresh = 0, covered = 0, solves = 0, why[4] = {}; }; // why: corners made by birth, parting, softening and hardening

class Recover {
public:
  std::function<void(const Model&)> made; std::function<void(const Model&, u32 what)> edited; std::function<void(u32)> gone;
  std::vector<Thing> things; Stats stats; double tolerance = 0.6, width = 640, height = 480;
  void frame(const Poly *poly, u32 polys, const Vert *v, u32 verts) {
    now++; V = v; S.clear(); pts.resize(verts);
    for (u32 i = 0; i < polys; i++) {
      const auto& p = poly[i]; bool ok = true; u64 k = mix(mix(mix(mix(mix(mix(p.list | p.pass << 4, p.isp), p.tsp), p.tcw), p.pcw & 0xff), p.clip), p.count); const u64 mat = k; double lo = 1e30, hi = 0, area = 0;
      for (u32 j = p.first; j < p.first + p.count; j++) {
        const double w = 1.0 / v[j].z; ok &= v[j].z > 0 && std::isfinite(w) && std::abs(v[j].x) < 1e7 && std::abs(v[j].y) < 1e7; pts[j] = { (v[j].x - width / 2) / ZOOM * w, (v[j].y - height / 2) / ZOOM * w, w }; lo = std::min(lo, w); hi = std::max(hi, w);
        if (p.pcw & 8) k = mix(mix(k, std::bit_cast<u32>(v[j].u)), std::bit_cast<u32>(v[j].v)); else k = mix(k, v[j].col);
      }
      if (!ok) continue;
      for (u32 j = 2; j < p.count; j++) area += (j & 1 ? -1 : 1) * flat(v[p.first + j - 2], v[p.first + j - 1], v[p.first + j]);
      S.push_back({ k, mat, i, p.first, p.count, lo, hi, int8_t(area > 0 ? 1 : area < 0 ? -1 : 0) }); 
    }
    // Polygons cut at the near plane are always new, and their nearest corners are all at the same distance. That gives the plane away.
    { std::vector<double> d; for (const auto& q : S) if (!known.contains(q.key)) d.push_back(q.lo); if (d.size() > 3) { std::nth_element(d.begin(), d.begin() + d.size() / 2, d.end()); const double mid = d[d.size() / 2]; size_t n = 0; for (double v : d) n += std::abs(v - mid) < mid * 0.002; if (n > 3 && n * 3 > d.size()) cut = mid; } }
    stats.frames++; stats.strips += S.size(); polyAt = poly; index(); moved.clear(); behind.clear();
    std::vector<Thing> old = std::move(things); things.clear(); std::erase_if(old, [](const Thing& t) { return t.part; }); for (auto& t : old) { t.hide.clear(); t.whole = false; }
    follow(old); recall(); cover(); birth(); finish();
  }
  const std::unordered_map<u32, std::unique_ptr<Model>>& all() const { return models; }
  // Copies of a model share its strips, so each brings its own record of where they were.
  static Model& load(const Thing& t) { auto& s = t.m->strips; for (size_t i = 0; i < s.size(); i++) s[i].at = i < t.at.size() ? t.at[i] : -1; return *t.m; }
  double near() const { return cut > 0 ? cut : world ? std::min(world->near, 1e6) : 1; }
  // For tests: strips in view that no thing shows, and strips shown twice.
  std::pair<u32, u32> audit(std::vector<u32> *which = nullptr) const { std::vector<u32> n(S.size()); for (const auto& t : things) if (!t.whole) for (i32 i : t.at) if (i >= 0) n[i]++; u32 none = 0, twice = 0; for (u32 i = 0; i < S.size(); i++) { if (n[i] > 1) twice++; if (!n[i] && !S[i].covered && !outside(S[i])) { none++; if (which) which->push_back(S[i].poly); } } return { none, twice }; }
  u32 poly(i32 at) const { return S[at].poly; }
  std::shared_ptr<Body> ground() const { return world; }
  double miss(const Model& m, const Map& a) const { double e = 0; u32 n = 0; for (auto& s : m.strips) if (s.at >= 0) { e += std::min(99.0, worst(m, s, S[s.at], a)); n++; } return n ? e / n : -1; }
private:
  struct Seen { u64 key, mat; u32 poly, first, count; double lo, hi; int8_t side; bool used = false, covered = false; };
  struct Gap { Model *m; u32 strip; Map a; size_t thing; bool shown = false; };
  struct Pair { u32 strip, seen; const Model *m = nullptr; };
  double cut = 0; u64 now = 0; u32 ids = 0; const Vert *V{}; const Poly *polyAt{};
  std::vector<Seen> S; std::vector<P3> pts; std::vector<i32> table, chain; u32 mask = 0; std::vector<Map> moved; std::vector<Gap> behind;
  std::unordered_map<u32, std::unique_ptr<Model>> models; std::unordered_map<u64, std::vector<std::pair<u32, u32>>> known;
  std::shared_ptr<Body> world; std::unordered_set<u64> bendy, rovers, loose; // names of strips that were seen to bend
  bool bends(const Model& m) const { u32 n = 0; for (const auto& s : m.strips) n += bendy.contains(s.key); return n * 2 > m.strips.size(); }
  template<class T> static double flat(const T& a, const T& b, const T& c) { return double(b.x - a.x) * (c.y - a.y) - double(c.x - a.x) * (b.y - a.y); }
  void index() { u32 n = 64; while (n < S.size() * 2) n *= 2; mask = n - 1; table.assign(n, -1); chain.assign(S.size(), -1); for (u32 i = u32(S.size()); i--;) { auto& t = table[S[i].key & mask]; chain[i] = t; t = i32(i); } }
  template<class F> void each(u64 key, F f) const { for (i32 i = table[key & mask]; i >= 0; i = chain[i]) if (S[i].key == key && !f(u32(i))) return; }
  // How far apart two points look, in pixels. Depth counts too, more gently.
  static double off(const P3& a, const P3& b) { if (!(a.w > 0)) return 1e9; const double u = b.x / b.w * ZOOM, v = b.y / b.w * ZOOM, x = a.x / a.w * ZOOM - u, y = a.y / a.w * ZOOM - v, d = (a.w - b.w) / b.w * 300, far = std::max({ 1.0, std::abs(u) / 1000, std::abs(v) / 1000 }); return std::sqrt((x * x + y * y) / (far * far) + d * d); } // far outside the picture, less is at stake
  double worst(const Model& m, const Strip& s, const Seen& q, const Map& a) const { double e = 0; for (u32 i = 0; i < s.count; i++) e = std::max(e, off(a(m.at(s.first + i)), pts[q.first + i])); return e; }
  i32 match(const Model& m, const Strip& s, const Map& a, i32 guess, double limit) const {
    if (guess >= 0 && u32(guess) < S.size() && S[guess].key == s.key && !S[guess].used && worst(m, s, S[guess], a) <= limit) return guess;
    i32 best = -1; double e = limit; int tries = 0; each(s.key, [&](u32 i) { if (!S[i].used) { const double q = worst(m, s, S[i], a); if (q <= e) { e = q; best = i32(i); } } return ++tries < 400; }); return best;
  }
  // Pairs strips with the picture by name alone: names used once are sure, and the rest go with their neighbors.
  void names(const Model& m, const std::vector<u32>& which, std::vector<Pair>& out, bool sure) {
    out.clear(); i32 last = -1, shift = 0; std::unordered_map<u64, u32> mine; for (u32 i : which) mine[m.strips[i].key]++;
    for (u32 i : which) {
      const auto& s = m.strips[i]; i32 best = -1; u32 n = 0; const i32 want = s.at >= 0 ? s.at + shift : last + 1;
      each(s.key, [&](u32 q) { if (!S[q].used) { n++; if ((s.at >= 0 || i32(q) > last) && (best < 0 || std::abs(i32(q) - want) < std::abs(best - want))) best = i32(q); } return n < 400; });
      if (best < 0 || (sure && (n > 1 || mine[s.key] > 1))) continue; if (s.at >= 0) shift = best - s.at; out.push_back({ i, u32(best), &m }); last = best; S[best].used = true;
    }
    for (const auto& p : out) S[p.seen].used = false;
  }
  // The linear change that best carries the paired strips, starting from a guess. Strips that disagree lose their say.
  bool solve(const Model& m, const std::vector<Pair>& pairs, const Map& guess, Map& out) {
    struct Q { P3 c, p; double w; }; std::vector<Q> q; const size_t hop = std::max<size_t>(1, pairs.size() / 700);
    for (size_t i = 0; i < pairs.size(); i += hop) { const Model& n = pairs[i].m ? *pairs[i].m : m; const auto& s = n.strips[pairs[i].strip]; const auto& t = S[pairs[i].seen]; for (u32 j = 0; j < s.count; j++) { const auto& p = pts[t.first + j]; q.push_back({ n.at(s.first + j), p, 1 / p.w }); } }
    // Corners right at the eye or far off screen would shout down the rest.
    { std::vector<double> d; for (auto& e : q) d.push_back(e.p.w); std::nth_element(d.begin(), d.begin() + d.size() / 2, d.end()); const double least = d[d.size() / 2] * 0.2; for (auto& e : q) e.w = 1 / (std::max(e.p.w, least) * std::max({ 1.0, std::abs(e.p.x / e.p.w) * ZOOM / 1000, std::abs(e.p.y / e.p.w) * ZOOM / 1000 })); }
    if (q.size() < 3) return false; stats.solves++; Map a = guess;
    P3 mid{}; double size = 0; for (auto& e : q) { mid.x += e.c.x; mid.y += e.c.y; mid.w += e.c.w; } mid = { mid.x / q.size(), mid.y / q.size(), mid.w / q.size() }; for (auto& e : q) size = std::max({ size, std::abs(e.c.x - mid.x), std::abs(e.c.y - mid.y), std::abs(e.c.w - mid.w) }); if (!(size > 0)) return false;
    for (int round = 0; round < 14; round++) {
      double N[4][4] = {}, R[4][3] = {}, top = 0;
      for (const auto& e : q) {
        const P3 g = a(e.c); const double r = off(g, e.p), say = round ? 1 / std::max(r, 0.05) : 1, w = e.w * e.w * say, c[4] = { (e.c.x - mid.x) / size, (e.c.y - mid.y) / size, (e.c.w - mid.w) / size, 1 }, d[3] = { e.p.x - g.x, e.p.y - g.y, e.p.w - g.w }; top = std::max(top, r);
        for (int i = 0; i < 4; i++) { for (int j = 0; j < 4; j++) N[i][j] += w * c[i] * c[j]; for (int j = 0; j < 3; j++) R[i][j] += w * c[i] * d[j]; }
      }
      if (round && top < 0.1) break;
      const double ridge = (N[0][0] + N[1][1] + N[2][2] + N[3][3]) * 1e-10; for (int i = 0; i < 4; i++) N[i][i] += ridge;
      for (int i = 0; i < 4; i++) { int p = i; for (int j = i + 1; j < 4; j++) if (std::abs(N[j][i]) > std::abs(N[p][i])) p = j; if (p != i) { std::swap(N[p], N[i]); std::swap(R[p], R[i]); } if (!(std::abs(N[i][i]) > 0)) return false; for (int j = 0; j < 4; j++) if (j != i) { const double f = N[j][i] / N[i][i]; for (int k = i; k < 4; k++) N[j][k] -= f * N[i][k]; for (int k = 0; k < 3; k++) R[j][k] -= f * R[i][k]; } }
      double change = 0; for (int c = 0; c < 3; c++) { double d[4]; for (int i = 0; i < 4; i++) d[i] = R[i][c] / N[i][i]; for (int i = 0; i < 3; i++) { d[i] /= size; a.m[i * 3 + c] += d[i]; change = std::max(change, std::abs(d[i]) * size); } a.m[9 + c] += d[3] - d[0] * mid.x - d[1] * mid.y - d[2] * mid.w; }
      if (!std::isfinite(change)) return false; if (round > 2 && change < size * 1e-9) break;
    }
    out = a; return true;
  }
  // Takes every strip of a model that a map explains. Returns how many.
  u32 claim(Model& m, const Map& a, std::vector<Pair>& took, const std::vector<u32> *only = nullptr) {
    took.clear(); i32 shift = 0; const u32 n = only ? u32(only->size()) : u32(m.strips.size());
    for (u32 k = 0; k < n; k++) { const u32 i = only ? (*only)[k] : k; const auto& s = m.strips[i]; const i32 hit = match(m, s, a, s.at >= 0 ? s.at + shift : took.empty() ? -1 : i32(took.back().seen) + 1, tolerance); if (hit >= 0) { if (s.at >= 0) shift = hit - s.at; S[hit].used = true; took.push_back({ i, u32(hit) }); } } return u32(took.size());
  }
  u32 present(const Model& m) const { u32 n = 0; for (const auto& s : m.strips) each(s.key, [&](u32 q) { const bool free = !S[q].used; n += free; return !free; }); return n; }
  // A quick look at a few strips before claiming them all.
  bool likely(const Model& m, const Map& a) const { const u32 n = u32(m.strips.size()), hop = std::max(1u, n / 12); u32 there = 0, good = 0; for (u32 i = 0; i < n; i += hop) { bool any = false; each(m.strips[i].key, [&](u32 q) { any = !S[q].used; return !any; }); if (!any) continue; there++; good += match(m, m.strips[i], a, m.strips[i].at, tolerance) >= 0; } return good && good * 2 >= there; }
  void follow(std::vector<Thing>& old) {
    // Bodies with the most in them go first, because their movement often explains the rest.
    std::vector<std::vector<Thing *>> sets; std::unordered_map<Body *, size_t> where; for (auto& t : old) { auto [it, fresh] = where.emplace(t.body.get(), sets.size()); if (fresh) { sets.emplace_back(); t.body->size = 0; } sets[it->second].push_back(&t); t.body->size += u32(t.m->strips.size()); }
    std::stable_sort(sets.begin(), sets.end(), [](auto& a, auto& b) { return a[0]->body->size > b[0]->body->size; }); std::vector<Thing *> lost; std::vector<Pair> pairs, took; std::vector<u32> every;
    for (auto& set : sets) {
      auto body = set[0]->body; body->before = body->a;
      // Something that now moves with a larger body may as well belong to it.
      if (things.size() && (now + set[0]->m->id) % 8 == 0) for (const auto& w : bodies()) { if (w == body) continue; std::erase_if(set, [&](Thing *t) { auto& m = load(*t); took.clear(); if (m.soft) return false; u32 all = 0; for (auto& q : m.strips) all += q.at >= 0; double sum = 0; if (all && likely(m, w->a) && claim(m, w->a, took) * 50 >= all * 49) for (auto& p : took) sum += worst(m, m.strips[p.strip], S[p.seen], w->a); if (took.size() && took.size() * 50 >= all * 49 && sum <= took.size() * 0.08) { keep(*t, w, took, lost); return true; } for (auto& p : took) S[p.seen].used = false; took.clear(); return false; }); if (set.empty()) break; }
      if (set.empty()) continue;
      std::stable_sort(set.begin(), set.end(), [](auto *a, auto *b) { return a->m->soft != b->m->soft ? a->m->soft < b->m->soft : a->m->strips.size() > b->m->strips.size(); }); bool found = false;
      auto attempt = [&](const Map& a) { for (size_t i = 0, n = 0; i < set.size() && n < 4; i++) if (!set[i]->m->soft && set[i]->m->strips.size() * 4 >= set[0]->m->strips.size()) { n++; if (likely(load(*set[i]), a)) return true; } return false; };
      if (set[0]->m->soft) found = false; // its points say nothing about the body
      else if (attempt(body->before)) { found = true; }
      if (!found && !set[0]->m->soft) for (const auto& d : moved) { const Map a = body->before.then(d); if (attempt(a)) { body->a = a; found = true; break; } }
      if (!found && !set[0]->m->soft) {
        std::vector<Pair> sure, part; for (size_t i = 0; i < set.size() && i < 24; i++) { auto& m = load(*set[i]); if (m.soft) break; every.resize(m.strips.size()); for (u32 k = 0; k < every.size(); k++) every[k] = k; names(m, every, part, true); const size_t hop = part.size() / 120 + 1; for (size_t k = 0; k < part.size(); k += hop) sure.push_back(part[k]); }
        if (sure.size() < 2) { auto& m = load(*set[0]); every.resize(m.strips.size()); for (u32 k = 0; k < every.size(); k++) every[k] = k; names(m, every, sure, false); }
        Map a; if (sure.size() && solve(*set[0]->m, sure, body->before, a) && attempt(a)) { body->a = a; found = true; }
      }
      if (found) { refine(set, *body, pairs, lost); note(*body); }
      for (auto *t : set) { if (found && !t->m->soft && claim(load(*t), body->a, took)) keep(*t, body, took, lost); else lost.push_back(t); }
    }
    // What its own body no longer explains may follow another one, or nothing but itself.
    std::stable_sort(lost.begin(), lost.end(), [](auto *a, auto *b) { return a->m->strips.size() > b->m->strips.size(); });
    // Look for movements that several of them share before taking them one by one.
    for (int round = 0; round < 6; round++) {
      std::vector<Pair> sure, part; u32 n = 0; for (auto *t : lost) if (!t->m->soft && !t->done && n < 40) { auto& m = load(*t); n++; every.resize(m.strips.size()); for (u32 k = 0; k < every.size(); k++) every[k] = k; names(m, every, part, true); const size_t hop = part.size() / 80 + 1; for (size_t k = 0; k < part.size(); k += hop) sure.push_back(part[k]); }
      if (n < 2 || sure.size() < 6) break; Map a; if (!solve(*sure[0].m, sure, sure[0].m == nullptr ? Map{} : base(lost), a)) break; std::shared_ptr<Body> b; u32 moved = 0;
      for (auto *t : lost) if (!t->m->soft && !t->done) { auto& m = load(*t); took.clear(); const u32 all = present(m); if (all && likely(m, a) && claim(m, a, took) * 2 >= all) { if (!b) b = std::make_shared<Body>(Body{ a, t->body->before, m.step }); std::vector<Thing *> none; keep(*t, b, took, none); t->done = true; moved++; } else for (auto& p : took) S[p.seen].used = false; }
      if (!moved) break; note(*b);
    }
    for (auto *t : lost) if (!t->m->soft && !t->done) apart(*t); for (auto *t : lost) if (t->m->soft) bend(*t);
  }
  static Map base(const std::vector<Thing *>& l) { for (auto *t : l) if (!t->m->soft) return t->body->before; return {}; }
  // Sharpen the fit over everything in the body, so that it never wanders.
  void refine(std::vector<Thing *>& set, Body& body, std::vector<Pair>& pairs, std::vector<Thing *>& lost) {
    pairs.clear(); double e = 0; u32 all = 0, exact = 0; for (auto *t : set) if (!t->m->soft) all += u32(t->m->strips.size()); const u32 hop = all / 600 + 1; u32 n = 0;
    for (auto *t : set) if (!t->m->soft) { const auto& m = load(*t); for (u32 i = 0; i < m.strips.size(); i++) { if (n++ % hop) continue; const i32 q = match(m, m.strips[i], body.a, m.strips[i].at, tolerance * 3); if (q >= 0) { pairs.push_back({ i, u32(q), &m }); const double w = worst(m, m.strips[i], S[q], body.a); exact += w < 0.02; e = std::max(e, w); } } }
    // Things laid flat on the screen must stay exactly where they are, or layers at one depth would change places.
    if (exact * 20 > pairs.size() && !std::memcmp(body.a.m, body.before.m, sizeof body.a.m)) {
      std::erase_if(set, [&](Thing *t) { if (t->m->soft) return false; const auto& m = load(*t); double sum = 0; u32 k = 0; for (u32 i = 0; i < m.strips.size() && k < 40; i += u32(m.strips.size() / 40 + 1)) { const i32 q = match(m, m.strips[i], body.a, m.strips[i].at, tolerance * 3); if (q >= 0) { sum += worst(m, m.strips[i], S[q], body.a); k++; } } if (sum <= k * 0.05) return false; t->strict = true; lost.push_back(t); return true; }); return;
    }
    Map a; if (e > 0.05 && pairs.size() > 2 && solve(*set[0]->m, pairs, body.a, a)) body.a = a;
  }
  void note(const Body& b) { Map i; if (!b.before.inverse(i)) return; const Map d = i.then(b.a); for (const auto& q : moved) if (!std::memcmp(q.m, d.m, sizeof d.m)) return; if (moved.size() < 24) moved.push_back(d); }
  void keep(Thing& t, std::shared_ptr<Body> body, const std::vector<Pair>& took, std::vector<Thing *>& lost) {
    auto& m = *t.m; (void)lost; Thing o{ &m, body }; o.order = S[took[0].seen].poly; for (const auto& p : took) o.order = std::min(o.order, S[p.seen].poly); std::vector<i32> at(m.strips.size(), -1); for (const auto& p : took) at[p.strip] = i32(p.seen);
    // Corners may have new colors, as when the game lights them itself.
    bool a = false, b = false; for (const auto& p : took) { const auto& s = m.strips[p.strip]; for (u32 i = 0; i < s.count; i++) { const auto& q = V[S[p.seen].first + i]; const u32 k = m.slot[s.first + i]; a |= far(m.col[k], q.col); b |= far(m.spc[k], q.spc); } }
    // Corners that looked the same when the model was made may now differ. It is then made again with each strip on its own.
    if (a || b) if (clash(m, took, nullptr)) { loosen(m); rebuild(m, took, body, false); return; }
    if (a || b) { if (m.last == now) { /* a second copy with its own colors */ } else { for (const auto& p : took) { const auto& s = m.strips[p.strip]; for (u32 i = 0; i < s.count; i++) { const auto& q = V[S[p.seen].first + i]; const u32 k = m.slot[s.first + i]; m.col[k] = q.col; m.spc[k] = q.spc; } } edited(m, (a ? 2 : 0) | (b ? 4 : 0)); } }
    for (const auto& p : took) body->near = std::min(body->near, S[p.seen].lo); missing(o, m, at, body->a, t.away); o.at = std::move(at); m.tex = m.mat.tex = polyAt[S[took[0].seen].poly].tex; m.last = body->last = now; stats.rigid += took.size(); things.push_back(std::move(o));
  }
  void loosen(const Model& m) { for (const auto& s : m.strips) loose.insert(s.key); }
  bool clash(const Model& m, const std::vector<Pair>& took, const Map *back) const {
    std::vector<i32> first(m.pos.size(), -1); for (const auto& p : took) { const auto& s = m.strips[p.strip]; for (u32 i = 0; i < s.count; i++) { const u32 k = m.slot[s.first + i], q = S[p.seen].first + i; if (first[k] < 0) { first[k] = i32(q); continue; } const auto &x = V[first[k]], &y = V[q]; if (far(x.col, y.col) || far(x.spc, y.spc) || (back && off(pts[first[k]], pts[q]) > tolerance)) return true; } } return false;
  }
  static bool far(u32 a, u32 b) { for (int i = 0; i < 32; i += 8) if (std::abs(int(a >> i & 255) - int(b >> i & 255)) > 3) return true; return false; }
  // Strips that are not in the picture: out of view, turned away, cut by the near plane, or really gone.
  void missing(Thing& o, Model& m, const std::vector<i32>& at, const Map& a, bool away) {
    o.away = away; bool turned = false;
    for (u32 i = 0; i < at.size(); i++) if (at[i] < 0) {
      const auto& s = m.strips[i]; int sides = 15; bool near = false; double area = 0; P3 p[2]; double x[3], y[3];
      for (u32 j = 0; j < s.count; j++) { const P3 q = a(m.at(s.first + j)); near |= cut > 0 && o.body->near > cut * 0.99 && q.w < cut * 1.003; const double w = std::max(q.w, 1e-12), X = q.x / w * ZOOM + width / 2, Y = q.y / w * ZOOM + height / 2; sides &= (X <= 0.5) | (X >= width - 0.5) << 1 | (Y <= 0.5) << 2 | (Y >= height - 0.5) << 3; x[j % 3] = X; y[j % 3] = Y; if (j > 1) { const int A = (j - 2) % 3, B = (j - 1) % 3, C = j % 3; area += (j & 1 ? -1 : 1) * ((x[B] - x[A]) * (y[C] - y[A]) - (x[C] - x[A]) * (y[B] - y[A])); } } (void)p;
      if (near) { behind.push_back({ &m, i, a, things.size() }); continue; } if (sides || std::abs(area) < 1) continue;
      if (m.front && s.side && (area > 0) != (s.side > 0)) { turned = true; continue; } o.gone.push_back(i);
    }
    o.away |= turned && m.front;
  }
  // One thing on its own. It may turn out to be several that move apart, or one that bends.
  void apart(Thing& t) {
    auto& m = load(t); const bool tiny = m.pos.size() < 14; std::vector<Pair> pairs, took; std::vector<u32> left(m.strips.size()); for (u32 i = 0; i < left.size(); i++) left[i] = i; const u32 total = present(m); u32 done = 0; if (!total) return;
    for (const auto& b : bodies()) { if (t.strict && !std::memcmp(b->a.m, b->before.m, sizeof b->a.m)) continue; took.clear(); if (likely(m, b->a) && claim(m, b->a, took) * 2 >= total) { std::vector<Thing *> none; keep(t, b, took, none); return; } for (auto& p : took) S[p.seen].used = false; took.clear(); }
    for (const auto& d : moved) { const Map a = t.body->before.then(d); if (likely(m, a) && claim(m, a, took) * 2 >= total) { auto b = std::make_shared<Body>(Body{ a, t.body->before, m.step }); std::vector<Thing *> none; keep(t, b, took, none); return; } for (auto& p : took) S[p.seen].used = false; took.clear(); }
    // A handful of corners fits almost any movement. The first time one is lost, let it join the world afresh. If it is lost again, it does move.
    if (tiny) { bool again = true; for (auto& s : m.strips) again &= !rovers.insert(s.key).second; if (!again) return; }
    if (bends(m)) { names(m, left, pairs, false); soften(m, pairs, *t.body); return; }
    for (int part = 0; part < 12 && left.size(); part++) {
      names(m, left, pairs, true); if (pairs.size() < 2) names(m, left, pairs, false); if (pairs.empty()) break; Map a; if (!solve(m, pairs, t.body->before, a)) break; const u32 n = claim(m, a, took, &left); std::vector<u32> own; for (auto& p : took) for (u32 j = 0; j < m.strips[p.strip].count; j++) own.push_back(m.slot[m.strips[p.strip].first + j]); std::sort(own.begin(), own.end()); own.erase(std::unique(own.begin(), own.end()), own.end());
      // Any four points fit some change, so a few strips agreeing proves nothing.
      if (!n || (n * 10 < pairs.size() * 9 && (own.size() < 14 || n * 12 < pairs.size()))) { for (auto& p : took) S[p.seen].used = false; if (pairs.size() >= 4) soften(m, pairs, *t.body); break; }
      auto b = std::make_shared<Body>(Body{ a, t.body->before, m.step }); note(*b); done += n;
      if (n * 10 >= pairs.size() * 9 && part == 0) { std::vector<Thing *> none; keep(t, b, took, none); return; }
      rebuild(m, took, b, false); std::vector<char> gone(m.strips.size()); for (auto& p : took) gone[p.strip] = 1; std::erase_if(left, [&](u32 i) { return gone[i]; });
    }
  }
  std::vector<std::shared_ptr<Body>> bodies() const { std::vector<std::shared_ptr<Body>> o; for (const auto& t : things) if (std::find(o.begin(), o.end(), t.body) == o.end()) { o.push_back(t.body); if (o.size() > 12) break; } return o; }
  void soften(Model& m, const std::vector<Pair>& pairs, const Body& body) { std::vector<Pair> free; for (auto& p : pairs) if (!S[p.seen].used) { S[p.seen].used = true; free.push_back(p); } if (free.empty()) return; (void)m; (void)body; std::vector<u32> seen; for (auto& p : free) seen.push_back(p.seen); for (u32 i : seen) bendy.insert(S[i].key); std::sort(seen.begin(), seen.end()); make(seen, world && world->last == now ? world : std::make_shared<Body>(Body{ {}, {}, 0 }), true, 2); }
  // A few strips of a model become a model of their own.
  void rebuild(Model&, const std::vector<Pair>& took, std::shared_ptr<Body> b, bool soft) { std::vector<u32> seen; for (auto& p : took) seen.push_back(p.seen); std::sort(seen.begin(), seen.end()); make(seen, b, soft, b ? 1 : 3); }
  // Something that bends: the same corners in new places. Only the places are sent.
  void bend(Thing& t) {
    auto& m = load(t); std::vector<Pair> pairs; std::vector<u32> every(m.strips.size()); for (u32 i = 0; i < every.size(); i++) every[i] = i; names(m, every, pairs, false); if (pairs.size() * 8 < every.size()) return; m.age++;
    if (m.age < 5 || (m.age + m.id) % 16 == 0) { Map a; std::vector<Pair> took; for (const auto& b : bodies()) { if (b == world && likely(m, b->a) && claim(m, b->a, took) * 10 >= pairs.size() * 9) { for (auto& s : m.strips) bendy.erase(s.key); rebuild(m, took, b->step > 0 && b->step < m.step ? b : nullptr, false); return; } for (auto& p : took) S[p.seen].used = false; took.clear(); } if (!bends(m) && solve(m, pairs, t.body->a, a)) { if (claim(m, a, took) * 10 >= every.size() * 9) { rebuild(m, took, nullptr, false); return; } for (auto& p : took) S[p.seen].used = false; } }
    Map back; if (!t.body->a.inverse(back)) return;
    if (clash(m, pairs, &back)) { loosen(m); for (auto& p : pairs) S[p.seen].used = true; rebuild(m, pairs, t.body, true); return; }
    std::vector<i32> at(m.strips.size(), -1); bool color = false, second = false, place = false; Thing o{ &m, t.body }; o.order = ~0u;
    std::vector<char> set(m.pos.size()); auto next = m.pos; double e = 0;
    for (auto& p : pairs) { S[p.seen].used = true; at[p.strip] = i32(p.seen); o.order = std::min(o.order, S[p.seen].poly); const auto& s = m.strips[p.strip]; for (u32 i = 0; i < s.count; i++) { const u32 k = m.slot[s.first + i], q = S[p.seen].first + i; if (set[k]) continue; set[k] = 1; const P3 c = back(pts[q]); next[k] = { i32(std::lround(c.x / m.step)), i32(std::lround(c.y / m.step)), i32(std::lround(c.w / m.step)) }; for (i32 v : next[k]) if (std::abs(v) > 1 << 26) return; e = std::max(e, off(t.body->a(m.at(s.first + i)), pts[q])); color |= far(m.col[k], V[q].col); second |= far(m.spc[k], V[q].spc); } }
    if (e > tolerance) { place = true; m.pos = std::move(next); }
    if (color || second) for (auto& p : pairs) { const auto& s = m.strips[p.strip]; for (u32 i = 0; i < s.count; i++) { const u32 k = m.slot[s.first + i], q = S[p.seen].first + i; m.col[k] = V[q].col; m.spc[k] = V[q].spc; } }
    if (place || color || second) edited(m, (place ? 1 : 0) | (color ? 2 : 0) | (second ? 4 : 0));
    for (u32 i = 0; i < at.size(); i++) { if (at[i] < 0) o.gone.push_back(i); } o.at = std::move(at); m.tex = m.mat.tex = polyAt[S[pairs[0].seen].poly].tex; m.last = now; t.body->last = now; stats.soft += pairs.size(); things.push_back(std::move(o));
  }
  // Strips nobody claimed may belong to a model from earlier, or be one more copy of a model in view.
  void recall() {
    std::vector<Pair> pairs, took; int tries = 0;
    for (u32 i = 0; i < S.size() && tries < 200; i++) { if (S[i].used) continue; const auto it = known.find(S[i].key); if (it == known.end()) continue; bool hit = false;
      for (size_t c = 0; c < it->second.size() && c < 6 && !hit; c++) { const auto f = models.find(it->second[c].first); if (f == models.end()) continue; if (f->second->soft) { if (f->second->last == now || world == nullptr || world->last != now) continue; if (present(*f->second) * 2 < f->second->strips.size()) continue; f->second->age = 8; Thing t{ f->second.get(), std::make_shared<Body>(*world) }; t.body->step = f->second->step; const size_t n = things.size(); tries++; bend(t); hit = things.size() > n; continue; } auto& m = *f->second; if (m.strips.size() < 2 && S[i].count < 4) continue;
        u32 j = i, k = it->second[c].second; pairs.clear(); while (j < S.size() && k < m.strips.size() && pairs.size() < 400) { if (S[j].used) { j++; continue; } if (S[j].key == m.strips[k].key) { pairs.push_back({ k, j }); j++; k++; continue; } u32 s = 1; while (s < 24 && k + s < m.strips.size() && m.strips[k + s].key != S[j].key) s++; if (s < 24 && k + s < m.strips.size()) k += s; else break; }
        u32 corners = 0; for (auto& p : pairs) corners += m.strips[p.strip].count; tries++; std::shared_ptr<Body> body; for (const auto& b : bodies()) if (pairs.size() && worst(m, m.strips[pairs[0].strip], S[pairs[0].seen], b->a) <= tolerance) { body = b; break; }
        if (!body) { if (corners < 14 && !rovers.contains(S[i].key)) continue; Map a; if (!solve(m, pairs, {}, a) || worst(m, m.strips[pairs[0].strip], S[pairs[0].seen], a) > tolerance) continue; body = std::make_shared<Body>(Body{ a, a, m.step }); }
        if (body->step != m.step) { auto b = std::make_shared<Body>(*body); b->step = m.step; body = b; }
        for (auto& s : m.strips) s.at = -1; if (claim(m, body->a, took) * 3 < pairs.size() || took.empty() || (m.strips.size() > 8 && took.size() * 6 < m.strips.size())) { for (auto& p : took) S[p.seen].used = false; continue; } Thing t{ &m, body }; std::vector<Thing *> none; keep(t, body, took, none); hit = true; }
    }
  }
  // The game cuts polygons at the near plane. The client does that itself, so pieces of a polygon it has are not needed.
  void cover() {
    for (auto& q : S) { if (q.used || !(polyAt[q.poly].pcw & 8)) continue;
      for (auto& g : behind) { const auto& s = g.m->strips[g.strip]; if (g.m->mat.tcw != polyAt[q.poly].tcw || g.m->mat.tsp != polyAt[q.poly].tsp || g.m->mat.isp != polyAt[q.poly].isp) continue; bool good = false;
        for (u32 t = 2; t < s.count && !good; t++) { P3 c[3]; double u[3], v[3]; for (int k = 0; k < 3; k++) { const u32 i = s.first + t - 2 + k; c[k] = g.a(g.m->at(i)); const auto& st = g.m->st[g.m->slot[i]]; u[k] = st[0] / double(g.m->su); v[k] = st[1] / double(g.m->sv); } const double d = (u[1] - u[0]) * (v[2] - v[0]) - (u[2] - u[0]) * (v[1] - v[0]); if (!(std::abs(d) > 1e-9)) continue; good = true; const double W = 8 << (polyAt[q.poly].tsp >> 3 & 7), H = 8 << (polyAt[q.poly].tsp & 7);
          for (u32 j = 0; j < q.count && good; j++) { const auto& z = V[q.first + j]; const double U = z.u * W - u[0], Y = z.v * H - v[0], a = (U * (v[2] - v[0]) - Y * (u[2] - u[0])) / d, b = (Y * (u[1] - u[0]) - U * (v[1] - v[0])) / d; if (a < -.02 || b < -.02 || a + b > 1.02) { good = false; break; } const P3 p{ c[0].x + a * (c[1].x - c[0].x) + b * (c[2].x - c[0].x), c[0].y + a * (c[1].y - c[0].y) + b * (c[2].y - c[0].y), c[0].w + a * (c[1].w - c[0].w) + b * (c[2].w - c[0].w) }, r = pts[q.first + j]; good = std::abs(p.w - r.w) < r.w * .03 && std::hypot(p.x - r.x, p.y - r.y) < r.w * 6 / ZOOM; } }
        if (good) { q.used = q.covered = g.shown = true; stats.covered++; break; } } }
    for (const auto& g : behind) if (!g.shown) things[g.thing].gone.push_back(g.strip); // no piece of it, so the game left it out
  }
  // Nothing that is wholly out of view needs to be known yet.
  bool outside(const Seen& q) const { int sides = 15; for (u32 j = 0; j < q.count; j++) { const auto& v = V[q.first + j]; sides &= (v.x <= -1) | (v.x >= width + 1) << 1 | (v.y <= -1) << 2 | (v.y >= height + 1) << 3; } return sides; }
  void birth() {
    std::vector<u32> run; double lo = 0, hi = 0; u32 corners = 0; const auto end = [&] { if (run.size()) { stats.fresh += run.size(); make(run, nullptr, false, 0); } run.clear(); corners = 0; };
    for (u32 i = 0; i < S.size(); i++) { if (S[i].used || outside(S[i])) continue; if (run.size() && (polyAt[S[i].poly].list == 2 && i != run.back() + 1 || S[i].mat != S[run.back()].mat && !like(S[i], S[run.back()]) || polyAt[S[i].poly].tex != polyAt[S[run.back()].poly].tex || corners > 40000 || S[i].lo < hi / 20000 || S[i].hi > lo * 20000)) end(); if (run.empty()) lo = 1e30, hi = 0; run.push_back(i); lo = std::min(lo, S[i].lo); hi = std::max(hi, S[i].hi); corners += S[i].count; } end();
  }
  bool like(const Seen& a, const Seen& b) const { const auto &p = polyAt[a.poly], &q = polyAt[b.poly]; return p.list == q.list && p.pass == q.pass && p.isp == q.isp && p.tsp == q.tsp && p.tcw == q.tcw && (p.pcw & 255) == (q.pcw & 255) && p.clip == q.clip; }
  void make(const std::vector<u32>& seen, std::shared_ptr<Body> body, bool soft, int why) {
    double hi = 0, lo = 1e30; for (u32 i : seen) { hi = std::max(hi, S[i].hi); lo = std::min(lo, S[i].lo); S[i].used = true; }
    // One grid for a whole body keeps surfaces that share corners exactly level. It has to be fine enough for the nearest and reach the farthest.
    double reach = hi; for (u32 i : seen) for (u32 j = 0; j < S[i].count; j++) { const auto& p = pts[S[i].first + j]; reach = std::max({ reach, std::abs(p.x), std::abs(p.y) }); }
    const auto fits = [&](const Body& b) { return b.last == now && b.step > 0 && b.step <= lo / 1500 && reach <= b.step * 2.5e7; };
    if (!body) { if (world && fits(*world)) body = world; else for (const auto& t : things) if (!t.m->soft && fits(*t.body)) { body = t.body; break; } } Map back; if (!body || !body->a.inverse(back)) { body = std::make_shared<Body>(); back = {}; }
    if (!(body->step > 0)) body->step = std::max(std::exp2(std::floor(std::log2(std::min(lo, hi / 64) / 2560))), std::exp2(std::ceil(std::log2(reach / 2.5e7)))); if (!world || world->last != now) world = body;
    auto own = std::make_unique<Model>(); auto& m = *own; m.id = ++ids; m.mat = polyAt[S[seen[0]].poly]; m.tex = m.mat.tex; m.soft = soft; m.step = soft ? std::exp2(std::round(std::log2(lo * 0.25 / ZOOM))) : body->step; if (soft) { auto b = std::make_shared<Body>(*body); body = b; }
    const float W = float(8 << (m.mat.tsp >> 3 & 7)), H = float(8 << (m.mat.tsp & 7)); float mu = 1, mv = 1; for (u32 i : seen) for (u32 j = 0; j < S[i].count; j++) { mu = std::max(mu, std::abs(V[S[i].first + j].u) * W); mv = std::max(mv, std::abs(V[S[i].first + j].v) * H); } m.su = 32; while (mu * m.su > 32000 && m.su > 1e-3f) m.su /= 2; m.sv = 32; while (mv * m.sv > 32000 && m.sv > 1e-3f) m.sv /= 2;
    struct Key { i32 x, y, z, s, t; u32 c, k, own; bool operator==(const Key&) const = default; }; struct Hash { size_t operator()(const Key& k) const { u64 h = mix(u32(k.x), u32(k.y)); h = mix(h, u32(k.z)); h = mix(h, u64(u32(k.s)) << 32 | u32(k.t)); return mix(mix(h, u64(k.c) << 32 | k.k), k.own); } }; std::unordered_map<Key, u32, Hash> same; int plus = 0, minus = 0;
    for (u32 i : seen) { const auto& q = S[i]; Strip s{ q.key, u32(m.slot.size()), q.count, u32(m.tris.size() / 3), q.side }; (q.side > 0 ? plus : minus) += q.side != 0; s.at = i32(i);
      const u32 own = loose.contains(q.key) ? i + 1 : 0;
      for (u32 j = 0; j < q.count; j++) { const auto& v = V[q.first + j]; const P3 c = back(pts[q.first + j]); const Key k{ i32(std::clamp(std::round(c.x / m.step), -6e7, 6e7)), i32(std::clamp(std::round(c.y / m.step), -6e7, 6e7)), i32(std::clamp(std::round(c.w / m.step), -6e7, 6e7)), i32(std::lround((m.mat.pcw & 8 ? v.u : 0) * W * m.su)), i32(std::lround((m.mat.pcw & 8 ? v.v : 0) * H * m.sv)), v.col, v.spc, own }; const auto [it, fresh] = same.emplace(k, u32(m.pos.size())); if (fresh) { m.pos.push_back({ k.x, k.y, k.z }); m.st.push_back({ k.s, k.t }); m.col.push_back(k.c); m.spc.push_back(k.k); } m.slot.push_back(it->second); }
      for (u32 j = 2; j < q.count; j++) { const u32 a = m.slot[s.first + j - 2], b = m.slot[s.first + j - 1], c = m.slot[s.first + j]; if (j & 1) m.tris.insert(m.tris.end(), { b, a, c }); else m.tris.insert(m.tris.end(), { a, b, c }); } m.strips.push_back(s); }
    m.front = plus && !minus ? 1 : minus && !plus ? -1 : 0; m.last = body->last = now; body->near = std::min(body->near, lo); for (u32 i = 0; i < m.strips.size(); i++) { auto& k = known[m.strips[i].key]; if (k.size() < 16) k.push_back({ m.id, i }); }
    Thing t{ &m, body }; t.order = m.mat.list == 0 ? polyAt == nullptr ? 0 : S[seen[0]].poly : S[seen[0]].poly; stats.why[why] += m.pos.size(); t.at.reserve(m.strips.size()); for (auto& q : m.strips) t.at.push_back(q.at); made(m); models.emplace(m.id, std::move(own)); things.push_back(std::move(t));
  }
  // See-through faces at the same depth show in the order the game sent them. If two things take turns, each turn is drawn on its own.
  void turns() {
    std::vector<std::array<u32, 3>> all; for (u32 t = 0; t < things.size(); t++) if (things[t].m->mat.list == 2) for (u32 i = 0; i < things[t].at.size(); i++) if (things[t].at[i] >= 0) all.push_back({ u32(things[t].at[i]), t, i });
    std::sort(all.begin(), all.end()); std::vector<u32> count(things.size()); u32 extra = 0; for (size_t i = 0; i < all.size(); i++) if (!i || all[i][1] != all[i - 1][1]) extra += count[all[i][1]]++ > 0; if (!extra || extra > 96) return;
    std::vector<Thing> more; for (size_t i = 0, e; i < all.size(); i = e) {
      for (e = i; e < all.size() && all[e][1] == all[i][1];) e++; const auto& from = things[all[i][1]]; if (count[all[i][1]] < 2) continue;
      Thing t{ from.m, from.body }; t.away = from.away; t.order = S[all[i][0]].poly; t.at.assign(from.at.size(), -1); std::vector<char> keep(from.at.size()); for (size_t k = i; k < e; k++) { keep[all[k][2]] = 1; t.at[all[k][2]] = i32(all[k][0]); }
      // What is only out of view stays with the first turn.
      if (t.order == from.order) for (u32 k = 0; k < keep.size(); k++) if (from.at[k] < 0 && std::find(from.gone.begin(), from.gone.end(), k) == from.gone.end()) keep[k] = 1;
      for (u32 k = 0; k < keep.size(); k++) if (!keep[k]) t.gone.push_back(k); t.part = true; more.push_back(std::move(t));
    }
    for (u32 t = 0; t < things.size(); t++) if (count[t] > 1) things[t].whole = true; for (auto& t : more) things.push_back(std::move(t));
  }
  void finish() {
    turns();
    for (auto& t : things) { std::sort(t.gone.begin(), t.gone.end()); for (u32 i : t.gone) { const auto& s = t.m->strips[i]; if (t.hide.size() && t.hide.back().first + t.hide.back().second == s.tri) t.hide.back().second += s.count - 2; else t.hide.push_back({ s.tri, s.count - 2 }); } }
    std::stable_sort(things.begin(), things.end(), [](auto& a, auto& b) { return a.order < b.order; });
    { std::unordered_map<Body *, u32> n; u32 most = 0; for (auto& t : things) if (!t.m->soft) { const u32 k = n[t.body.get()] += u32(t.m->strips.size()); if (k > most) { most = k; world = t.body; } } }
    if (now % 64) return; std::vector<u32> old; for (auto& [id, m] : models) if (now - m->last > (m->strips.size() > 20 ? 7200 : 600)) old.push_back(id);
    for (u32 id : old) { for (auto& s : models[id]->strips) { const auto it = known.find(s.key); if (it == known.end()) continue; std::erase_if(it->second, [&](auto& p) { return p.first == id; }); if (it->second.empty()) known.erase(it); } models.erase(id); gone(id); }
  }
};
}
