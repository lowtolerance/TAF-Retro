// SPDX-License-Identifier: GPL-2.0-or-later
// Writes what a game asks the GameCube's graphics chip to draw, before anything is moved to the screen: models in their own
// space, matrices, lamps, artwork and the chip's shading settings. Each record is a letter, a length and that many bytes.
//   X artwork: number, width, height, then red, green, blue, alpha for each pixel
//   B shading settings, each set once: number, then the words listed in look()
//   M a model: see model()         U new places, directions, colors or picture coordinates for one     G a model to forget
//   F one picture: see copy()      S sound: samples a second, then left and right                      V the same picture as Dolphin drew it
// RBI_TAP names the file, or "-" for standard output. RBI_KEYS names a file of "picture buttons x y cx cy" lines, or "-" for live
// input: ten bytes at a time, buttons in two, then stick x and y, C stick x and y, both triggers, and two spare.
// RBI_EVERY=60 adds every sixtieth picture as Dolphin drew it. RBI_END=600 stops after that many.
#include "VideoCommon/rbi_tap.h"
#include <xxhash.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <bit>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <thread>
#include <unistd.h>
#include <unordered_map>
#include <vector>
#include "Core/System.h"
#include "InputCommon/GCPadStatus.h"
#include "VideoCommon/BPMemory.h"
#include "VideoCommon/CPMemory.h"
#include "VideoCommon/FramebufferManager.h"
#include "VideoCommon/NativeVertexFormat.h"
#include "VideoCommon/PixelShaderManager.h"
#include "VideoCommon/TextureDecoder.h"
#include "VideoCommon/TextureInfo.h"
#include "VideoCommon/XFMemory.h"

