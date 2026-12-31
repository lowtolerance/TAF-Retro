/* SPDX-License-Identifier: GPL-2.0-or-later */
/* The tap. Keeps a copy of what the video chip can see and logs every difference before it is used. */
#include <stdio.h>
#include <string.h>
#include <stdint.h>
#include <stdlib.h>
#include "tap.h"
#include "libretro.h"
extern uint8_t NTARAM[0x800], PALRAM[0x20], SPRAM[0x100], *vnapage[4], *VPage[8], *XBuf;
static uint8_t nt[0x800], pal[0x20], oam[0x100], chr[0x2000], map[4]; static FILE *out; static int on;
static void b(int v){ fputc(v,out); } static void w(int v){ b(v&255); b(v>>8); }
static void diff(int region,uint8_t *old,const uint8_t *now,int n){
  int i=0,j,k; while(i<n){ if(old[i]==now[i]){i++;continue;} for(j=k=i;j<n&&j-k<4&&j-i<255;j++) if(old[j]!=now[j]) k=j; k++;
    b('M'); b(region); w(i); b(k-i); fwrite(now+i,1,(size_t)(k-i),out); memcpy(old+i,now+i,(size_t)(k-i)); i=k; } }
static void sync_state(void){ uint8_t m[4]; int i;
  diff(0,nt,NTARAM,0x800); diff(1,pal,PALRAM,0x20); diff(2,oam,SPRAM,0x100);
  for(i=0;i<8;i++) if(memcmp(chr+i*1024,VPage[i]+i*1024,1024)){ uint8_t t[0x2000]; memcpy(t,chr,0x2000); memcpy(t+i*1024,VPage[i]+i*1024,1024); diff(3,chr,t,0x2000); }
  for(i=0;i<4;i++) m[i]=vnapage[i]>=NTARAM&&vnapage[i]<NTARAM+0x800?(uint8_t)((vnapage[i]-NTARAM)>>10):255;
  if(memcmp(m,map,4)){ b('N'); fwrite(m,1,4,out); memcpy(map,m,4); } }
void tap_bg(int l,int f,int t,unsigned v,int x,int c,int m){ if(!on)return; sync_state(); b('B'); b(l); b(f); b(t); w((int)v&0x7fff); b(x); b(c); b(m); }
void tap_fetch(int l,int c){ if(!on||l>239)return; sync_state(); b('S'); b(l); b(c); }
void tap_sprites(void){ if(!on)return; sync_state(); b('R'); }
void tap_compose(int l,int m){ if(!on)return; b('C'); b(l); b(m); }

static FILE *snd_out; static unsigned total; static int16_t left[4096]; static size_t have;
static void d(unsigned v){ fwrite(&v,4,1,snd_out); }
void tap_apu(int r,int v,unsigned at){ if(snd_out){ fputc(65,snd_out); fputc(r,snd_out); fputc(v,snd_out); d(at);} }
void tap_dmc(int v){ if(snd_out){ fputc(68,snd_out); fputc(v,snd_out);} }
void tap_flush(unsigned c){ total=c; }
static int pad; static int16_t *snd;
static void video(const void *d,unsigned w_,unsigned h,size_t p){(void)d;(void)w_;(void)h;(void)p;}
static void audio(int16_t l,int16_t r){(void)l;(void)r;} static size_t batch(const int16_t *p,size_t n){ size_t i; for(i=0;i<n&&have<4096;i++) left[have++]=p[2*i]; return n;}
static void poll(void){} static int16_t state(unsigned port,unsigned dev,unsigned idx,unsigned id){ (void)dev;(void)idx; if(port)return 0; if(id==RETRO_DEVICE_ID_JOYPAD_MASK)return (int16_t)pad; return pad>>id&1; }
static bool env(unsigned c,void *d){ if(c==RETRO_ENVIRONMENT_SET_PIXEL_FORMAT)return true; if(c==RETRO_ENVIRONMENT_GET_INPUT_BITMASKS)return true; if(c==RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY||c==RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY){*(const char**)d="/tmp";return true;} return false; }
int main(int n,char **a){ /* rom script skip frames out : script lines "frame mask" */
  struct retro_game_info g={0}; FILE *f=fopen(a[1],"rb"),*s=fopen(a[2],"r"); int skip=atoi(a[3]),count=atoi(a[4]),i,at=0,m=0; (void)snd;
  static char rom[1<<22]; g.path=a[1]; g.size=fread(rom,1,sizeof rom,f); g.data=rom; out=fopen(a[5],"wb"); if(n>6) snd_out=fopen(a[6],"wb");
  retro_set_environment(env); retro_set_video_refresh(video); retro_set_audio_sample(audio); retro_set_audio_sample_batch(batch); retro_set_input_poll(poll); retro_set_input_state(state);
  retro_init(); if(!retro_load_game(&g)){puts("load failed");return 1;} memset(map,254,4);
  if(fscanf(s,"%d %i",&at,&m)!=2)at=1<<30;
  for(i=0;i<skip+count;i++){ while(i>=at){ pad=m; if(fscanf(s,"%d %i",&at,&m)!=2)at=1<<30; } on=i>=skip; have=0; retro_run(); if(snd_out){ fputc(70,snd_out); d(total); d((unsigned)have); fwrite(left,2,have,snd_out); } if(on){ b('F'); fwrite(XBuf,1,256*240,out);} }
  fclose(out); if(snd_out) fclose(snd_out); return 0; }
