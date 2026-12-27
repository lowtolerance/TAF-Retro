#!/bin/sh
# Compile the emulators to WebAssembly. Needs wasi-sdk 24 (https://github.com/WebAssembly/wasi-sdk), git and make.
# Usage: WASI_SDK=/path/to/wasi-sdk scripts/build-cores.sh [core...]
set -e
cd "$(dirname "$0")/.."
: "${WASI_SDK:?Set WASI_SDK to the wasi-sdk folder}"
CC="$WASI_SDK/bin/clang" CXX="$WASI_SDK/bin/clang++" OUT="$PWD/cores" WORK="${WORK:-$PWD/build}" ONLY="$*"
FLAGS="-O3 -fno-strict-aliasing -fwrapv -w -msign-ext -mbulk-memory -D__LIBRETRO__ -DHAVE_STDINT_H -DPATH_MAX=1024 -DINLINE=inline -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_PROCESS_CLOCKS"
LINK="-mexec-model=reactor -Wl,--strip-all -Wl,--gc-sections -Wl,-z,stack-size=1048576 -Wl,--initial-memory=8388608 -Wl,--max-memory=134217728 -lwasi-emulated-signal -lwasi-emulated-process-clocks"

wanted() { [ -z "$ONLY" ] || case " $ONLY " in *" $1 "*) true;; *) false;; esac; }
fetch() { # name, address, commit
  [ -d "$WORK/$1/.git" ] || { git init -q "$WORK/$1"; git -C "$WORK/$1" remote add origin "$2"; }
  git -C "$WORK/$1" fetch -q --depth 1 origin "$3"; git -C "$WORK/$1" checkout -qf FETCH_HEAD
}
compile() { # name, flags, files...   EXTRA_C, EXTRA_CXX and EXTRA_LINK add to all of them
  name=$1 flags=$2; shift 2; mkdir -p "$WORK/obj/$name"; : > "$WORK/obj/$name.list"
  for f in "$@" "$OUT/host.c"; do
    o="$WORK/obj/$name/$(echo "$f" | tr '/' '_').o"; echo "$o" >> "$WORK/obj/$name.list"
    case $f in *.c) echo "$CC -std=gnu11 $FLAGS $flags $EXTRA_C -c $f -o $o";; *) echo "$CXX -std=gnu++14 -fno-rtti ${EXTRA_CXX:--fno-exceptions} $FLAGS $flags -c $f -o $o";; esac
  done | xargs -P "$(nproc)" -I{} sh -c '{}'
  "$CXX" $LINK $EXTRA_LINK $(cat "$WORK/obj/$name.list") -o "$OUT/$name.wasm"
  chmod 644 "$OUT/$name.wasm"; ls -l "$OUT/$name.wasm"
}
listed() { # name, folder that CORE_DIR means, its Makefile.common, make settings, more flags, more files
  # Each core's own Makefile.common says which files it needs.
  list=$(printf 'CORE_DIR := %s\ninclude %s\nshow:\n\t@echo $(INCFLAGS) $(COREDEFINES) $(FLAGS) $(CFLAGS)\n\t@echo $(SOURCES_C) $(SOURCES_CXX)\n' "$2" "$3" | make -s -f - show $4)
  compile "$1" "$(echo "$list" | sed -n 1p) $5" $(echo "$list" | sed -n 2p) $6
}
named() { for f in $3; do echo "$1/$2/$f.c"; done; }

HEADERS="$WORK/libretro/include" # libretro.h, for the two cores that are ours
fetch libretro https://github.com/libretro/libretro-common 0dba3604873f41c37cd166dfb700a335743cc343

if wanted gambatte; then
  fetch gambatte https://github.com/libretro/gambatte-libretro 5ab5012179b54dd2f8c142f324d3e714c98cecac
  listed gambatte "$WORK/gambatte/libgambatte/src" "$WORK/gambatte/Makefile.common" "" "-DVIDEO_RGB565 -DCC_RESAMPLER -DCC_RESAMPLER_NO_HIGHPASS"
fi
if wanted fceumm; then
  fetch fceumm https://github.com/libretro/libretro-fceumm 774c6245593a47c182ba5818b9a8b5614743a788
  listed fceumm "$WORK/fceumm/src" "$WORK/fceumm/Makefile.common" "" "-UINLINE"
