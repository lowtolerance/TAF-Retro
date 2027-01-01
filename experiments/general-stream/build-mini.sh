#!/bin/sh
# Build desktop versions of the seven simple consoles, each with the same tap. Needs git, make, a C and a C++ compiler.
# build-mini.sh [chip8 smsplus pcefast ngp wswan prosystem stella2014]
set -e
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); mkdir -p "$root/build/general-stream/mini"; out="$root/build/general-stream"; work="$out/mini"; only="$*"
fetch() { [ -d "$work/$1/.git" ] || { git init -q "$work/$1"; git -C "$work/$1" remote add origin "https://github.com/libretro/$2"; }; git -C "$work/$1" fetch -q --depth 1 origin "$3"; git -C "$work/$1" checkout -qf FETCH_HEAD; [ "$1" = libretro ] || git -C "$work/$1" apply "$here/$1-tap.patch"; }
wanted() { [ -z "$only" ] || case " $only " in *" $1 "*) true;; *) false;; esac; }
# Some emulators carry an older libretro.h of their own, which has to win.
flags="-O2 -w -fno-strict-aliasing -fwrapv -fcommon -D__LIBRETRO__ -DHAVE_STDINT_H -DPATH_MAX=1024 -DINLINE=inline -I$here -idirafter $work/libretro/include"
compile() {
  name=$1 extra=$2; shift 2; o="$work/obj-$name"; rm -rf "$o"; mkdir -p "$o"
  for f in "$@" "$here/mini-tap.c"; do
    case $f in *.c) tool="${CC:-cc} -std=gnu11";; *) tool="${CXX:-c++} -std=gnu++14";; esac
    echo "$tool $flags $extra -c $f -o $o/$(echo "$f" | tr / _).o"
  done | xargs -P "$(nproc 2>/dev/null || echo 2)" -I{} sh -c '{}'
  ${CXX:-c++} "$o"/*.o -lm -o "$out/$name-tap"; echo "Built $out/$name-tap"
}
# listed name core-folder makefile make-settings more-flags: the core's own makefile says which files it needs.
listed() {
  list=$(printf 'CORE_DIR := %s\ninclude %s\nshow:\n\t@echo $(INCFLAGS) $(COREDEFINES) $(FLAGS) $(CFLAGS)\n\t@echo $(SOURCES_C) $(SOURCES_CXX)\n' "$2" "$3" | make -s -f - show $4)
  compile "$1" "$(echo "$list" | sed -n 1p) $5" $(echo "$list" | sed -n 2p)
}
fetch libretro libretro-common 0dba3604873f41c37cd166dfb700a335743cc343
mednafen="-DLSB_FIRST -DMEDNAFEN_VERSION_NUMERIC=9390"
if wanted chip8; then mkdir -p "$work/chip8"; cp "$root/cores/chip8/chip8.c" "$work/chip8/"; patch -s -d "$work/chip8" -p1 < "$here/chip8-tap.patch"; compile chip8 "" "$work/chip8/chip8.c"; fi
if wanted smsplus; then fetch smsplus smsplus-gx ebb3fe198834b655162aed6a58cba270ff3de508; listed smsplus "$work/smsplus" "$work/smsplus/Makefile.common" "SOUND_ENGINE=maxim_sn76489 ZIP_SUPPORT=0" "-DLSB_FIRST -DALIGN_DWORD"; fi
if wanted pcefast; then fetch pcefast beetle-pce-fast-libretro 2e08e70fdb558ad865b738d48ffab5b03c4716e7; listed pcefast "$work/pcefast" "$work/pcefast/Makefile.common" "NEED_TREMOR=1 NEED_BPP=16 NEED_BLIP=1 FRONTEND_SUPPORTS_RGB565=1 HAVE_CHD=0" "-DWANT_16BPP $mednafen"; fi
if wanted ngp; then fetch ngp beetle-ngp-libretro a50d5ac288a81f2104ddf43195a4efdd15c72227; listed ngp "$work/ngp" "$work/ngp/Makefile.common" "NEED_BPP=16 NEED_BLIP=1 FRONTEND_SUPPORTS_RGB565=1" "$mednafen"; fi
if wanted wswan; then fetch wswan beetle-wswan-libretro 77d26500ac23f7d30ecfd4014a9ce2bdcbe67963; listed wswan "$work/wswan" "$work/wswan/Makefile.common" "FRONTEND_SUPPORTS_RGB565=1" "-DWANT_16BPP $mednafen"; fi
if wanted prosystem; then fetch prosystem prosystem-libretro 8a88014287c7a01cd568067e5a557d0a2b2a051f; listed prosystem "$work/prosystem/core" "$work/prosystem/Makefile.common"; fi
if wanted stella2014; then fetch stella2014 stella2014-libretro 7d1361e407e63f29e52892655069e5fb4096e691; (cd "$work/stella2014"; listed stella2014 "$work/stella2014/stella" "$work/stella2014/Makefile.common" "LIBRETRO_DIR=$work/stella2014"); fi
