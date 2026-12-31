/* SPDX-License-Identifier: GPL-2.0-or-later */
/* The Super FX (GSU) chip: a 16-bit processor on the cartridge that draws pixels into its own memory. */
/* One instruction is always fetched ahead, so whatever follows a jump still runs. */
#include <stdlib.h>
#include <string.h>
#include "superfx.h"
enum { Z = 1 << 1, CY = 1 << 2, S = 1 << 3, OV = 1 << 4, GO = 1 << 5, RB = 1 << 6, ALT1 = 1 << 8, ALT2 = 1 << 9, B = 1 << 12, IRQ = 1 << 15 };
struct Strip { uint16_t at; uint8_t have, px[8]; };
struct SuperFx {
  uint8_t *rom, *ram; uint32_t rom_mask, ram_mask;
  uint16_t r[16], sfr, cbr, last; uint8_t pbr, rombr, rambr, cfgr, scbr, clsr, scmr, colr, por, bramr;
  uint8_t next, src, dst, latch, cache[512]; bool full[32], jumped, irq;
  uint8_t rom_byte; int rom_wait, ram_wait; long clocks;
  struct Strip strip[2];
};
SuperFx *superfx_new(uint8_t *rom, uint32_t rs, uint8_t *ram, uint32_t ms) { SuperFx *g = calloc(1, sizeof *g); g->rom = rom; g->ram = ram; g->rom_mask = rs - 1; g->ram_mask = ms - 1; superfx_reset(g); return g; }
void superfx_reset(SuperFx *g) {
  uint8_t *rom = g->rom, *ram = g->ram; uint32_t a = g->rom_mask, b = g->ram_mask;
  memset(g, 0, sizeof *g); g->rom = rom; g->ram = ram; g->rom_mask = a; g->ram_mask = b; g->next = 1;
}
bool superfx_irq(SuperFx *g) { return g->irq; }
bool superfx_has_rom(SuperFx *g) { return (g->sfr & GO) && (g->scmr & 16); }
bool superfx_has_ram(SuperFx *g) { return (g->sfr & GO) && (g->scmr & 8); }

/* Time. The two memory buffers work in the background until something needs them. */
static void spend(SuperFx *g, int n) { g->clocks -= n; if (g->rom_wait > 0) { g->rom_wait -= n; if (g->rom_wait <= 0) g->sfr &= ~RB; } if (g->ram_wait > 0) g->ram_wait -= n; }
static int slow(SuperFx *g) { return g->clsr & 1 ? 5 : 6; }
static int fast(SuperFx *g) { return g->clsr & 1 ? 1 : 2; }
static void sync_rom(SuperFx *g) { if (g->rom_wait > 0) spend(g, g->rom_wait); }
static void sync_ram(SuperFx *g) { if (g->ram_wait > 0) spend(g, g->ram_wait); }
static uint8_t rom_at(SuperFx *g, uint8_t bank, uint16_t a) { bank &= 0x7f; return g->rom[(bank < 0x40 ? (uint32_t)bank << 15 | (a & 0x7fff) : (uint32_t)(bank & 0x1f) << 16 | a) & g->rom_mask]; }
static uint8_t *ram_at(SuperFx *g, uint32_t a) { return &g->ram[a & g->ram_mask]; }
static uint8_t data_read(SuperFx *g, uint16_t a) { sync_ram(g); spend(g, slow(g)); return *ram_at(g, (uint32_t)g->rambr << 16 | a); }
static void data_write(SuperFx *g, uint16_t a, uint8_t v) { sync_ram(g); *ram_at(g, (uint32_t)g->rambr << 16 | a) = v; g->ram_wait = slow(g); }
static uint8_t bus_read(SuperFx *g, uint8_t bank, uint16_t a) { return bank >= 0x60 ? *ram_at(g, (uint32_t)(bank & 1) << 16 | a) : rom_at(g, bank, a); }
static bool cached(SuperFx *g, uint16_t a) { uint16_t o = a - g->cbr; return o < 512 && g->full[o >> 4]; }
static uint8_t fetch(SuperFx *g, uint16_t a) {
  uint16_t o = a - g->cbr;
  if (o < 512) {
    if (!g->full[o >> 4]) { if (g->pbr < 0x60) sync_rom(g); else sync_ram(g); for (int i = 0; i < 16; i++) { spend(g, slow(g)); g->cache[(o & ~15) + i] = bus_read(g, g->pbr, g->cbr + (o & ~15) + i); } g->full[o >> 4] = true; }
    else spend(g, fast(g));
    return g->cache[o];
  }
  if (g->pbr < 0x60) sync_rom(g); else sync_ram(g);
  spend(g, slow(g));
  return bus_read(g, g->pbr, a);
}
static uint8_t arg(SuperFx *g) { uint8_t v = g->next; g->next = fetch(g, ++g->r[15]); return v; }
static uint8_t rom_buffer(SuperFx *g) { sync_rom(g); return g->rom_byte; }
static void set(SuperFx *g, int n, uint16_t v) {
  g->r[n] = v;
  if (n == 15) g->jumped = true;
  if (n == 14) { sync_rom(g); g->rom_byte = rom_at(g, g->rombr, v); g->rom_wait = slow(g); g->sfr |= RB; }
}
static void done(SuperFx *g) { g->sfr &= ~(ALT1 | ALT2 | B); g->src = g->dst = 0; }
static void flag(SuperFx *g, int f, bool on) { if (on) g->sfr |= f; else g->sfr &= ~f; }
static void sz(SuperFx *g, uint16_t v) { flag(g, S, v & 0x8000); flag(g, Z, !v); }
static void put(SuperFx *g, uint16_t v) { set(g, g->dst, v); sz(g, v); done(g); }