fi
if wanted chip8; then compile chip8 "-I$HEADERS" "$OUT/chip8/chip8.c"; fi
if wanted lakesnes; then
  fetch lakesnes https://github.com/angelo-wf/LakeSnes 9db90b86e46a377609305e298dd92d71cd1d4c8a
  compile lakesnes "-I$HEADERS -I$WORK/lakesnes/snes" "$OUT/lakesnes/libretro.c" "$WORK"/lakesnes/snes/*.c
fi
if wanted smsplus; then
  fetch smsplus https://github.com/libretro/smsplus-gx ebb3fe198834b655162aed6a58cba270ff3de508
  # It knows a Game Gear game by its header, which homebrew often lacks. Go by the file name too.
  sed -i 's|^   /\* Load ROM \*/$|   if (strcmp(strrchr(info->path, 46), ".gg") == 0) option.console = 3;|' "$WORK/smsplus/source/ports/libretro/smsplus_libretro.c"
  listed smsplus "$WORK/smsplus" "$WORK/smsplus/Makefile.common" "SOUND_ENGINE=maxim_sn76489 ZIP_SUPPORT=0" "-DLSB_FIRST -DALIGN_DWORD"
fi
if wanted clownmdemu; then
  # Its processor jumps out of the middle of an instruction, which needs WebAssembly's exceptions.
  [ -d "$WORK/clownmdemu/.git" ] || git clone -q https://github.com/Clownacy/clownmdemu-libretro "$WORK/clownmdemu"
  git -C "$WORK/clownmdemu" checkout -q a4e557c73258e890fd94542d88c6249d8d98ed75; git -C "$WORK/clownmdemu" submodule update -q --init --recursive --depth 1
  EXTRA_LINK=-lsetjmp; compile clownmdemu "-I$WORK/clownmdemu/libretro-common/include -DCC_RESAMPLER -mllvm -wasm-enable-sjlj" "$WORK/clownmdemu/unity.c"; EXTRA_LINK=
fi
if wanted pcefast; then
  fetch pcefast https://github.com/libretro/beetle-pce-fast-libretro 2e08e70fdb558ad865b738d48ffab5b03c4716e7
  listed pcefast "$WORK/pcefast" "$WORK/pcefast/Makefile.common" "NEED_TREMOR=1 NEED_BPP=16 NEED_BLIP=1 FRONTEND_SUPPORTS_RGB565=1 HAVE_CHD=0" "-DWANT_16BPP -DLSB_FIRST -DMEDNAFEN_VERSION_NUMERIC=9390"
fi
if wanted ngp; then
  fetch ngp https://github.com/libretro/beetle-ngp-libretro a50d5ac288a81f2104ddf43195a4efdd15c72227
  listed ngp "$WORK/ngp" "$WORK/ngp/Makefile.common" "NEED_BPP=16 NEED_BLIP=1 FRONTEND_SUPPORTS_RGB565=1" "-DLSB_FIRST -DMEDNAFEN_VERSION_NUMERIC=9390"
fi
if wanted wswan; then
  fetch wswan https://github.com/libretro/beetle-wswan-libretro 77d26500ac23f7d30ecfd4014a9ce2bdcbe67963
  listed wswan "$WORK/wswan" "$WORK/wswan/Makefile.common" "FRONTEND_SUPPORTS_RGB565=1" "-DLSB_FIRST -DWANT_16BPP -DMEDNAFEN_VERSION_NUMERIC=9390"
fi
if wanted prosystem; then
  fetch prosystem https://github.com/libretro/prosystem-libretro 8a88014287c7a01cd568067e5a557d0a2b2a051f
  listed prosystem "$WORK/prosystem/core" "$WORK/prosystem/Makefile.common"
fi
if wanted stella2014; then
  fetch stella2014 https://github.com/libretro/stella2014-libretro 7d1361e407e63f29e52892655069e5fb4096e691
  EXTRA_CXX="-fexceptions -fignore-exceptions"
  cd "$WORK/stella2014"; listed stella2014 "$WORK/stella2014/stella" "$WORK/stella2014/Makefile.common" "LIBRETRO_DIR=$WORK/stella2014" "" "$OUT/nothrow.c"; cd "$OUT/.."
  EXTRA_CXX=
