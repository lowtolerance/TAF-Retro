/* SPDX-License-Identifier: GPL-2.0-or-later */
/* The SNES tap. Logs what the picture and sound chips are about to use, only when it changed. */
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "snes.h"
#include "ppu.h"
#include "dsp.h"
#include "apu.h"
#include "snes-tap.h"
static FILE *pic, *snd;
static void b(FILE *f, int v) { fputc(v & 255, f); }
static void w(FILE *f, unsigned v) { b(f, (int)v); b(f, (int)(v >> 8)); }
static void d(FILE *f, unsigned long v) { w(f, v & 0xffff); w(f, v >> 16 & 0xffff); }
static void diff(FILE *f, int region, uint8_t *old, const uint8_t *now, int n) {
  for (int i = 0; i < n;) {
    int j, k;
    if (!memcmp(old + i, now + i, n - i > 64 ? 64 : n - i)) { i += 64; continue; }
    if (old[i] == now[i]) { i++; continue; }
    for (j = k = i; j < n && j - k < 5 && j - i < 255; j++) if (old[j] != now[j]) k = j;
    k++;
    b(f, 'M'); b(f, region); w(f, i); b(f, k - i); fwrite(now + i, 1, k - i, f); memcpy(old + i, now + i, k - i);
    i = k;
  }
}
static uint16_t row[256], shown[240][256];
void snestap_pixel(int x, int color) { row[x] = color; }
void snestap_line(Ppu *p, int line) {
  static uint8_t vram[0x10000], cg[512], oam[512], high[32];
  if (!pic || line < 1 || line > 239) return;
  diff(pic, 0, vram, (uint8_t *)p->vram, 0x10000); diff(pic, 1, cg, (uint8_t *)p->cgram, 512); diff(pic, 2, oam, (uint8_t *)p->oam, 512); diff(pic, 3, high, p->highOam, 32);
  uint16_t r[80] = {0}; int n = 0;
#define R(v) r[n++] = (uint16_t)(v)
  R(line - 1); R(p->mode); R(p->bg3priority); R(p->forcedBlank); R(p->brightness);
  for (int i = 0; i < 4; i++) { R(p->bgLayer[i].hScroll); R(p->bgLayer[i].vScroll); R(p->bgLayer[i].tilemapWider | p->bgLayer[i].tilemapHigher << 1 | p->bgLayer[i].bigTiles << 2 | p->bgLayer[i].mosaicEnabled << 3); R(p->bgLayer[i].tilemapAdr); R(p->bgLayer[i].tileAdr); }
  R(p->mosaicSize);
  { int m = 0, s = 0, mw = 0, sw = 0, math = 0; for (int i = 0; i < 5; i++) { m |= p->layer[i].mainScreenEnabled << i; s |= p->layer[i].subScreenEnabled << i; mw |= p->layer[i].mainScreenWindowed << i; sw |= p->layer[i].subScreenWindowed << i; } for (int i = 0; i < 6; i++) math |= p->mathEnabled[i] << i; R(m); R(s); R(mw); R(sw); R(math); }
  for (int i = 0; i < 6; i++) R(p->windowLayer[i].window1enabled | p->windowLayer[i].window2enabled << 1 | p->windowLayer[i].window1inversed << 2 | p->windowLayer[i].window2inversed << 3 | p->windowLayer[i].maskLogic << 4);
  R(p->window1left); R(p->window1right); R(p->window2left); R(p->window2right); R(p->clipMode); R(p->preventMathMode); R(p->addSubscreen | p->subtractColor << 1 | p->halfColor << 2);
  R(p->fixedColorR | p->fixedColorG << 5 | p->fixedColorB << 10);
  R(p->objSize); R(p->objTileAdr1); R(p->objTileAdr2); R(p->objPriority ? p->oamAdr & 0xfe : 0); R(p->pseudoHires | p->interlace << 1 | p->objInterlace << 2 | p->directColor << 3);
  for (int i = 0; i < 8; i++) R(p->m7matrix[i]);
  R(p->m7largeField | p->m7charFill << 1 | p->m7xFlip << 2 | p->m7yFlip << 3 | p->m7extBg << 4); R(p->m7startX & 0xffff); R(p->m7startX >> 16); R(p->m7startY & 0xffff); R(p->m7startY >> 16); R(p->mosaicStartLine);
  b(pic, 'L'); fwrite(r, 2, 80, pic);
  if (memcmp(row, shown[line], sizeof row)) { memcpy(shown[line], row, sizeof row); b(pic, 'P'); b(pic, line - 1); fwrite(row, 2, 256, pic); }
}
static unsigned long now; static int16_t pcm[4096]; static int have;
struct V { uint16_t pitch, src; uint8_t rate, state, noise, echo, mod; int8_t l, r; };
void snestap_dsp(Dsp *q) {
  static uint8_t ram[0x10000]; static struct V was[8]; static uint16_t gain[8]; static uint8_t global[20]; static uint8_t delay[8];
  if (!snd) return;
  for (int i = 0; i < 8; i++) {
    DspChannel *c = &q->channel[i]; struct V v; memset(&v, 0, sizeof v);
    v.pitch = c->pitch; v.src = c->srcn; v.noise = c->useNoise; v.echo = c->echoEnable; v.mod = c->pitchModulation; v.l = c->volumeL; v.r = c->volumeR;
    int start = c->startDelay == 0 && delay[i] != 0; delay[i] = c->startDelay;
    if (c->startDelay == 4) { /* The sample is about to play. Log the sound memory it can reach. */ diff(snd, 0, ram, q->apu->ram, 0x10000); }
    if (start || memcmp(&v, &was[i], sizeof v)) { was[i] = v; b(snd, 'V'); b(snd, i); d(snd, now); b(snd, start); w(snd, v.pitch); b(snd, v.src); b(snd, v.noise | v.echo << 1 | v.mod << 2); b(snd, v.l); b(snd, v.r); w(snd, q->dirPage); }
    if (c->gain != gain[i]) { gain[i] = c->gain; b(snd, 'G'); b(snd, i); w(snd, now); w(snd, c->gain); }
  }
  uint8_t g[20] = {q->masterVolumeL, q->masterVolumeR, q->echoVolumeL, q->echoVolumeR, q->feedbackVolume, q->echoDelay & 255, q->echoDelay >> 8, q->noiseRate, q->mute, q->echoWrites}; memcpy(g + 10, q->firValues, 8);
  if (memcmp(g, global, 20)) { memcpy(global, g, 20); b(snd, 'E'); d(snd, now); fwrite(g, 1, 20, snd); }
  now++;
}
int main(int n, char **a) { /* game buttons frames picture-log sound-log */
  if (n < 6) return 2;
  static uint8_t rom[1 << 23]; FILE *f = fopen(a[1], "rb"), *s = fopen(a[2], "r"); if (!f || !s) return 2;
  int size = fread(rom, 1, sizeof rom, f), count = atoi(a[3]), at = 0, m = 0;
  Snes *snes = snes_init(); if (!snes_loadRom(snes, rom, size)) { puts("load failed"); return 1; }
  pic = fopen(a[4], "wb"); snd = fopen(a[5], "wb");
  if (fscanf(s, "%d %i", &at, &m) != 2) at = 1 << 30;
  for (int i = 0; i < count; i++) {
    while (i >= at) { for (int k = 0; k < 12; k++) snes_setButtonState(snes, 1, k, m >> k & 1); if (fscanf(s, "%d %i", &at, &m) != 2) at = 1 << 30; }
    unsigned from = snes->apu->dsp->sampleOffset; snes_runFrame(snes); b(pic, 'F');
    have = 0; for (unsigned j = 0; j < now && have < 4000; j++) { pcm[have++] = snes->apu->dsp->sampleBuffer[((from + j) & 0x3ff) * 2]; pcm[have++] = snes->apu->dsp->sampleBuffer[((from + j) & 0x3ff) * 2 + 1]; }
    b(snd, 'F'); d(snd, now); d(snd, have); fwrite(pcm, 2, have, snd); now = 0;
  }
  fclose(pic); fclose(snd); return 0;
}
