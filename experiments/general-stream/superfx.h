/* SPDX-License-Identifier: GPL-2.0-or-later */
#ifndef SUPERFX_H
#define SUPERFX_H
#include <stdbool.h>
#include <stdint.h>
typedef struct SuperFx SuperFx;
SuperFx *superfx_new(uint8_t *rom, uint32_t rom_size, uint8_t *ram, uint32_t ram_size);
void superfx_reset(SuperFx *g);
/* Let the chip run for some master clocks. */
void superfx_run(SuperFx *g, int clocks);
uint8_t superfx_read(SuperFx *g, uint16_t adr, uint8_t open);
void superfx_write(SuperFx *g, uint16_t adr, uint8_t v);
bool superfx_irq(SuperFx *g);
/* While the chip holds a memory, the console cannot see it. */
bool superfx_has_rom(SuperFx *g);
bool superfx_has_ram(SuperFx *g);
#endif
