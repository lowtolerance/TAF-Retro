// SPDX-License-Identifier: GPL-2.0-or-later
// Hands each finished drawing list to the frontend: polygons as the console sends them, before any sorting.
#pragma once
#include "rend/TexCache.h"
#include <xxhash.h>
#include <unordered_map>
struct TapPoly { u32 list, pass, first, count, isp, tsp, tcw, pcw, clip, tex; };
struct TapMod { u32 pass, translucent, first, count, isp, clip; };
struct TapFrame { u32 rtt, width, height, passes, autosort, fogRam, fogVert, fogDensity, alphaRef, background; float clampMin[4], clampMax[4]; u32 clipX, clipY, polys, verts, mods, tris; };
typedef void (*TapTexture)(u32 id, u32 w, u32 h, const void *rgba);
typedef void (*TapDraw)(const TapFrame *, const TapPoly *, const Vertex *, const TapMod *, const ModTriangle *, const u32 *fog);
extern "C" { __attribute__((visibility("default"))) TapTexture rbi_texture = nullptr; __attribute__((visibility("default"))) TapDraw rbi_draw = nullptr; }
namespace rbi {
struct Tex final : BaseTextureCacheData {
	u32 id = 0;
	Tex(TSP tsp, TCW tcw, int area) : BaseTextureCacheData(tsp, tcw, area) {}
	Tex(Tex&& o) : BaseTextureCacheData(std::move(o)), id(o.id) {}
	std::string GetId() override { return "tap"; }
	bool Force32BitTexture(TextureType) const override { return true; }
	void UploadToGPU(int w, int h, const u8 *p, bool mip, bool included) override {
		static std::unordered_map<u64, u32> known;
		std::vector<u32> flat;
		if (included) { size_t at = 0; for (int s = 1; s < w; s *= 2) at += size_t(s) * s; p += at * (gpuPalette ? 1 : 4); }
		if (gpuPalette) { // indices; the console looks colors up later
			const u32 base = tcw.PixelFmt == PixelPal4 ? tcw.PalSelect << 4 : (tcw.PalSelect >> 4) << 8;
			flat.resize(size_t(w) * h);
			for (size_t i = 0; i < flat.size(); i++) flat[i] = palette32_ram[(base + p[i]) & 1023];
			p = (const u8 *)flat.data();
		}
		const u64 k = XXH64(p, size_t(w) * h * 4, u64(w) << 16 | h);
		auto [it, fresh] = known.emplace(k, u32(known.size() + 1));
		id = it->second;
		if (fresh && rbi_texture) rbi_texture(id, w, h, p);
	}
};
static BaseTextureCache<Tex> cache;
static std::vector<TapPoly> polys;
static u32 texture(const PolyParam& p) {
	if (!p.pcw.Texture) return 0;
	Tex *t = cache.getTextureCacheData(p.tsp, p.tcw, 1); // area 1 keeps palettes on this side
	if (t->NeedsUpdate() && !t->Update()) return t->id;
	return t->id;
}
static void pass(const RenderPass& now, const RenderPass& before, rend_context& c) {
	if (!rbi_draw) return;
	const u32 n = u32(c.render_passes.size() - 1);
	if (!n) polys.clear();
	auto add = [&](u32 list, const std::vector<PolyParam>& v, u32 from, u32 to) {
		for (u32 i = from; i < to; i++) if (v[i].count > 2) polys.push_back({ list, n, v[i].first, v[i].count, v[i].isp.full, v[i].tsp.full, v[i].tcw.full, v[i].pcw.full, v[i].tileclip, texture(v[i]) });
	};
	add(0, c.global_param_op, before.op_count, now.op_count);
	add(1, c.global_param_pt, before.pt_count, now.pt_count);
	add(2, c.global_param_tr, before.tr_count, now.tr_count);
}
static void done(rend_context& c) {
	if (!rbi_draw) return;
	cache.CollectCleanup();
	std::vector<TapMod> mods;
	u32 a = 0, b = 0, n = 0, sorted = 0;
	for (const auto& p : c.render_passes) {
		for (; a < p.mvo_count; a++) { const auto& m = c.global_param_mvo[a]; mods.push_back({ n, 0, m.first, m.count, m.isp.full, m.tileclip }); }
		for (; b < p.mvo_tr_count; b++) { const auto& m = c.global_param_mvo_tr[b]; mods.push_back({ n, 1, m.first, m.count, m.isp.full, m.tileclip }); }
		if (p.autosort) sorted |= 1u << n;
		n++;
	}
	TapFrame f{};
	f.rtt = c.isRTT; f.width = c.framebufferWidth; f.height = c.framebufferHeight; f.passes = n; f.autosort = sorted;
	f.fogRam = FOG_COL_RAM.full; f.fogVert = FOG_COL_VERT.full; f.fogDensity = FOG_DENSITY.full; f.alphaRef = PT_ALPHA_REF;
	for (int i = 0; i < 4; i++) { f.clampMin[i] = ((FOG_CLAMP_MIN.full >> (i < 3 ? 16 - i * 8 : 24)) & 255) / 255.f; f.clampMax[i] = ((FOG_CLAMP_MAX.full >> (i < 3 ? 16 - i * 8 : 24)) & 255) / 255.f; }
	f.clipX = c.globClip.x; f.clipY = c.globClip.y;
	f.polys = polys.size(); f.verts = c.verts.size(); f.mods = mods.size(); f.tris = c.modtrig.size();
	rbi_draw(&f, polys.data(), c.verts.data(), mods.data(), c.modtrig.data(), (const u32 *)FOG_TABLE);
}
}
