#!/bin/sh
# Build a desktop Gambatte with a tap on its picture and sound hardware. Needs git, make, a C and a C++ compiler.
set -e
here=$(cd "$(dirname "$0")" && pwd); work="$here/../../build/general-stream"; core="$work/gambatte"
mkdir -p "$work/obj"; work=$(cd "$work" && pwd); core="$work/gambatte"
[ -d "$core/.git" ] || { git init -q "$core"; git -C "$core" remote add origin https://github.com/libretro/gambatte-libretro; }
git -C "$core" fetch -q --depth 1 origin 5ab5012179b54dd2f8c142f324d3e714c98cecac
git -C "$core" checkout -qf FETCH_HEAD
git -C "$core" apply "$here/gambatte-tap.patch"
list=$(printf 'CORE_DIR := %s\ninclude %s\nshow:\n\t@echo $(INCFLAGS)\n\t@echo $(SOURCES_C)\n\t@echo $(SOURCES_CXX)\n' "$core/libgambatte/src" "$core/Makefile.common" | make -s -f - show)
flags="-O2 -w -fno-strict-aliasing -fwrapv -D__LIBRETRO__ -DHAVE_STDINT_H -DINLINE=inline -DVIDEO_RGB565 -I$here $(echo "$list" | sed -n 1p)"
rm -f "$work"/obj/*.o
for f in $(echo "$list" | sed -n '2,3p') "$here/gb-tap.cpp"; do
  case $f in *.c) tool=${CC:-cc};; *) tool=${CXX:-c++};; esac
  echo "$tool $flags -c $f -o $work/obj/$(basename "$f").o"
done | xargs -P "$(nproc 2>/dev/null || echo 2)" -I{} sh -c '{}'
${CXX:-c++} "$work"/obj/*.o -o "$work/gbtap"
echo "Built $work/gbtap"
