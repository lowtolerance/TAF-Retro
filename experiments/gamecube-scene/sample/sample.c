/* SPDX-License-Identifier: GPL-2.0-or-later
   A small GameCube scene that uses what many games use: lamps with a position and a cone, three shading steps, two textures
   at once, mirror mapping from normals, smaller copies of artwork, skinned corners, fog, cutouts, glass and a flat panel on top.
   It needs no library: gcc for PowerPC and the line in build.sh are enough. The stick turns the view. */
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned u32; typedef float f32;
#define R16(a) (*(volatile u16 *)(0xCC000000u + (a)))
#define R32(a) (*(volatile u32 *)(0xCC000000u + (a)))
#define P8 (*(volatile u8 *)0xCC008000u)
#define P16 (*(volatile u16 *)0xCC008000u)
#define P32 (*(volatile u32 *)0xCC008000u)
#define PF (*(volatile f32 *)0xCC008000u)
#define PI 3.14159265f
static u8 fifo[256 * 1024] __attribute__((aligned(32))), screen[2][640 * 480 * 2] __attribute__((aligned(32)));
static u8 floor_art[2 * (64 * 64 + 32 * 32 + 16 * 16 + 8 * 8 + 16 * 4)] __attribute__((aligned(32))), leaf_art[64 * 64 * 2] __attribute__((aligned(32))), sky_art[64 * 64 * 2] __attribute__((aligned(32))), dots_art[32 * 32 / 2] __attribute__((aligned(32)));
static short tune[32000 * 2] __attribute__((aligned(32)));
u8 stack[32768] __attribute__((aligned(32)));
void begin(void);
__asm__(".section .text.start,\"ax\"\n.globl _start\n_start: lis 1,stack@ha\n addi 1,1,stack@l\n addi 1,1,32704\n li 0,0\n stw 0,0(1)\n mfmsr 3\n ori 3,3,0x2000\n mtmsr 3\n isync\n b begin\n .text\n");
void *memset(void *d, int c, unsigned n) { u8 *p = d; while (n--) *p++ = c; return d; }
void *memcpy(void *d, const void *s, unsigned n) { u8 *p = d; const u8 *q = s; while (n--) *p++ = *q++; return d; }
static f32 sine(f32 x) { f32 k; while (x > PI) x -= 2 * PI; while (x < -PI) x += 2 * PI; if (x > PI / 2) x = PI - x; if (x < -PI / 2) x = -PI - x; k = x * x; return x * (1 - k / 6 * (1 - k / 20 * (1 - k / 42 * (1 - k / 72)))); }
static f32 cosine(f32 x) { return sine(x + PI / 2); }
static f32 root(f32 v) { f32 g = v > 1 ? v / 2 : 1; int i; for (i = 0; i < 16; i++) g = (g + v / g) / 2; return g; }
static void bp(u32 r, u32 v) { P8 = 0x61; P32 = r << 24 | (v & 0xffffff); }
static void cp(u32 r, u32 v) { P8 = 8; P8 = r; P32 = v; }
static void xf(u32 a, u32 n) { P8 = 0x10; P16 = n - 1; P16 = a; }
static void xfw(u32 a, u32 v) { xf(a, 1); P32 = v; }
static void flush(void *p, u32 n) { u32 a = (u32)p & ~31u; for (; a < (u32)p + n; a += 32) __asm__ volatile("dcbf 0,%0" : : "r"(a)); __asm__ volatile("sync"); }
typedef struct { f32 m[12]; } mat; /* three rows of four */
static mat mul(mat a, mat b) { mat o; int r, c; for (r = 0; r < 3; r++) for (c = 0; c < 4; c++) o.m[r * 4 + c] = a.m[r * 4] * b.m[c] + a.m[r * 4 + 1] * b.m[4 + c] + a.m[r * 4 + 2] * b.m[8 + c] + (c == 3 ? a.m[r * 4 + 3] : 0); return o; }
static mat move(f32 x, f32 y, f32 z) { mat o = { { 1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z } }; return o; }
static mat turny(f32 a) { f32 c = cosine(a), s = sine(a); mat o = { { c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0 } }; return o; }
static mat turnx(f32 a) { f32 c = cosine(a), s = sine(a); mat o = { { 1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0 } }; return o; }
static mat turnz(f32 a) { f32 c = cosine(a), s = sine(a); mat o = { { c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0 } }; return o; }
static void setmat(int slot, mat m) { int i, r, c; xf(slot * 12, 12); for (i = 0; i < 12; i++) PF = m.m[i]; xf(0x400 + slot * 9, 9); for (r = 0; r < 3; r++) for (c = 0; c < 3; c++) PF = m.m[r * 4 + c]; }
static void texmat(int slot, mat m) { int i; xf(slot * 4, 12); for (i = 0; i < 12; i++) PF = m.m[i]; }
static void texture(int map, void *p, int w, int h, int fmt, int wrap, int mips) {
  bp(0x80 + map, wrap | wrap << 2 | 1 << 4 | (mips ? 2 << 5 : 0) | 1 << 7); bp(0x84 + map, (mips * 16) << 8); bp(0x88 + map, (w - 1) | (h - 1) << 10 | fmt << 20);
  bp(0x8c + map, map * 0x1000 | 3 << 15 | 3 << 18); bp(0x90 + map, (map + 4) * 0x1000 | 3 << 15 | 3 << 18); bp(0x94 + map, ((u32)p & 0x1ffffff) >> 5);
}
static void coord(int n, int w, int h) { bp(0x30 + n * 2, w - 1); bp(0x31 + n * 2, h - 1); }
/* Color and alpha steps: d + (1 - c) * a + c * b. */
static void stage(int n, int a, int b, int c, int d, int scale) { bp(0xc0 + n * 2, d | c << 4 | b << 8 | a << 12 | 1 << 19 | scale << 20); }
static void alpha(int n, int a, int b, int c, int d) { bp(0xc1 + n * 2, d << 4 | c << 7 | b << 10 | a << 13 | 1 << 19); }
static void orders(int n, int a, int b) { bp(0x28 + n, a | b << 12); }
static int order(int map, int crd, int chan) { return map < 0 ? chan << 7 : map | crd << 3 | 1 << 6 | chan << 7; }
static void general(int coords, int chans, int steps, int cull) { bp(0, coords | chans << 4 | (steps - 1) << 10 | cull << 14); xfw(0x103f, coords); xfw(0x1009, chans); }
static void form(int matrix, int normal, int color, int tex) { cp(0x50, matrix | 1 << 9 | normal << 11 | color << 13); cp(0x60, tex); cp(0x70, 1 | 4 << 1 | 4 << 10 | 1 << 13 | 5 << 14 | 1 << 21 | 4 << 22 | 1 << 30); cp(0x80, 1u << 31); cp(0x90, 0); xfw(0x1008, color | normal << 2 | tex << 4); }
static void prim(int kind, int n) { P8 = kind; P16 = n; }
static void v3(f32 x, f32 y, f32 z) { PF = x; PF = y; PF = z; }
static u32 pack(u32 v) { return (v >> 27 & 31) << 11 | (v >> 18 & 63) << 5 | (v >> 11 & 31); }
static void put(u8 *base, int w, int x, int y, u32 v) { u32 at = (y / 4 * (w / 4) + x / 4) * 32 + (y % 4 * 4 + x % 4) * 2; base[at] = v >> 8; base[at + 1] = v; }
static u32 tile(int x, int y) { int k = (x ^ y) & 32, e = (x & 31) < 2 || (y & 31) < 2, n = (x * 7 + y * 13 + x * y) & 15; return e ? 0x303038ff : k ? 0xb0a080ffu + n * 0x02020200 : 0x607890ffu + n * 0x02020200; }
static void artwork(void) {
  u8 *p = floor_art; int w, x, y;
  for (w = 64; w > 4; w /= 2) { for (y = 0; y < w; y++) for (x = 0; x < w; x++) { int s = 64 / w, i, j, r = 0, g = 0, b = 0; for (j = 0; j < s; j++) for (i = 0; i < s; i++) { u32 c = tile(x * s + i, y * s + j); r += c >> 24; g += c >> 16 & 255; b += c >> 8 & 255; } s *= s; put(p, w, x, y, pack((u32)(r / s) << 24 | (g / s) << 16 | (b / s) << 8)); } p += w * w * 2; }
  for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) { int dx = x - 32, dy = y - 32, in = dx * dx + dy * dy < 900 && ((x + y) & 15) > 3; put(leaf_art, 64, x, y, in ? 0x8000 | 4 << 10 | (16 + (x & 15)) << 5 | 4 : 0); }
  for (y = 0; y < 64; y++) for (x = 0; x < 64; x++) { int up = 63 - y, sun = (x - 20) * (x - 20) + (y - 16) * (y - 16) < 40; put(sky_art, 64, x, y, pack(sun ? 0xffffe0ff : up > 30 ? (u32)(60 + up) << 24 | (100 + up) << 16 | 220 << 8 : (u32)(40 + up * 2) << 24 | (60 + up) << 16 | 40 << 8)); }
  for (y = 0; y < 32; y++) for (x = 0; x < 32; x++) { int v = ((x & 7) - 4) * ((x & 7) - 4) + ((y & 7) - 4) * ((y & 7) - 4), at = (y / 8 * 4 + x / 8) * 32 + y % 8 * 4 + x % 8 / 2; v = v < 6 ? 15 : v < 12 ? 8 : 3; dots_art[at] |= x & 1 ? v : v << 4; }
  flush(floor_art, sizeof floor_art); flush(leaf_art, sizeof leaf_art); flush(sky_art, sizeof sky_art); flush(dots_art, sizeof dots_art);
}
/* One second that repeats: four notes on the left, one low one on the right. */
static void music(void) { static const int note[4] = { 440, 550, 660, 880 }; int i; for (i = 0; i < 32000; i++) { f32 fade = 1 - (i % 8000) / 8000.f; tune[i * 2] = 6000 * sine(2 * PI * (i * 220 % 32000) / 32000.f); tune[i * 2 + 1] = 9000 * fade * sine(2 * PI * (i * note[i / 8000] % 32000) / 32000.f); } flush(tune, sizeof tune); R32(0x6c00) = 0x40; R16(0x5030) = ((u32)tune & 0x1ffffff) >> 16; R16(0x5032) = (u32)tune; R16(0x5036) = 0x8000 | sizeof tune / 32; }
static void lamp(int n, u32 color, mat view, f32 x, f32 y, f32 z, f32 dx, f32 dy, f32 dz, f32 c0, f32 c1, f32 c2, f32 k0, f32 k1, f32 k2) {
  const f32 *m = view.m; f32 len = root(dx * dx + dy * dy + dz * dz); int i; dx /= len; dy /= len; dz /= len; xf(0x600 + n * 16, 16); for (i = 0; i < 3; i++) P32 = 0; P32 = color; v3(c0, c1, c2); v3(k0, k1, k2);
  v3(m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]); v3(m[0] * dx + m[1] * dy + m[2] * dz, m[4] * dx + m[5] * dy + m[6] * dz, m[8] * dx + m[9] * dy + m[10] * dz);
}
static void fog(int on) { /* linear, from 12 to 45, for near 0.5 and far 100 */
  union { f32 f; u32 u; } a, c; const f32 N = 0.5f, F = 100, S = 12, E = 45; const f32 A = F * N / ((F - N) * (E - S)), B = F / (F - N), C = S / (E - S); f32 mant = B; int e = 1; while (mant > 1) { mant /= 2; e++; } while (mant > 0 && mant < 0.5f) { mant *= 2; e--; }
  a.f = A / (f32)(1 << e); c.f = C; bp(0xee, a.u >> 12); bp(0xef, (u32)(mant * 8388638)); bp(0xf0, e); bp(0xf1, c.u >> 12 | (on ? 2 << 21 : 0)); bp(0xf2, 0x8c99b2); bp(0xe8, 342 + 320);
}
static void present(int n) {
  u32 i; bp(0x49, 0); bp(0x4a, 639 | 479 << 10); bp(0x4b, ((u32)screen[n] & 0x1ffffff) >> 5); bp(0x4d, 640 * 2 / 32); bp(0x4e, 256); bp(0x4f, 0xff8c); bp(0x50, 0x99b2); bp(0x51, 0xffffff); bp(0x53, 0x595000); bp(0x54, 0x15); bp(0x40, 1 | 7 << 1 | 1 << 4); bp(0x41, 1 << 3 | 1 << 4); bp(0x52, 1 << 14 | 1 << 11 | 3);
  bp(0x45, 2); for (i = 0; i < 8; i++) P32 = 0; while (!(R32(0x3000) & 0x400)) ; R16(0x100a) = 8 | 2;
  R32(0x201c) = ((u32)screen[n] & 0x1ffffff); R32(0x2024) = ((u32)screen[n] & 0x1ffffff) + 1280;
  while (R16(0x202c) > 100) ; while (R16(0x202c) <= 100) ;
}
#define RING 24
#define SIDE 12
static void torus(void) { int i, j; for (i = 0; i < RING; i++) { prim(0x98, (SIDE + 1) * 2); for (j = 0; j <= SIDE; j++) { int k; for (k = 1; k >= 0; k--) { f32 a = (i + k) * 2 * PI / RING, b = j * 2 * PI / SIDE, c = cosine(b), x = cosine(a), z = sine(a); v3(x * (1.3f + 0.5f * c), 0.5f * sine(b), z * (1.3f + 0.5f * c)); v3(x * c, sine(b), z * c); PF = (i + k) * 4.f / RING; PF = j * 2.f / SIDE; } } } }
void begin(void) {
  int frame, i, j; u32 f = (u32)fifo & 0x1ffffff, e = f + sizeof fifo - 32; f32 spin = 0; static const f32 persp[6] = { 1.3f, 0, 1.733f, 0, -0.5f / (100 - 0.5f), -50.f / (100 - 0.5f) };
  __asm__ volatile("mtspr 921,%0; isync" : : "r"(0x0C008000)); { u32 h; __asm__ volatile("mfspr %0,920" : "=r"(h)); h |= 0x40000000; __asm__ volatile("mtspr 920,%0; isync" : : "r"(h)); }
  R16(0x100a) = 8 | 2; R16(2) = 0; R32(0x300c) = f; R32(0x3010) = e; R32(0x3014) = f; R16(0x20) = f; R16(0x22) = f >> 16; R16(0x24) = e; R16(0x26) = e >> 16; R16(0x28) = (sizeof fifo - 16384) & 0xffff; R16(0x2a) = (sizeof fifo - 16384) >> 16; R16(0x2c) = 0x8000; R16(0x2e) = 0; R16(0x30) = 0; R16(0x32) = 0; R16(0x34) = f; R16(0x36) = f >> 16; R16(0x38) = f; R16(0x3a) = f >> 16; R16(2) = 0x11;
  R32(0x6400) = 0x00400300; R32(0x6430) = 0x00f70280; R32(0x6438) = 0x80000000; artwork(); music();
  bp(0xfe, 0xffffff); bp(0x0f, 0); for (i = 0; i < 16; i++) bp(0x10 + i, 0); bp(0x42, 0); bp(0x43, 0x40); bp(0x22, 0x0606); bp(0x44, 3); bp(0x68, 0); bp(0x66, 0x1000); bp(0x66, 0x1100); bp(0xf4, 0); bp(0xf5, 0); bp(0x58, 0xf);
  bp(0x20, 342 << 12 | 342); bp(0x21, (342 + 639) << 12 | (342 + 479)); bp(0x59, 342 / 2 | 342 / 2 << 10);
  /* Swap table 0 leaves colors alone. Every step takes its constant from color 0 and alpha 0. */
  bp(0xf6, 0 | 1 << 2 | 12 << 4 | 28 << 9 | 12 << 14 | 28 << 19); bp(0xf7, 2 | 3 << 2 | 12 << 4 | 28 << 9 | 12 << 14 | 28 << 19); bp(0xf8, 1 << 2); bp(0xf9, 2 | 3 << 2); bp(0xfa, 1 << 2); bp(0xfb, 2 | 3 << 2); bp(0xfc, 1 << 2); bp(0xfd, 2 | 3 << 2);
  xfw(0x1005, 0); xfw(0x1012, 0); xfw(0x1000, 0x3f); xf(0x101a, 6); PF = 320; PF = -240; PF = 16777215; PF = 342 + 320; PF = 342 + 240; PF = 16777215;
  texture(0, floor_art, 64, 64, 4, 1, 3); texture(1, dots_art, 32, 32, 0, 1, 0); texture(2, sky_art, 64, 64, 4, 0, 0); texture(3, leaf_art, 64, 64, 5, 0, 0);
  for (frame = 0;; frame++) {
    f32 t = frame / 60.f; u32 pad = R32(0x6404); mat view; (void)R32(0x6408); { int x = (int)(pad >> 8 & 255) - 128; if (x > 20 || x < -20) spin += x * 0.0003f; }
    view = mul(move(0, 0, -11), mul(turnx(0.3f), mul(turny(t * 0.15f + spin), move(0, -1.5f, 0))));
    xf(0x1020, 7); for (i = 0; i < 6; i++) PF = persp[i]; P32 = 0; fog(1); bp(0x40, 1 | 3 << 1 | 1 << 4); bp(0x41, 1 << 3 | 1 << 4); bp(0xf3, 7 << 16 | 7 << 19);
    lamp(0, 0xffe0b0ff, view, 4 * cosine(t), 5, 4 * sine(t), 0, 1, 0, -3, 4, 0, 1, 0.02f, 0.01f); lamp(1, 0x4060ffff, view, -4, 3, 2, 0, 1, 0, 1, 0, 0, 1, 0.1f, 0.05f); lamp(2, 0xff3030ff, view, 5 * sine(t * 0.7f), 2, -4, 0, 1, 0, 1, 0, 0, 1, 0.3f, 0.1f);
    /* Floor: one picture, a second that drifts across it, and lamps, in three steps. */
    general(2, 1, 3, 0); form(0, 1, 0, 1); cp(0x30, 0 | 60 << 6 | 30 << 12 | 60 << 18 | 60 << 24); cp(0x40, 60 | 60 << 6 | 60 << 12); xfw(0x1018, 0 | 60 << 6 | 30 << 12 | 60 << 18 | 60 << 24); xfw(0x1019, 60 | 60 << 6 | 60 << 12); texmat(60, move(0, 0, 0)); { mat d = { { 0.37f, 0, 0, t * 0.1f, 0, 0.37f, 0, t * 0.04f, 0, 0, 1, 0 } }; texmat(30, d); }
    xfw(0x1040, 0 | 5 << 7); xfw(0x1041, 0 | 5 << 7); coord(0, 64, 64); coord(1, 32, 32); xfw(0x100a, 0x181820ff); xfw(0x100c, 0xffffffff); xfw(0x100e, 1 << 1 | 7 << 2 | 2 << 7 | 3 << 9); xfw(0x1010, 0); bp(0xe0, 1 << 23 | 90); bp(0xe1, 1 << 23 | 110 << 12 | 130);
    orders(0, order(0, 0, 0), order(1, 1, 0)); orders(1, order(-1, 0, 0), 0); stage(0, 15, 8, 10, 15, 0); alpha(0, 7, 7, 7, 5); stage(1, 15, 8, 0, 0, 0); alpha(1, 7, 7, 7, 0); stage(2, 15, 0, 14, 0, 0); alpha(2, 7, 7, 7, 0);
    setmat(0, view); for (j = -12; j < 12; j++) { prim(0x98, 50); for (i = -12; i <= 12; i++) { int k; for (k = 1; k >= 0; k--) { v3(i * 2, 0, (j + k) * 2); v3(0, 1, 0); PF = i; PF = j + k; } } }
    /* Rings that mirror a picture of the sky. */
    general(2, 1, 2, 1); xfw(0x1041, 1 << 7 | 1 << 2); orders(0, order(0, 0, 0), order(2, 1, 0)); stage(0, 15, 8, 10, 15, 0); alpha(0, 7, 7, 7, 5); stage(1, 15, 8, 14, 0, 0); alpha(1, 7, 7, 7, 0); coord(1, 64, 64); bp(0xe0, 1 << 23 | 200); bp(0xe1, 1 << 23 | 200 << 12 | 200);
    for (i = 0; i < 3; i++) { mat m = mul(view, mul(move(-3 + i * 3, 2, i - 1), mul(turny(t * (0.5f + i * 0.3f)), turnx(t * 0.8f + i)))), r = m; int k; for (k = 0; k < 4; k++) { r.m[k] *= 0.5f; r.m[4 + k] *= -0.5f; } r.m[3] = 0.5f; r.m[7] = 0.5f; texmat(30, r); setmat(0, m); torus(); }
    /* A bending arm: every corner names its own matrix. */
    general(1, 1, 1, 2); form(1, 1, 0, 1); orders(0, order(1, 0, 0), 0); coord(0, 32, 32); stage(0, 15, 8, 10, 15, 1); xfw(0x100c, 0x80ffa0ff);
    { mat m = mul(view, move(5, 0, 2)); for (i = 0; i < 8; i++) { m = mul(m, mul(turnz(sine(t * 1.5f + i * 0.5f) * 0.18f), turnx(cosine(t) * 0.1f))); setmat(i, m); m = mul(m, move(0, 0.5f, 0)); } for (i = 0; i < 7; i++) { prim(0x98, 26); for (j = 0; j <= 12; j++) { int k; for (k = 0; k < 2; k++) { f32 a = j * 2 * PI / 12, r = 0.5f - (i + k) * 0.05f; P8 = (i + k) * 3; v3(cosine(a) * r, 0, sine(a) * r); v3(cosine(a), 0.1f, sine(a)); PF = j / 3.f; PF = (i + k) / 2.f; } } } }
    /* A flag whose corners the program moves itself. */
    general(1, 1, 1, 0); form(0, 1, 0, 1); xfw(0x100c, 0xff8060ff); setmat(0, mul(view, move(-7, 2.5f, -2)));
    for (j = 0; j < 8; j++) { prim(0x98, 34); for (i = 0; i <= 16; i++) { int k; for (k = 0; k < 2; k++) { f32 x = i * 0.25f, a = x * 1.7f - t * 4 + (j + k) * 0.15f, w = x * 0.12f; v3(x, (j + k) * 0.3f, sine(a) * w); { f32 n = -cosine(a) * w * 1.7f, l = root(1 + n * n); v3(n / l, 0, 1 / l); } PF = i / 4.f; PF = (j + k) / 4.f; } } }
    /* Trees with holes in them, then glass, unlit. */
    general(1, 1, 1, 0); form(0, 0, 1, 1); xfw(0x100e, 1); xfw(0x1010, 1); orders(0, order(3, 0, 0), 0); coord(0, 64, 64); stage(0, 15, 8, 10, 15, 0); alpha(0, 7, 4, 5, 7); setmat(0, view); bp(0xf3, 128 | 6 << 16 | 7 << 19);
    for (i = 0; i < 9; i++) { f32 x = (i * 7 % 9 - 4) * 4, z = (i * 5 % 9 - 4) * 4.5f; prim(0x80, 4); v3(x - 1, 0, z); P32 = 0xffffffff; PF = 0; PF = 1; v3(x - 1, 2.4f, z); P32 = 0xffffffff; PF = 0; PF = 0; v3(x + 1, 2.4f, z); P32 = 0xffffffff; PF = 1; PF = 0; v3(x + 1, 0, z); P32 = 0xffffffff; PF = 1; PF = 1; }
    bp(0xf3, 7 << 16 | 7 << 19); general(0, 1, 1, 0); form(0, 0, 1, 0); orders(0, order(-1, 0, 0), 0); stage(0, 15, 15, 15, 10, 0); alpha(0, 7, 7, 7, 5); bp(0x40, 1 | 3 << 1); bp(0x41, 1 | 1 << 3 | 1 << 4 | 5 << 5 | 4 << 8);
    for (i = 0; i < 2; i++) { u32 c = i ? 0x30a0ff80 : 0xff603080; prim(0x80, 4); v3(-1 + i, 0.2f, 3 + i); P32 = c; v3(-1 + i, 3.4f, 3 + i); P32 = c; v3(1.5f + i, 3.4f, 4.5f + i); P32 = c; v3(1.5f + i, 0.2f, 4.5f + i); P32 = c; }
    /* A flat panel over everything. */
    fog(0); xf(0x1020, 7); PF = 2 / 640.f; PF = -1; PF = -2 / 480.f; PF = 1; PF = 1; PF = 0; P32 = 1; setmat(0, move(0, 0, -0.5f)); bp(0x40, 0); { f32 w = 120 + 80 * sine(t * 2); prim(0x80, 4); v3(40, 420, 0); P32 = 0x20ff60c0; v3(40 + w, 420, 0); P32 = 0x20ff60c0; v3(40 + w, 440, 0); P32 = 0x209060c0; v3(40, 440, 0); P32 = 0x209060c0; }
    present(frame & 1);
  }
}