fi
if wanted mgba; then
  fetch mgba https://github.com/libretro/mgba 0756cfb071bf1031b60777cfa02efa360a015c32; M="$WORK/mgba/src"
  compile mgba "-I$HEADERS -I$WORK/mgba/include -I$M -I$M/platform/libretro -DM_CORE_GBA -DM_CORE_GB -DMINIMAL_CORE=2 -DDISABLE_THREADING -DHAVE_LOCALE -DHAVE_STRDUP -DHAVE_STRNDUP -DHAVE_LOCALTIME_R -DM_PI=3.14159265358979323846 -DCOLOR_16_BIT -DCOLOR_5_6_5 -D_GNU_SOURCE" "$OUT/mgba/version.c" \
    $(named "$M" arm "arm decoder-arm decoder decoder-thumb isa-arm isa-thumb") $(named "$M" core "bitmap-cache cache-set cheats config core directories interface lockstep log map-cache serialize sync thread tile-cache timing") \
    $(named "$M" gba "audio bios cart/ereader cart/gpio cart/matrix cart/unlicensed cart/vfame cheats cheats/codebreaker cheats/gameshark cheats/parv3 core dma gba hle-bios input io memory overrides renderers/cache-set renderers/common renderers/gl renderers/software-bg renderers/software-mode0 renderers/software-obj renderers/video-software savedata serialize sharkport sio sio/gbp timer video") \
    $(named "$M" gb "audio cheats core gb input io mbc mbc/huc-3 mbc/licensed mbc/mbc mbc/pocket-cam mbc/tama5 mbc/unlicensed memory overrides serialize renderers/cache-set renderers/software sio timer video") $(named "$M" sm83 "decoder isa-sm83 sm83") \
    $(named "$M" util "circle-buffer configuration crc32 formatting gbk-table hash md5 sha1 string table vector vfs audio-buffer convolve elf-read geometry image image/export image/font image/png-io patch patch-fast patch-ips patch-ups ring-fifo sfo text-codec vfs/vfs-mem vfs/vfs-fifo memory") "$M/third-party/inih/ini.c" "$M"/platform/libretro/*.c
fi
if wanted pokemini; then
  fetch pokemini https://github.com/libretro/PokeMini 132111b76343559860532a1ccc094f93f1ed5650
  # TAF-Retro supplies the bundled FreeBIOS and per-caller EEPROM in memory.
  # Never initialize file paths from a frontend directory that isn't present.
  sed -i '
    /Set file paths/,/^}/c\
    CommandLine.forcefreebios = 1;\
    CommandLine.eeprom_file[0] = 0;\
    CommandLine.bios_file[0] = 0;\
}
    /if (FileExist(CommandLine.eeprom_file))/,/^[[:space:]]*}/d
    /^void \*retro_get_memory_data(unsigned type)/,+1 { /^{$/a\
    if (type == RETRO_MEMORY_SAVE_RAM) return EEPROM;
    }
    /^size_t retro_get_memory_size(unsigned type)/,+1 { /^{$/a\
    if (type == RETRO_MEMORY_SAVE_RAM) return 8192;
    }
  ' "$WORK/pokemini/libretro/libretro.c"
  listed pokemini "$WORK/pokemini" "$WORK/pokemini/build/Makefile.common" "" "-ffile-prefix-map=$WORK=build -DLSB_FIRST -D_GNU_SOURCE"
fi
if wanted vb; then
  fetch vb https://github.com/libretro/beetle-vb-libretro 3d8052cfee21bf3987545edc684c37f150155d4f
  listed vb "$WORK/vb" "$WORK/vb/Makefile.common" "NEED_BLIP=1 NEED_BPP=16 FRONTEND_SUPPORTS_RGB565=1 NO_COMPUTED_GOTO=1" "-ffile-prefix-map=$WORK=build -DLSB_FIRST -DMEDNAFEN_VERSION_NUMERIC=9390"
fi
if wanted supergrafx; then
  fetch supergrafx https://github.com/libretro/beetle-supergrafx-libretro 9c11dcd213a79d57d2c86313971631af801f2cdc
  EXTRA_CXX="-fexceptions -fignore-exceptions"
  listed supergrafx "$WORK/supergrafx" "$WORK/supergrafx/Makefile.common" "NEED_CD=1 NEED_TREMOR=1 NEED_BPP=16 NEED_BLIP=1 FRONTEND_SUPPORTS_RGB565=1 HAVE_CHD=0" "-ffile-prefix-map=$WORK=build -DLSB_FIRST -DMEDNAFEN_VERSION_NUMERIC=1290 -DSIZEOF_DOUBLE=8 -DSTDC_HEADERS -D__STDC_LIMIT_MACROS -D_LOW_ACCURACY_" "$OUT/nothrow.c"
  EXTRA_CXX=
fi