/* Pixels. They collect in strips of eight before going to memory as bit planes. */
static int planes(SuperFx *g) { static const int n[4] = {2, 4, 4, 8}; return n[g->scmr & 3]; }
static uint32_t spot(SuperFx *g, uint8_t x, uint8_t y) {
  int high = g->por & 16 ? 3 : (g->scmr >> 2 & 1) | (g->scmr >> 4 & 2), c = x >> 3, r = y >> 3, n;
  if (high == 0) n = c * 16 + r; else if (high == 1) n = c * 20 + r; else if (high == 2) n = c * 24 + r; else n = (y >> 7) * 512 + (x >> 7) * 256 + (r & 15) * 16 + (c & 15);
  return (uint32_t)n * planes(g) * 8 + (g->scbr << 10) + (y & 7) * 2;
}
static void flush(SuperFx *g, struct Strip *p) {
  if (!p->have) return;
  uint32_t at = spot(g, p->at << 3, p->at >> 5); int n = planes(g);
  for (int i = 0; i < n; i++) {
    uint8_t *m = ram_at(g, at + (i >> 1) * 16 + (i & 1)), v = 0;
    for (int x = 0; x < 8; x++) v |= (p->px[x] >> i & 1) << x;
    if (p->have != 255) { spend(g, slow(g)); v = (v & p->have) | (*m & ~p->have); }
    spend(g, slow(g)); *m = v;
  }
  p->have = 0;
}
static void shift(SuperFx *g) { flush(g, &g->strip[1]); g->strip[1] = g->strip[0]; g->strip[0].have = 0; }
static void plot(SuperFx *g, uint8_t x, uint8_t y) {
  uint8_t c = g->colr; bool deep = (g->scmr & 3) == 3;
  if (!(g->por & 1) && !(deep && !(g->por & 8) ? c : c & 15)) return;
  if ((g->por & 2) && !deep) { if ((x ^ y) & 1) c >>= 4; c &= 15; }
  uint16_t at = y << 5 | x >> 3;
  if (at != g->strip[0].at) { shift(g); g->strip[0].at = at; }
  g->strip[0].px[7 - (x & 7)] = c; g->strip[0].have |= 128 >> (x & 7);
  if (g->strip[0].have == 255) shift(g);
}
static uint8_t peek(SuperFx *g, uint8_t x, uint8_t y) {
  sync_ram(g); flush(g, &g->strip[1]); flush(g, &g->strip[0]);
  uint32_t at = spot(g, x, y); uint8_t v = 0;
  for (int i = 0; i < planes(g); i++) { spend(g, slow(g)); v |= (*ram_at(g, at + (i >> 1) * 16 + (i & 1)) >> (7 - (x & 7)) & 1) << i; }
  return v;
}
static uint8_t tint(SuperFx *g, uint8_t v) { return g->por & 4 ? (g->colr & 0xf0) | v >> 4 : g->por & 8 ? (g->colr & 0xf0) | (v & 15) : v; }
static void clear_cache(SuperFx *g) { memset(g->full, 0, sizeof g->full); }

