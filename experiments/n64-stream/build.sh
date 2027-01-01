#!/usr/bin/env bash
# Build only in a disposable Linux x86-64 directory. No global installs.
set -euo pipefail
rev=ac2198aa25faf4b4b9e9a1766c4824dd2adee8b1
test ! -e core || { echo 'Use a fresh working directory' >&2; exit 1; }
git init -q core
git -C core fetch --depth=1 https://github.com/libretro/parallel-n64.git "$rev"
git -C core checkout -q --detach FETCH_HEAD
(
  cd core
  src=mupen64plus-video-angrylion/n64video.c
  sed -i '/^ *al_capture_cmd(cmd_buf, rdp_cmd_len);/a\            {extern void rbi_cmd(const uint32_t *, unsigned); rbi_cmd(cmd_buf, rdp_cmd_len);}' "$src"
  grep -q 'rbi_cmd(cmd_buf' "$src"
  cp ../tiles.inc mupen64plus-video-angrylion/n64video/tiles.inc
  sed -i '/^    uint32_t cmd_id = CMD_ID(args);/a\    #include "tiles.inc"' mupen64plus-video-angrylion/n64video/rdp.c
  fb=mupen64plus-video-angrylion/n64video/rdp/fbuffer.c
  sed -i '/^    PAIRWRITE16(fb, rval, hval);/i\    {extern void rbi_write(uint32_t,uint16_t); if(!wid)rbi_write(fb,rval);}' "$fb"
  grep -q rbi_write "$fb"
  audio=mupen64plus-core/src/plugin/audio_libretro/audio_backend_libretro.c
  sed -i '/^   frames = size >> 2;/a\   {extern void rbi_dma(const void *,size_t); rbi_dma(buffer,size);}' "$audio"
  grep -q 'include "tiles.inc"' mupen64plus-video-angrylion/n64video/rdp.c
  grep -q rbi_dma "$audio"
  vi=mupen64plus-video-angrylion/n64video/vi.c
  sed -i '/^    frame_buffer = .*VI_ORIGIN.*;/a\    {extern void rbi_vi(uint32_t); rbi_vi(frame_buffer);}' "$vi"
  grep -q rbi_vi "$vi"
  sed -i '/uint16_t pix = vi_read_idx16((frame_buffer >> 1) + line + x);/a\                            {extern void rbi_pixel(unsigned,unsigned,uint32_t,uint16_t,unsigned); rbi_pixel(x,y,(frame_buffer>>1)+line+x,pix,ctrl.gamma_enable);}' "$vi"
  grep -q rbi_pixel "$vi"
  # Snapshot before a fresh graphics task. cxd4 DMA reads select the
  # pages copied from this snapshot, never the post-transform RDP stream.
  sp=mupen64plus-core/src/device/rcp/rsp/rsp_core.c
  su=mupen64plus-rsp-cxd4/su.c
  sed -i '/^        unprotect_framebuffers(\&sp->dp->fb);/a\        {extern void geo_begin(const void*,unsigned,const void*); geo_begin(sp->ri->rdram->dram,(unsigned)sp->ri->rdram->dram_size,sp->mem);}' "$sp"
  sed -i '/^        l_zb_shadow_armed = 1;/a\        {extern void geo_end(void); geo_end();}' "$sp"
  sed -i '/^                (offD > MAX_DRAM_DMA_ADDR) ? 0 : .*DRAM + offD);/a\            {extern void geo_read(unsigned); geo_read(offD);}' "$su"
  test "$(grep -c 'geo_begin(' "$sp")" = 1
  test "$(grep -c 'geo_end(' "$sp")" = 1
  test "$(grep -c 'geo_read(' "$su")" = 1
  # The frontend supplies rbi_cmd, and the final link checks unresolved symbols.
  sed -i 's/-Wl,--no-undefined//g' Makefile
  make -j2 HAVE_OPENGL=0 HAVE_GLIDE64=0 HAVE_GLIDEN64=0 HAVE_GLN64=0 HAVE_RICE=0 HAVE_PARALLEL=0 HAVE_PARALLEL_RSP=0
)
gcc -O2 -rdynamic -Icore/libretro-common/include tap.c core/parallel_n64_libretro.so -Wl,-rpath,'$ORIGIN/core' -o tap
