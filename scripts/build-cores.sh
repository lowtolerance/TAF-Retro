#!/bin/sh
# Compile the emulators to WebAssembly. Needs wasi-sdk 24 (https://github.com/WebAssembly/wasi-sdk) and git.
# Usage: WASI_SDK=/path/to/wasi-sdk scripts/build-cores.sh
set -e
cd "$(dirname "$0")/.."
: "${WASI_SDK:?Set WASI_SDK to the wasi-sdk folder}"
CC="$WASI_SDK/bin/clang" CXX="$WASI_SDK/bin/clang++" OUT="$PWD/cores" WORK="${WORK:-$PWD/build}"
FLAGS="-O3 -fno-strict-aliasing -fwrapv -w -msign-ext -mbulk-memory -D__LIBRETRO__ -DHAVE_STDINT_H -DPATH_MAX=1024 -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_PROCESS_CLOCKS"
LINK="-mexec-model=reactor -Wl,--strip-all -Wl,--gc-sections -Wl,-z,stack-size=524288 -Wl,--initial-memory=8388608 -Wl,--max-memory=67108864"

fetch() { # name, address, commit
  [ -d "$WORK/$1/.git" ] || { git init -q "$WORK/$1"; git -C "$WORK/$1" remote add origin "$2"; }
  git -C "$WORK/$1" fetch -q --depth 1 origin "$3"; git -C "$WORK/$1" checkout -q FETCH_HEAD
}
build() { # name, folder that holds Makefile.common's CORE_DIR, extra flags
  name=$1 core=$2 extra=$3; mkdir -p "$WORK/obj/$name"
  # Each core's own Makefile.common says which files it needs.
  list=$(printf 'CORE_DIR := %s\ninclude %s\nshow:\n\t@echo $(INCFLAGS) $(COREDEFINES)\n\t@echo $(SOURCES_C) $(SOURCES_CXX) $(EXTRA)\n' "$core" "$4" | make -s -f - show EXTRA="$5")
  flags=$(echo "$list" | sed -n 1p) objects=
  for f in $(echo "$list" | sed -n 2p) "$OUT/host.c"; do
    o="$WORK/obj/$name/$(echo "$f" | tr '/' '_').o"; objects="$objects $o"
    case $f in *.cpp) echo "$CXX -std=gnu++11 -fno-exceptions -fno-rtti $FLAGS $flags $extra -c $f -o $o";; *) echo "$CC -std=gnu11 $FLAGS $flags $extra -c $f -o $o";; esac
  done | xargs -P "$(nproc)" -I{} sh -c '{}'
  for f in $(echo "$list" | sed -n 2p) "$OUT/host.c"; do echo "$WORK/obj/$name/$(echo "$f" | tr '/' '_').o"; done > "$WORK/obj/$name.list"
  "$CXX" $LINK $(cat "$WORK/obj/$name.list") -o "$OUT/$name.wasm"
  ls -l "$OUT/$name.wasm"
}

fetch gambatte https://github.com/libretro/gambatte-libretro 5ab5012179b54dd2f8c142f324d3e714c98cecac
fetch fceumm https://github.com/libretro/libretro-fceumm 774c6245593a47c182ba5818b9a8b5614743a788
G="$WORK/gambatte/libgambatte" F="$WORK/fceumm/src"
build gambatte "$G/src" "-DVIDEO_RGB565 -DCC_RESAMPLER -DCC_RESAMPLER_NO_HIGHPASS" "$WORK/gambatte/Makefile.common"
build fceumm "$F" "" "$WORK/fceumm/Makefile.common"
