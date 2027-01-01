/* SPDX-License-Identifier: GPL-2.0-or-later
   A small Dreamcast scene that uses what many games use and the test games do not: table fog, second colors (shine),
   corner lighting worked out by the program, crossing see-through panels, cutouts and a repeating floor.
   Build it with KallistiOS: kos-cc sample.c -o sample.elf -lm */
#include <kos.h>
#include <math.h>
#include <stdlib.h>
static pvr_ptr_t floor_tex, leaf_tex;
static pvr_poly_hdr_t opaque, shiny, glass, leaf;
typedef struct { float x, y, z; } vec;
static float turn, tilt;
static vec eye = { 0, 3.2f, -11 };
static vec see(vec p) { float c = cosf(turn), s = sinf(turn); vec q = { p.x * c + p.z * s, p.y - eye.y, -p.x * s + p.z * c - eye.z }; return q; }
static uint32_t pack(float a, float r, float g, float b) { return PVR_PACK_COLOR(a, r > 1 ? 1 : r, g > 1 ? 1 : g, b > 1 ? 1 : b); }
static void quad(const vec *p, const float (*uv)[2], const uint32_t *c, const uint32_t *o) {
  pvr_vertex_t v; int i; vec q[4];
  for (i = 0; i < 4; i++) { q[i] = see(p[i]); if (q[i].z < 0.5f) return; }
  for (i = 0; i < 4; i++) { v.flags = i == 3 ? PVR_CMD_VERTEX_EOL : PVR_CMD_VERTEX; v.z = 1 / q[i].z; v.x = 320 + q[i].x * v.z * 520; v.y = 240 - q[i].y * v.z * 520; v.u = uv[i][0]; v.v = uv[i][1]; v.argb = c[i]; v.oargb = o ? o[i] : 0; pvr_prim(&v, sizeof v); }
}
static void cube(vec at, float size, float spin) {
  static const float n[6][3] = { { 0, 0, -1 }, { 0, 0, 1 }, { -1, 0, 0 }, { 1, 0, 0 }, { 0, -1, 0 }, { 0, 1, 0 } }; int f, i;
  for (f = 0; f < 6; f++) {
    vec p[4]; uint32_t c[4], o[4]; float uv[4][2];
    for (i = 0; i < 4; i++) {
      float a = i & 1 ? 1 : -1, b = i & 2 ? 1 : -1, x = n[f][0], y = n[f][1], z = n[f][2], cs = cosf(spin), sn = sinf(spin), light, shine, X, Z, nx, nz;
      if (f < 2) { x = a; y = b; } else if (f < 4) { y = a; z = b; } else { x = a; z = b; }
      X = x * cs + z * sn; Z = -x * sn + z * cs; nx = n[f][0] * cs + n[f][2] * sn; nz = -n[f][0] * sn + n[f][2] * cs;
      p[i].x = at.x + X * size; p[i].y = at.y + y * size; p[i].z = at.z + Z * size; uv[i][0] = (a + 1) / 2; uv[i][1] = (b + 1) / 2;
      light = 0.25f + 0.75f * fmaxf(0, nx * 0.5f + n[f][1] * 0.7f - nz * 0.5f); shine = powf(fmaxf(0, nx * 0.3f + n[f][1] * 0.5f - nz * 0.8f + (a + b) * 0.1f), 8);
      c[i] = pack(1, light, light * 0.8f, light * 0.6f); o[i] = pack(0, shine * 0.6f, shine * 0.6f, shine);
    }
    quad(p, uv, c, o);
  }
}
int main(void) {
  pvr_poly_cxt_t k; uint16_t *t = malloc(64 * 64 * 2); int x, y, frame = 0;
  pvr_init_params_t how = { { PVR_BINSIZE_16, PVR_BINSIZE_0, PVR_BINSIZE_16, PVR_BINSIZE_0, PVR_BINSIZE_16 }, 512 * 1024 };
  pvr_init(&how); floor_tex = pvr_mem_malloc(64 * 64 * 2); leaf_tex = pvr_mem_malloc(64 * 64 * 2);
  for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) t[y * 64 + x] = ((x ^ y) & 32 ? 0xad55 : 0x632c) + ((x & y & 7) ? 0 : 0x1082);
  pvr_txr_load_ex(t, floor_tex, 64, 64, PVR_TXRLOAD_16BPP);
  for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) { int dx = x - 32, dy = y - 32, in = dx * dx + dy * dy < 900 && ((x + y) & 15) > 3; t[y * 64 + x] = in ? 0x8000 | (4 << 10) | ((16 + (x & 15)) << 5) | 4 : 0; }
  pvr_txr_load_ex(t, leaf_tex, 64, 64, PVR_TXRLOAD_16BPP); free(t);
  pvr_set_bg_color(0.55f, 0.6f, 0.7f); pvr_fog_table_color(1, 0.55f, 0.6f, 0.7f); pvr_fog_table_exp2(0.035f);
  pvr_poly_cxt_txr(&k, PVR_LIST_OP_POLY, PVR_TXRFMT_RGB565, 64, 64, floor_tex, PVR_FILTER_BILINEAR); k.gen.fog_type = PVR_FOG_TABLE; k.gen.culling = PVR_CULLING_NONE; pvr_poly_compile(&opaque, &k); k.gen.specular = PVR_SPECULAR_ENABLE; pvr_poly_compile(&shiny, &k);
  pvr_poly_cxt_col(&k, PVR_LIST_TR_POLY); k.gen.fog_type = PVR_FOG_TABLE; k.gen.culling = PVR_CULLING_NONE; pvr_poly_compile(&glass, &k);
  pvr_poly_cxt_txr(&k, PVR_LIST_PT_POLY, PVR_TXRFMT_ARGB1555, 64, 64, leaf_tex, PVR_FILTER_BILINEAR); k.gen.fog_type = PVR_FOG_TABLE; k.gen.culling = PVR_CULLING_NONE; pvr_poly_compile(&leaf, &k);
  for (;;) {
    static const float one[4][2] = { { 0, 1 }, { 0, 0 }, { 1, 1 }, { 1, 0 } }; uint32_t white[4] = { ~0u, ~0u, ~0u, ~0u }; int i;
    MAPLE_FOREACH_BEGIN(MAPLE_FUNC_CONTROLLER, cont_state_t, st) tilt += st->joyx * 0.0002f; MAPLE_FOREACH_END()
    turn = frame * 0.004f + tilt; frame++;
    pvr_wait_ready(); pvr_scene_begin();
    pvr_list_begin(PVR_LIST_OP_POLY); pvr_prim(&opaque, sizeof opaque);
    for (x = -8; x < 8; x++) for (y = -8; y < 8; y++) { vec p[4] = { { x * 5, 0, y * 5 }, { x * 5, 0, y * 5 + 5 }, { x * 5 + 5, 0, y * 5 }, { x * 5 + 5, 0, y * 5 + 5 } }; float uv[4][2] = { { x, y }, { x, y + 1 }, { x + 1, y }, { x + 1, y + 1 } }; quad(p, (const float (*)[2])uv, white, NULL); }
    pvr_prim(&shiny, sizeof shiny); cube((vec){ 0, 1.5f + 0.5f * sinf(frame * 0.05f), 0 }, 1, frame * 0.02f); cube((vec){ 6, 1, 14 }, 1, 1); cube((vec){ -9, 2, 20 }, 2, frame * -0.01f);
    pvr_list_finish(); pvr_list_begin(PVR_LIST_PT_POLY); pvr_prim(&leaf, sizeof leaf);
    for (i = 0; i < 5; i++) { vec at = { -5 + i * 2.6f, 0, 5 + (i * 7 % 5) * 3 }, p[4] = { { at.x - 1, 0, at.z }, { at.x - 1, 2.4f, at.z }, { at.x + 1, 0, at.z }, { at.x + 1, 2.4f, at.z } }; quad(p, one, white, NULL); }
    pvr_list_finish(); pvr_list_begin(PVR_LIST_TR_POLY); pvr_prim(&glass, sizeof glass);
    for (i = 0; i < 2; i++) { uint32_t c = i ? 0x8030a0ff : 0x80ff6030, cs[4] = { c, c, c, c }; float a = frame * 0.015f + i * 1.5708f, dx = cosf(a) * 2.4f, dz = sinf(a) * 2.4f; vec p[4] = { { 3 - dx, 0.2f, 4 - dz }, { 3 - dx, 3.4f, 4 - dz }, { 3 + dx, 0.2f, 4 + dz }, { 3 + dx, 3.4f, 4 + dz } }; quad(p, one, cs, NULL); }
    pvr_list_finish(); pvr_scene_finish();
  }
}
