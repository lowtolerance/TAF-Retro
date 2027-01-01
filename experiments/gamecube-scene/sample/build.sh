#!/bin/sh
# Needs gcc for PowerPC, such as Debian's gcc-powerpc-linux-gnu.
cd "$(dirname "$0")" && ${PPC_CC:-powerpc-linux-gnu-gcc} -std=gnu11 -O2 -mcpu=750 -mhard-float -fno-pic -static -nostdlib -ffreestanding -fno-stack-protector -fno-tree-loop-distribute-patterns -fno-asynchronous-unwind-tables -Wl,-Ttext=0x80003100,--build-id=none,-z,max-page-size=32,-e,_start,-z,noexecstack sample.c -o "${1:-sample.elf}"
