/* SPDX-License-Identifier: GPL-2.0-or-later */
void tap_bg(int line,int first,int last,unsigned v,int x,int ctrl,int mask);
void tap_fetch(int line,int ctrl); void tap_sprites(void); void tap_compose(int line,int mask);
void tap_apu(int reg,int val,unsigned at); void tap_dmc(int byte); void tap_flush(unsigned cycles);