namespace rbi
{
u32 loads = 1;
namespace
{
FILE* out;
FILE* keys;
bool live;
u32 every, last_picture, pictures, pressed;  // pressed: the buttons the game last saw
std::atomic<u64> held{0x0000808080800000ull};  // what the live caller holds: the eight bytes of GCPadStatus that matter, in order

struct Bytes
{
  std::vector<u8> b;
  template <class T>
  void put(const T* p, size_t n)
  {
    const auto* q = reinterpret_cast<const u8*>(p);
    b.insert(b.end(), q, q + n * sizeof(T));
  }
  void num(u32 v) { put(&v, 1); }
  void real(float v) { put(&v, 1); }
};
void send(char kind, const Bytes& r)
{
  const u32 n = u32(r.b.size());
  fputc(kind, out);
  fwrite(&n, 4, 1, out);
  if (fwrite(r.b.data(), 1, n, out) != n)
    _exit(0);  // nobody is listening any more
}
bool open()
{
  const char* name = getenv("RBI_TAP");
  if (!name)
    return false;
  if (!strcmp(name, "-"))
  {
    const int fd = dup(1);  // Dolphin may print; only records go to the real one
    dup2(2, 1);
    out = fdopen(fd, "wb");
  }
  else
    out = fopen(name, "wb");
  if (const char* k = getenv("RBI_KEYS"))
  {
    live = !strcmp(k, "-");
    if (live)
      std::thread([] {
        u8 q[10];
        for (size_t have = 0;;)
        {
          const ssize_t n = read(0, q + have, sizeof q - have);
          if (n <= 0)
            _exit(0);
          if ((have += size_t(n)) < sizeof q)
            continue;
          have = 0;
          u64 v;
          memcpy(&v, q, 8);
          held = v;
        }
      }).detach();
    else
      keys = fopen(k, "r");
  }
  if (const char* e = getenv("RBI_EVERY"))
    every = u32(atoi(e));
  if (const char* e = getenv("RBI_END"))
    last_picture = u32(atoi(e));
  return out != nullptr;
}

// ---- Artwork
struct Picture
{
  u32 id = 0, w = 0, h = 0;
};
constexpr u32 DRAWN = 0xffffffff;  // the game drew this one itself, so there is nothing to send
std::unordered_map<u64, Picture> pictures_known;
std::unordered_map<u64, Picture> recent;  // by where it is, until texture memory may have changed
std::unordered_map<u32, u64> drawn_to;    // address: what memory held when a picture was copied there
u32 recent_at = 0;
Picture picture(u32 map)
{
  const auto unit = bpmem.tex.GetUnit(map);
  if (recent_at != loads)
  {
    recent.clear();
    recent_at = loads;
  }
  const u32 name[] = {unit.texImage0.hex, unit.texImage1.hex, unit.texImage2.hex, unit.texImage3.hex,
                      unit.texTlut.hex};
  const u64 quick = XXH3_64bits(name, sizeof name);
  if (const auto it = recent.find(quick); it != recent.end())
    return it->second;
  const TextureInfo t = TextureInfo::FromStage(map);
  Picture p;
  if (t.IsDataValid())
  {
    u64 k = XXH3_64bits_withSeed(t.GetData(), t.GetTextureSize(),
                                 u64(t.GetRawWidth()) << 40 | u64(t.GetRawHeight()) << 20 | u64(t.GetTextureFormat()));
    if (const auto it = drawn_to.find(t.GetRawAddress()); it != drawn_to.end() && !t.IsFromTmem())
    {
      const u64 now = XXH3_64bits(t.GetData(), std::min<size_t>(t.GetTextureSize(), 1024));
      if (!it->second)
        it->second = now;  // first look since the copy. Memory itself is never written here
      if (it->second == now)
        return recent[quick] = {DRAWN, t.GetRawWidth(), t.GetRawHeight()};
      drawn_to.erase(it);
    }
    if (t.GetPaletteSize())
      k = XXH3_64bits_withSeed(t.GetTlutAddress(), *t.GetPaletteSize(), k + u64(t.GetTlutFormat()));
    if (t.IsFromTmem() && t.GetTextureFormat() == TextureFormat::RGBA8)
      k = XXH3_64bits_withSeed(t.GetTmemOddAddress(), t.GetTextureSize() / 2, k);
    const auto [it, fresh] = pictures_known.emplace(k, Picture{u32(pictures_known.size() + 1), t.GetRawWidth(), t.GetRawHeight()});
    p = it->second;
    if (fresh)
    {
      const u32 W = t.GetExpandedWidth(), H = t.GetExpandedHeight();
      std::vector<u32> all(size_t(W) * H + 16);
      if (t.IsFromTmem() && t.GetTextureFormat() == TextureFormat::RGBA8)
        TexDecoder_DecodeRGBA8FromTmem(reinterpret_cast<u8*>(all.data()), t.GetData(), t.GetTmemOddAddress(), int(W), int(H));
      else
        TexDecoder_Decode(reinterpret_cast<u8*>(all.data()), t.GetData(), int(W), int(H), t.GetTextureFormat(),
                          t.GetTlutAddress(), t.GetTlutFormat());
      Bytes r;
      r.num(p.id);
      r.num(p.w);
      r.num(p.h);
      for (u32 y = 0; y < p.h; y++)
        r.put(all.data() + size_t(y) * W, p.w);
      send('X', r);
    }
  }
  return recent[quick] = p;
}

// ---- Models
enum : u32
{
  NORMAL = 1,
  COLOR0 = 2,
  COLOR1 = 4,
  NODES = 8,
  UV0 = 16
};
struct Chunk
{
  int primitive, count, stride;
  size_t at;
};
struct Run  // primitives that share every setting, and so become one model
{
  bool any = false;
  u32 look = 0, need = 0;
  PortableVertexDeclaration how;
  std::vector<u8> raw;
  std::vector<Chunk> chunks;
  std::array<u32, 8> tex{};
  Bytes state;
};
struct Corner
{
  float pos[3], nrm[3], uv[8][2];
  u32 col[2], node;
};
struct Model
{
  u32 id = 0;
  u64 raw = 0;
  int exp = 0;
  std::array<int, 8> uvexp{};
  std::vector<std::array<s32, 3>> pos;
  std::vector<std::array<s8, 4>> nrm;
  std::array<std::vector<u32>, 2> col;
  std::array<std::vector<std::array<s32, 2>>, 8> uv;
  std::vector<u32> nodes;  // which of the chip's matrices each number stands for
  u32 used = 0;            // the last picture that showed it
};
std::unordered_map<u32, Model> models;
std::unordered_map<u64, u32> by_raw;      // exactly these bytes
std::unordered_map<u64, u32> by_slot;     // the same piece of the drawing list last time: a model that may have changed shape
std::unordered_map<u64, u32> slot_count;  // in this picture
u32 model_ids = 0;
Run run;
Bytes draws;
u32 draw_count = 0, skipped_lines = 0, passes = 0;
std::unordered_map<u64, u32> looks;

u64 mix(u64 h, u64 v)
{
  h = (h ^ v) * 0x9e3779b97f4a7c15ull;
  return h ^ h >> 29;
}
// The coarsest power of two that loses nothing, or a fine enough one.
template <class F>
int grain(size_t n, int bits, F value)
{
  double most = 0;
  for (size_t i = 0; i < n; i++)
    most = std::max(most, std::abs(double(value(i))));
  if (!(most > 0) || !std::isfinite(most))
    return 0;
  const int top = int(std::ceil(std::log2(most)));
  for (int e = top - 4; e > top - bits; e -= 2)
  {
    bool exact = true;
    for (size_t i = 0; i < n && exact; i++)
    {
      const double q = std::ldexp(double(value(i)), -e);
      exact = q == std::floor(q);
    }
    if (exact)
      return e;
  }
  return top - bits;
}
s32 whole(float v, int e)
{
  const double q = std::ldexp(double(v), -e);
  return std::isfinite(q) ? s32(std::clamp(std::round(q), -67108864.0, 67108864.0)) : 0;
}
void gather(std::vector<Corner>& c, std::vector<u32>& tris)
{
  const auto& h = run.how;
  for (const auto& k : run.chunks)
  {
    const u32 base = u32(c.size());
    for (int i = 0; i < k.count; i++)
    {
      const u8* p = run.raw.data() + k.at + size_t(i) * k.stride;
      Corner v{};
      memcpy(v.pos, p + h.position.offset, size_t(h.position.components) * 4);
      if (run.need & NORMAL)
        memcpy(v.nrm, p + h.normals[0].offset, 12);
      for (int j = 0; j < 2; j++)
        if (run.need & (COLOR0 << j))
          memcpy(&v.col[j], p + h.colors[j].offset, 4);
      for (int j = 0; j < 8; j++)
        if (run.need & (UV0 << j))
          memcpy(v.uv[j], p + h.texcoords[j].offset, size_t(std::min(h.texcoords[j].components, 2)) * 4);
      if (run.need & NODES)
        v.node = p[h.posmtx.offset] & 63;
      c.push_back(v);
    }
    auto tri = [&](int i, int j, int l) { tris.insert(tris.end(), {base + i, base + j, base + l}); };
    switch (k.primitive)
    {
    case 0:
    case 1:
      for (int i = 0; i + 3 < k.count; i += 4)
      {
        tri(i, i + 1, i + 2);
        tri(i, i + 2, i + 3);
      }
      if (k.count % 4 == 3)  // the chip draws three left over as a triangle
        tri(k.count - 3, k.count - 2, k.count - 1);
      break;
    case 2:
      for (int i = 0; i + 2 < k.count; i += 3)
        tri(i, i + 1, i + 2);
      break;
    case 3:
      for (int i = 0; i + 2 < k.count; i++)
        i & 1 ? tri(i + 1, i, i + 2) : tri(i, i + 1, i + 2);
      break;
    default:
      for (int i = 1; i + 1 < k.count; i++)
        tri(0, i, i + 1);
    }
  }
  // Corners shared by neighbors are kept once.
  std::vector<u32> to(c.size());
  std::unordered_multimap<u64, u32> seen;
  seen.reserve(c.size());
  size_t n = 0;
  for (size_t i = 0; i < c.size(); i++)
  {
    const u64 k = XXH3_64bits(&c[i], sizeof(Corner));
    const auto [a, b] = seen.equal_range(k);
    u32 found = ~0u;
    for (auto it = a; it != b && found == ~0u; ++it)
      if (!memcmp(&c[it->second], &c[i], sizeof(Corner)))
        found = it->second;
    if (found == ~0u)
    {
      c[n] = c[i];
      found = u32(n);
      seen.emplace(k, u32(n++));
    }
    to[i] = found;
  }
  c.resize(n);
  size_t m = 0;
  for (size_t i = 0; i < tris.size(); i += 3)
  {
    const u32 a = to[tris[i]], b = to[tris[i + 1]], d = to[tris[i + 2]];
    if (a == b || b == d || a == d)
      continue;
    tris[m++] = a;
    tris[m++] = b;
    tris[m++] = d;
  }
  tris.resize(m);
}
void fill(Model& m, const std::vector<Corner>& c, int exp, const std::array<int, 8>& uvexp)
{
  const size_t n = c.size();
  m.exp = exp;
  m.uvexp = uvexp;
  m.pos.resize(n);
  if (run.need & NORMAL)
    m.nrm.resize(n);
  for (size_t i = 0; i < n; i++)
  {
    for (int j = 0; j < 3; j++)
      m.pos[i][j] = whole(c[i].pos[j], exp);
    if (run.need & NORMAL)
    {
      const float *q = c[i].nrm, len = std::sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2]);
      for (int j = 0; j < 3; j++)
        m.nrm[i][j] = len > 0 ? s8(std::lround(q[j] / len * 127)) : s8(0);
    }
  }
  for (int j = 0; j < 2; j++)
    if (run.need & (COLOR0 << j))
    {
      m.col[j].resize(n);
      for (size_t i = 0; i < n; i++)
        m.col[j][i] = c[i].col[j];
    }
  for (int j = 0; j < 8; j++)
    if (run.need & (UV0 << j))
    {
      m.uv[j].resize(n);
      for (size_t i = 0; i < n; i++)
        m.uv[j][i] = {whole(c[i].uv[j][0], uvexp[j]), whole(c[i].uv[j][1], uvexp[j])};
    }
}
// Finds the model for the finished run, or makes one, or changes the one that was in its place. Zero if there is nothing to draw.
u32 model()
{
  u64 raw = mix(run.need, XXH3_64bits(&run.how, sizeof run.how));
  for (const auto& k : run.chunks)
    raw = mix(mix(raw, u64(k.primitive) << 32 | u32(k.count)), XXH3_64bits(run.raw.data() + k.at, size_t(k.count) * k.stride));
  if (const auto it = by_raw.find(raw); it != by_raw.end())
  {
    if (it->second)
      models[it->second].used = pictures;
    return it->second;
  }
  std::vector<Corner> c;
  std::vector<u32> tris;
  gather(c, tris);
  if (tris.empty() || c.size() > 65535)
    return by_raw[raw] = 0;
  std::vector<u32> nodes;
  if (run.need & NODES)
    for (auto& v : c)
    {
      size_t at = std::find(nodes.begin(), nodes.end(), v.node) - nodes.begin();
      if (at == nodes.size())
        nodes.push_back(v.node);
      v.node = u32(at);
    }
  u64 slot = mix(mix(run.look, run.need), c.size());
  slot = mix(slot, XXH3_64bits(tris.data(), tris.size() * 4));
  slot = mix(slot, XXH3_64bits(run.tex.data(), sizeof run.tex));
  for (const auto& v : c)
    slot = mix(slot, v.node);
  slot = mix(slot, slot_count[slot]++);
  if (const auto it = by_slot.find(slot); it != by_slot.end())
    if (const auto at = models.find(it->second); at != models.end() && at->second.used != pictures && at->second.used + 2 >= pictures)
    {
      Model& m = at->second;
      Model now;
      fill(now, c, m.exp, m.uvexp);
      const u32 what = (now.pos != m.pos ? 1 : 0) | (now.nrm != m.nrm ? 2 : 0) | (now.col[0] != m.col[0] ? 4 : 0) |
                       (now.col[1] != m.col[1] ? 8 : 0);
      u32 coords = 0;
      for (int j = 0; j < 8; j++)
        if (now.uv[j] != m.uv[j])
          coords |= 16u << j;
      Bytes r;
      r.num(m.id);
      r.num(what | coords);
      r.num(u32(c.size()));
      if (what & 1)
        r.put(now.pos.data(), c.size());
      if (what & 2)
        r.put(now.nrm.data(), c.size());
      for (int j = 0; j < 2; j++)
        if (what & (4u << j))
          r.put(now.col[j].data(), c.size());
      for (int j = 0; j < 8; j++)
        if (coords & (16u << j))
          r.put(now.uv[j].data(), c.size());
      if (what | coords)
        send('U', r);
      by_raw.erase(m.raw);
      now.id = m.id;
      now.raw = raw;
      now.used = pictures;
      now.nodes = nodes;
      m = std::move(now);
      return by_raw[raw] = m.id;
    }
  const u32 id = ++model_ids;
  Model& m = models[id];
  std::array<int, 8> uvexp{};
  for (int j = 0; j < 8; j++)
    if (run.need & (UV0 << j))
      uvexp[j] = grain(c.size() * 2, 18, [&](size_t i) { return c[i / 2].uv[j][i & 1]; });
  fill(m, c, grain(c.size() * 3, 18, [&](size_t i) { return c[i / 3].pos[i % 3]; }), uvexp);
  m.id = id;
  m.raw = raw;
  m.used = pictures;
  m.nodes = nodes;
  by_raw[raw] = by_slot[slot] = id;
  Bytes r;
  r.num(id);
  r.num(run.need);
  r.num(u32(c.size()));
  r.num(u32(tris.size() / 3));
  r.num(u32(m.exp));
  for (int e : m.uvexp)
    r.num(u32(e));
  r.put(m.pos.data(), m.pos.size());
  r.put(m.nrm.data(), m.nrm.size());
  for (auto& q : m.col)
    r.put(q.data(), q.size());
  if (run.need & NODES)
    for (const auto& v : c)
      r.num(v.node);
  for (auto& q : m.uv)
    r.put(q.data(), q.size());
  r.put(tris.data(), tris.size());
  send('M', r);
  return id;
}

