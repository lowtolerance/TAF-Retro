#!/bin/sh
# Build a desktop FCEUmm with a tap on its picture and sound chips. Needs git, make and gcc or clang.
set -e
here=$(cd "$(dirname "$0")" && pwd); work="$here/../../build/nes-stream"; core="$work/fceumm"
mkdir -p "$work"
[ -d "$core/.git" ] || { git init -q "$core"; git -C "$core" remote add origin https://github.com/libretro/libretro-fceumm; }
git -C "$core" fetch -q --depth 1 origin 774c6245593a47c182ba5818b9a8b5614743a788
git -C "$core" checkout -qf FETCH_HEAD
git -C "$core" apply "$here/fceumm-tap.patch"
list=$(printf 'CORE_DIR := %s\ninclude %s\nshow:\n\t@echo $(INCFLAGS) $(COREDEFINES) $(FLAGS) $(CFLAGS)\n\t@echo $(SOURCES_C)\n' "$core/src" "$core/Makefile.common" | make -s -f - show)
${CC:-cc} -std=gnu11 -O2 -w -fno-strict-aliasing -fwrapv -D__LIBRETRO__ -DHAVE_STDINT_H -DPATH_MAX=1024 -DINLINE=inline -I"$here" \
  $(echo "$list" | sed -n 1p) -UINLINE $(echo "$list" | sed -n 2p) "$here/tap.c" -lm -o "$work/nestap"
echo "Built $work/nestap"
