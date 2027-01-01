// SPDX-License-Identifier: GPL-2.0-or-later
// What the patch to Dolphin calls. rbi_tap.cpp says what comes out.
#pragma once
#include "Common/CommonTypes.h"
struct PortableVertexDeclaration;
struct GCPadStatus;
namespace rbi
{
extern bool on;    // RBI_TAP is set
extern u32 loads;  // goes up whenever texture memory may have changed
void change();  // a setting is about to change
void vertices(const PortableVertexDeclaration& how, int primitive, const u8* data, int count);
void copy(bool screen, int left, int top, int right, int bottom, u32 address, bool clear);
void sound(const s16* samples, size_t count, u32 divisor);
bool pad(int port, GCPadStatus* out);
}  // namespace rbi