// ---- Settings
u32 stages() { return bpmem.genMode.numtevstages + 1; }
// The words, in order: 0 general mode, 1 coordinates, 2 color channels, 3 depth, 4 blending, 5 fixed alpha, 6 pixel format,
// 7 alpha test, 8 to 12 fog, 13 two-step coordinates, 14 to 17 lighting for both channels, 18 to 25 stage inputs,
// 26 to 33 constants and swaps, 34 to 41 coordinate sources, 42 to 49 their second step, 50 to 57 artwork modes,
// 58 to 89 stages, 90 to 105 bent coordinates, 106 and 107 depth from artwork.
constexpr u32 WORDS = 108;
std::array<u32, WORDS> look()
{
  std::array<u32, WORDS> w{};
  const u32 n = stages();
  w[0] = bpmem.genMode.hex;
  w[1] = xfmem.numTexGen.hex;
  w[2] = xfmem.numChan.hex;
  w[3] = bpmem.zmode.hex;
  w[4] = bpmem.blendmode.hex;
  w[5] = bpmem.dstalpha.hex;
  w[6] = bpmem.zcontrol.hex;
  w[7] = bpmem.alpha_test.hex;
  const auto& f = bpmem.fog;
  if (u32(f.c_proj_fsel.fsel.Value()))
  {
    w[8] = std::bit_cast<u32>(f.GetA());
    w[9] = f.b_magnitude;
    w[10] = f.b_shift;
    w[11] = std::bit_cast<u32>(f.GetC());
    w[12] = f.color.hex & 0xffffff;
    w[13] = f.c_proj_fsel.hex >> 20 << 20;
  }
  w[13] |= xfmem.dualTexTrans.enabled ? 1 : 0;
  for (int i = 0; i < 2; i++)
  {
    w[14 + i] = xfmem.color[i].hex;
    w[16 + i] = xfmem.alpha[i].hex;
  }
  for (u32 i = 0; i < 8; i++)
  {
    if (i * 2 < n)
      w[18 + i] = bpmem.tevorders[i].hex & (i * 2 + 1 < n ? 0xffffff : 0xfff);
    w[26 + i] = bpmem.tevksel.ksel[i].hex;
    if (i < xfmem.numTexGen.numTexGens)
    {
      w[34 + i] = xfmem.texMtxInfo[i].hex;
      w[42 + i] = xfmem.dualTexTrans.enabled ? xfmem.postMtxInfo[i].hex & 0x100 : 0;
    }
  }
  for (u32 i = 0; i < n; i++)
  {
    w[58 + i * 2] = bpmem.combiners[i].colorC.hex & 0xffffff;
    w[59 + i * 2] = bpmem.combiners[i].alphaC.hex & 0xffffff;
    w[90 + i] = bpmem.genMode.numindstages ? bpmem.tevind[i].hex : 0;
    const auto& o = bpmem.tevorders[i / 2];
    if (o.getEnable(i & 1))
      w[50 + o.getTexMap(i & 1)] = bpmem.tex.GetUnit(o.getTexMap(i & 1)).texMode0.hex;
  }
  w[106] = bpmem.ztex1.hex;
  w[107] = bpmem.ztex2.hex;
  return w;
}
void row(Bytes& r, const float* m) { r.put(m, 4); }
// Everything about the next run except its corners.
void prepare()
{
  const u32 n = stages();
  const auto w = look();
  const u64 k = XXH3_64bits(w.data(), sizeof w);
  const auto [it, fresh] = looks.emplace(k, u32(looks.size()));
  if (fresh)
  {
    Bytes r;
    r.num(it->second);
    r.put(w.data(), w.size());
    send('B', r);
  }
  run.look = it->second;
  // Which coordinates and artwork the stages really use, and which corner values those and the lamps need.
  u32 maps = 0, coords = 0, chans = 0;
  for (u32 i = 0; i < n; i++)
  {
    const auto& o = bpmem.tevorders[i / 2];
    if (o.getEnable(i & 1))
    {
      maps |= 1u << o.getTexMap(i & 1);
      coords |= 1u << o.getTexCoord(i & 1);
    }
    const u32 c = u32(o.getColorChan(i & 1));
    if (c < 2)
      chans |= 1u << c;
  }
  u32 need = 0;
  for (u32 i = 0; i < 8; i++)
    if (coords >> i & 1 && i < xfmem.numTexGen.numTexGens)
    {
      const auto& t = xfmem.texMtxInfo[i];
      const u32 from = u32(t.sourcerow.Value());
      if (t.texgentype == TexGenType::Color0)
        chans |= 1;
      else if (t.texgentype == TexGenType::Color1)
        chans |= 2;
      else if (from == 1)
        need |= NORMAL;
      else if (from >= 5 && from < 13)
        need |= UV0 << (from - 5);
    }
  u32 lamps = 0;
  for (u32 i = 0; i < 2; i++)
    if (chans >> i & 1 && i < xfmem.numChan.numColorChans)
      for (const auto& c : {xfmem.color[i], xfmem.alpha[i]})
      {
        if (c.matsource == MatSource::Vertex || (c.enablelighting && c.ambsource == AmbSource::Vertex))
          need |= COLOR0 << i;
        if (c.GetFullLightMask())
          need |= NORMAL, lamps |= c.GetFullLightMask();
      }
  const auto& h = run.how;
  if (!h.normals[0].enable)
    need &= ~u32(NORMAL);
  for (int i = 0; i < 2; i++)
    if (!h.colors[i].enable)
      need &= ~(COLOR0 << i);
  for (int i = 0; i < 8; i++)
    if (!h.texcoords[i].enable)
      need &= ~(UV0 << i);
  if (h.posmtx.enable)
    need |= NODES;
  run.need = need;
  Bytes& r = run.state;
  r.b.clear();
  for (u32 i = 0; i < 8; i++)
  {
    const Picture p = maps >> i & 1 ? picture(i) : Picture{};
    run.tex[i] = p.id;
    r.num(p.id);
  }
  const auto& c = Core::System::GetInstance().GetPixelShaderManager().constants;
  for (const auto& q : c.colors)
    for (int j = 0; j < 4; j++)
      r.num(u32(q[j]));
  for (const auto& q : c.kcolors)
    for (int j = 0; j < 4; j++)
      r.num(u32(q[j]));
  for (int i = 0; i < 2; i++)
  {
    r.num(xfmem.ambColor[i]);
    r.num(xfmem.matColor[i]);
  }
  r.put(xfmem.projection.rawProjection.data(), 6);
  r.num(u32(xfmem.projection.type));
  r.put(&xfmem.viewport.wd, 6);
  const auto &a = bpmem.scissorTL, &b = bpmem.scissorBR;
  for (int v : {int(a.x), int(a.y), int(b.x) + 1, int(b.y) + 1, int(bpmem.scissorOffset.x << 1), int(bpmem.scissorOffset.y << 1)})
    r.num(u32(v));
  r.num(lamps);
  for (int i = 0; i < 8; i++)
    if (lamps >> i & 1)
    {
      const auto& l = xfmem.lights[i];
      for (int j = 3; j >= 0; j--)
        r.num(l.color[j]);
      r.put(l.cosatt, 3);
      r.put(l.distatt, 3);
      r.put(l.dpos, 3);
      r.put(l.ddir, 3);
    }
  // Coordinates: the matrix for each, its second step, and how many pixels one turn is.
  const u32 index[] = {xfmem.MatrixIndexA.Tex0MtxIdx, xfmem.MatrixIndexA.Tex1MtxIdx, xfmem.MatrixIndexA.Tex2MtxIdx,
                       xfmem.MatrixIndexA.Tex3MtxIdx, xfmem.MatrixIndexB.Tex4MtxIdx, xfmem.MatrixIndexB.Tex5MtxIdx,
                       xfmem.MatrixIndexB.Tex6MtxIdx, xfmem.MatrixIndexB.Tex7MtxIdx};
  coords &= (1u << xfmem.numTexGen.numTexGens) - 1;
  r.num(coords);
  for (u32 i = 0; i < 8; i++)
    if (coords >> i & 1)
    {
      const u32 at = std::min(index[i] * 4, 256u - 12), two = (xfmem.postMtxInfo[i].index & 63) * 4;
      r.put(xfmem.posMatrices + at, 12);
      for (u32 j = 0; j < 12; j++)
        r.real(xfmem.postMatrices[(two + j) & 255]);
      r.real(float(bpmem.texcoords[i].s.scale_minus_1 + 1));
      r.real(float(bpmem.texcoords[i].t.scale_minus_1 + 1));
    }
}
void finish()
{
  if (!run.any)
    return;
  run.any = false;
  const u32 id = model();
  if (id)
  {
    const Model& m = models[id];
    Bytes r;
    r.num(id);
    r.num(run.look);
    std::vector<u32> which = m.nodes;
    if (!(run.need & NODES))
      which = {xfmem.MatrixIndexA.PosNormalMtxIdx};
    // The matrices are read now, before any register changes again.
    r.num(u32(which.size()));
    for (u32 q : which)
      r.put(xfmem.posMatrices + std::min<u32>(q * 4, 256 - 12), 12);
    r.b.insert(r.b.end(), run.state.b.begin(), run.state.b.end());
    draws.num(u32(r.b.size()));
    draws.b.insert(draws.b.end(), r.b.begin(), r.b.end());
    draw_count++;
  }
  run.raw.clear();
  run.chunks.clear();
}
}  // namespace