static void step(SuperFx *g) {
  uint8_t op = g->next; int n = op & 15, alt = g->sfr >> 8 & 3; bool with = g->sfr & B;
  g->next = fetch(g, g->r[15]); g->jumped = false;
  uint16_t a = g->r[g->src], v; uint32_t w;
#define N (alt & 2 ? n : g->r[n])
  switch (op >> 4) {
    case 0x0: switch (n) {
      case 0: if (!(g->cfgr & 128)) { g->sfr |= IRQ; g->irq = true; } g->sfr &= ~GO; g->next = 1; done(g); break;
      case 1: done(g); break;
      case 2: if (g->cbr != (g->r[15] & 0xfff0)) { g->cbr = g->r[15] & 0xfff0; clear_cache(g); } done(g); break;
      case 3: flag(g, CY, a & 1); put(g, a >> 1); break;
      case 4: v = a << 1 | !!(g->sfr & CY); flag(g, CY, a & 0x8000); put(g, v); break;
      default: {
        int f = g->sfr; bool less = !!(f & S) != !!(f & OV), go = true;
        switch (n) { case 6: go = !less; break; case 7: go = less; break; case 8: go = !(f & Z); break; case 9: go = f & Z; break; case 10: go = !(f & S); break; case 11: go = f & S; break; case 12: go = !(f & CY); break; case 13: go = f & CY; break; case 14: go = !(f & OV); break; case 15: go = f & OV; break; }
        int8_t d = arg(g); if (go) set(g, 15, g->r[15] + d);
      }
    } break;
    case 0x1: if (with) { set(g, n, a); done(g); } else g->dst = n; break;
    case 0x2: g->src = g->dst = n; g->sfr |= B; break;
    case 0x3:
      if (n < 12) { g->last = g->r[n]; data_write(g, g->last, a); if (!(alt & 1)) data_write(g, g->last ^ 1, a >> 8); done(g); }
      else if (n == 12) { sz(g, --g->r[12]); if (g->r[12]) set(g, 15, g->r[13]); done(g); }
      else { g->sfr &= ~B; g->sfr |= (n - 12) << 8; }
      break;
    case 0x4:
      if (n < 12) { g->last = g->r[n]; v = data_read(g, g->last); if (!(alt & 1)) v |= data_read(g, g->last ^ 1) << 8; set(g, g->dst, v); done(g); }
      else if (n == 12) { if (alt & 1) put(g, peek(g, g->r[1], g->r[2])); else { plot(g, g->r[1], g->r[2]); g->r[1]++; done(g); } }
      else if (n == 13) put(g, a >> 8 | a << 8);
      else if (n == 14) { if (alt & 1) g->por = a & 31; else g->colr = tint(g, a); done(g); }
      else put(g, ~a);
      break;
    case 0x5: v = N; w = (uint32_t)a + v + (alt & 1 && g->sfr & CY); flag(g, OV, ~(a ^ v) & (v ^ w) & 0x8000); flag(g, CY, w > 0xffff); put(g, w); break;
    case 0x6: {
      v = alt == 2 ? n : g->r[n]; int r = a - v - (alt == 1 && !(g->sfr & CY)); flag(g, OV, (a ^ v) & (a ^ r) & 0x8000); flag(g, CY, r >= 0);
      if (alt == 3) { sz(g, r); done(g); } else put(g, r);
    } break;
    case 0x7:
      if (!n) { v = (g->r[7] & 0xff00) | g->r[8] >> 8; set(g, g->dst, v); flag(g, OV, v & 0xc0c0); flag(g, S, v & 0x8080); flag(g, CY, v & 0xe0e0); flag(g, Z, v & 0xf0f0); done(g); }
      else put(g, a & (alt & 1 ? ~N : N));
      break;
    case 0x8: v = N; w = alt & 1 ? (uint8_t)a * (uint8_t)v : (int8_t)a * (int8_t)v; put(g, w); if (!(g->cfgr & 32)) spend(g, fast(g)); break;
    case 0x9: switch (n) {
      case 0: data_write(g, g->last, a); data_write(g, g->last ^ 1, a >> 8); done(g); break;
      case 1: case 2: case 3: case 4: g->r[11] = g->r[15] + n; done(g); break;
      case 5: put(g, (int8_t)a); break;
      case 6: flag(g, CY, a & 1); put(g, alt & 1 && a == 0xffff ? 0 : (uint16_t)((int16_t)a >> 1)); break;
      case 7: v = a >> 1 | (g->sfr & CY ? 0x8000 : 0); flag(g, CY, a & 1); put(g, v); break;
      case 14: v = a & 255; set(g, g->dst, v); flag(g, S, v & 128); flag(g, Z, !v); done(g); break;
      case 15: w = (int32_t)(int16_t)a * (int16_t)g->r[6]; if (alt & 1) g->r[4] = w; flag(g, CY, w & 0x8000); put(g, w >> 16); spend(g, (g->cfgr & 32 ? 3 : 7) * fast(g)); break;
      default: if (alt & 1) { g->pbr = g->r[n] & 127; set(g, 15, a); g->cbr = g->r[15] & 0xfff0; clear_cache(g); } else set(g, 15, g->r[n]); done(g);
    } break;
    case 0xa:
      if (alt & 1) { g->last = arg(g) << 1; v = data_read(g, g->last); v |= data_read(g, g->last ^ 1) << 8; set(g, n, v); }
      else if (alt & 2) { g->last = arg(g) << 1; data_write(g, g->last, g->r[n]); data_write(g, g->last ^ 1, g->r[n] >> 8); }
      else { v = (int8_t)arg(g); set(g, n, v); }
      done(g); break;
    case 0xb: if (with) { v = g->r[n]; set(g, g->dst, v); flag(g, OV, v & 128); sz(g, v); done(g); } else g->src = n; break;
    case 0xc:
      if (!n) { v = a >> 8; set(g, g->dst, v); flag(g, S, v & 128); flag(g, Z, !v); done(g); }
      else put(g, alt & 1 ? a ^ N : a | N);
      break;
    case 0xd:
      if (n < 15) { set(g, n, g->r[n] + 1); sz(g, g->r[n]); }
      else if (!(alt & 2)) g->colr = tint(g, rom_buffer(g));
      else if (alt == 2) { sync_ram(g); g->rambr = a & 1; }
      else { sync_rom(g); g->rombr = a & 127; }
      done(g); break;
    case 0xe:
      if (n < 15) { set(g, n, g->r[n] - 1); sz(g, g->r[n]); }
      else { v = rom_buffer(g); set(g, g->dst, alt == 0 ? v : alt == 1 ? v << 8 | (a & 255) : alt == 2 ? (a & 0xff00) | v : (uint16_t)(int8_t)v); }
      done(g); break;
    case 0xf: {
      uint16_t q = arg(g); q |= arg(g) << 8;
      if (alt & 1) { g->last = q; v = data_read(g, q); v |= data_read(g, q ^ 1) << 8; set(g, n, v); }
      else if (alt & 2) { g->last = q; data_write(g, q, g->r[n]); data_write(g, q ^ 1, g->r[n] >> 8); }
      else set(g, n, q);
      done(g);
    } break;
  }
  if (!g->jumped) g->r[15]++;
}
/* The console can take either memory back. The chip then waits at the next instruction that needs it. */
static bool stuck(SuperFx *g) {
  uint8_t op = g->next; int alt = g->sfr >> 8 & 3;
  if (!(g->scmr & 16) && ((g->pbr < 0x60 && (!cached(g, g->r[15]) || !cached(g, g->r[15] + 1) || !cached(g, g->r[15] + 2))) || op == 0xef || (op == 0xdf && !(alt & 2)))) return true;
  if (!(g->scmr & 8) && ((g->pbr >= 0x60 && !cached(g, g->r[15])) || ((op >> 4 == 3 || op >> 4 == 4) && (op & 15) <= 12 && op != 0x3c) || op == 0x90 || (op >> 4 == 0xa && alt) || (op >> 4 == 0xf && alt))) return true;
  return false;
}
void superfx_run(SuperFx *g, int clocks) {
  if (!(g->sfr & GO)) { g->clocks = 0; return; }
  g->clocks += clocks;
  while (g->clocks > 0 && g->sfr & GO) { if (stuck(g)) { spend(g, 6); continue; } step(g); }
}
uint8_t superfx_read(SuperFx *g, uint16_t adr, uint8_t open) {
  adr &= 0x3ff;
  if (adr >= 0x100 && adr < 0x300) return g->cache[(g->cbr + adr - 0x100) & 511];
  if (adr < 0x20) return g->r[adr >> 1] >> (adr & 1) * 8;
  switch (adr) {
    case 0x30: return g->sfr;
    case 0x31: { uint8_t v = g->sfr >> 8; g->sfr &= ~IRQ; g->irq = false; return v; }
    case 0x34: return g->pbr; case 0x36: return g->rombr; case 0x3b: return 4; case 0x3c: return g->rambr; case 0x3e: return g->cbr; case 0x3f: return g->cbr >> 8;
  }
  return open;
}
void superfx_write(SuperFx *g, uint16_t adr, uint8_t v) {
  adr &= 0x3ff;
  if (adr >= 0x100 && adr < 0x300) { int o = (g->cbr + adr - 0x100) & 511; g->cache[o] = v; if ((o & 15) == 15) g->full[o >> 4] = true; return; }
  if (adr < 0x20) {
    if (!(adr & 1)) { g->latch = v; return; }
    g->r[adr >> 1] = v << 8 | g->latch;
    if (adr == 0x1d) set(g, 14, g->r[14]);
    if (adr == 0x1f) g->sfr |= GO;
    return;
  }
  switch (adr) {
    case 0x30: { bool was = g->sfr & GO; g->sfr = (g->sfr & 0xff00) | (v & 0x7e); if (was && !(g->sfr & GO)) { g->cbr = 0; clear_cache(g); } } break;
    case 0x31: g->sfr = v << 8 | (g->sfr & 255); break;
    case 0x33: g->bramr = v & 1; break; case 0x34: g->pbr = v & 127; clear_cache(g); break; case 0x37: g->cfgr = v; break; case 0x38: g->scbr = v; break; case 0x39: g->clsr = v & 1; break; case 0x3a: g->scmr = v; break;
  }
}
