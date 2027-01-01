/* SPDX-License-Identifier: GPL-2.0-or-later */
// Calls that hook.py puts into vAmiga. The bodies are in tap.cpp.
#pragma once
namespace vamiga { class Amiga; class Denise; class Blitter; }
void tap_blit(vamiga::Blitter &b);
void tap_control(vamiga::Denise &d);
void tap_line(vamiga::Denise &d, long vpos);
void tap_sprite(int i, long x, bool two, unsigned short a, unsigned short b);
void tap_fetch(int plane, unsigned addr, unsigned short value);
void tap_draw(int which, long pixel);
void tap_sound(vamiga::Amiga &a, int reg, unsigned short value);
void tap_frame(vamiga::Amiga &a);