bool on = open();

void vertices(const PortableVertexDeclaration& how, int primitive, const u8* data, int count)
{
  if (primitive > 4)
  {
    skipped_lines++;
    return;
  }
  if (bpmem.genMode.cull_mode == CullMode::All)
    return;
  if (run.any && (!(run.how == how) || run.raw.size() > (1u << 21)))
    finish();
  if (!run.any)
  {
    run.any = true;
    run.how = how;
    prepare();
  }
  run.chunks.push_back({primitive, count, how.stride, run.raw.size()});
  run.raw.insert(run.raw.end(), data, data + size_t(count) * how.stride);
}
void change()
{
  finish();
}
void copy(bool screen, int left, int top, int right, int bottom, u32 address, bool clear)
{
  finish();
  static u32 back = 0;  // the color the picture started from
  const u32 next = (bpmem.clearcolorAR & 0xff) << 16 | (bpmem.clearcolorGB & 0xffff) | (bpmem.clearcolorAR >> 8 & 0xff) << 24;
  if (!screen)
  {
    drawn_to[address] = 0;
    loads++;
    if (clear)
    {  // it was only ever artwork
      draws.b.clear();
      draw_count = 0;
      passes++;
      back = next;
    }
    return;
  }
  pictures++;
  Bytes r;
  for (u32 v : {pictures, back, u32(left), u32(top), u32(right), u32(bottom), passes, skipped_lines, draw_count, pressed})
    r.num(v);
  r.b.insert(r.b.end(), draws.b.begin(), draws.b.end());
  send('F', r);
  if (every && pictures % every == 0)
  {
    Bytes v;
    v.num(pictures);
    v.num(u32(right - left));
    v.num(u32(bottom - top));
    for (int y = top; y < bottom; y++)
      for (int x = left; x < right; x++)
      {
        const u32 q = g_framebuffer_manager->PeekEFBColor(u32(x), u32(y));
        v.put(&q, 1);
      }
    send('V', v);
  }
  if (live)
    fflush(out);
  draws.b.clear();
  draw_count = passes = skipped_lines = 0;
  slot_count.clear();
  loads++;
  if (clear)
    back = next;
  if (models.size() > 30000 || pictures % 1800 == 0)
  {
    std::erase_if(models, [&](auto& q) {
      if (q.second.used + 600 > pictures)
        return false;
      Bytes g;
      g.num(q.first);
      send('G', g);
      by_raw.erase(q.second.raw);
      return true;
    });
    std::erase_if(by_slot, [&](auto& q) { return !models.contains(q.second); });
  }
  if (last_picture && pictures >= last_picture)
  {
    fclose(out);
    _exit(0);
  }
}
void sound(const s16* samples, size_t count, u32 divisor)
{
  // Two bytes each, high first, right before left.
  Bytes r;
  r.real(float(54000000.0 * 2 / divisor));
  for (size_t i = 0; i < count; i++)
  {
    const auto* p = reinterpret_cast<const u8*>(samples + i * 2);
    const s16 v[] = {s16(p[2] << 8 | p[3]), s16(p[0] << 8 | p[1])};
    r.put(v, 2);
  }
  send('S', r);
}
bool pad(int port, GCPadStatus* o)
{
  if (!live && !keys)
    return false;
  *o = {};
  o->isConnected = port == 0;
  if (port)
    return true;
  o->stickX = o->stickY = o->substickX = o->substickY = 128;
  if (live)
  {
    const u64 v = held;
    u8 b[8];
    memcpy(b, &v, 8);
    o->button = u16(b[0] | b[1] << 8);
    o->stickX = b[2];
    o->stickY = b[3];
    o->substickX = b[4];
    o->substickY = b[5];
    o->triggerLeft = b[6];
    o->triggerRight = b[7];
  }
  else
  {
    static int now[6] = {0, 0, 128, 128, 128, 128}, next[6];
    auto line = [] { return fscanf(keys, "%i %i %i %i %i %i", next, next + 1, next + 2, next + 3, next + 4, next + 5) == 6; };
    static bool more = line();
    while (more && u32(next[0]) <= pictures)
    {
      std::copy(next, next + 6, now);
      more = line();
    }
    o->button = u16(now[1]);
    o->stickX = u8(now[2]);
    o->stickY = u8(now[3]);
    o->substickX = u8(now[4]);
    o->substickY = u8(now[5]);
  }
  pressed = o->button | (o->stickX < 64 ? 1u << 16 : 0) | (o->stickX > 192 ? 1u << 17 : 0);
  if (o->button & PAD_BUTTON_A)
    o->analogA = 255;
  if (o->button & PAD_BUTTON_B)
    o->analogB = 255;
  return true;
}
}  // namespace rbi
