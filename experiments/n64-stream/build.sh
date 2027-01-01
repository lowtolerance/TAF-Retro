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
  # The frontend supplies rbi_cmd, and the final link checks unresolved symbols.
  sed -i 's/-Wl,--no-undefined//g' Makefile
  make -j2 HAVE_OPENGL=0 HAVE_GLIDE64=0 HAVE_GLIDEN64=0 HAVE_GLN64=0 HAVE_RICE=0 HAVE_PARALLEL=0 HAVE_PARALLEL_RSP=0
)
gcc -O2 -rdynamic -Icore/libretro-common/include tap.c core/parallel_n64_libretro.so -Wl,-rpath,'$ORIGIN/core' -o tap
