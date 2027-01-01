; SPDX-License-Identifier: GPL-2.0-or-later
; WonderSwan test: two scrolling maps, 128 sprites, both windows inside and out, all four video modes, four voices and hiss.
; nasm -f bin ws-test.asm -o ws-test.wsc
        cpu 186
        bits 16
        org 0
%macro port 2
        mov al, %2
        out %1, al
%endmacro
start:  cli
        cld
        xor ax, ax
        mov ss, ax
        mov ds, ax
        mov es, ax
        mov sp, 0x0800
        port 0x60, 0xE0
        port 0x14, 1
        mov word [0x40], 0          ; frame
        mov word [0x42], 0x1234     ; random numbers
        mov di, 0x2000              ; tiles: half of them mostly empty
        mov cx, 0x5000
.tiles: call rnd
        test cx, 0x20
        jz .put
        mov bx, ax
        call rnd
        and ax, bx
        and ax, 0x3333
.put:   stosw
        loop .tiles
        mov di, 0x1000              ; maps 2 and 3
        mov cx, 0x800
.maps:  call rnd
        stosw
        loop .maps
        mov di, 0xFE00              ; colors
        mov cx, 256
.pal:   call rnd
        stosw
        loop .pal
        mov di, 0x0D00              ; waveforms
        mov cx, 32
.wave:  call rnd
        stosw
        loop .wave
        port 0x8F, 0x34
        mov dx, 0x20                ; mono palettes
.mono:  call rnd
        and al, 0x77
        out dx, al
        inc dx
        cmp dx, 0x40
        jne .mono
        port 0x1C, 0x20
        port 0x1D, 0x64
        port 0x1E, 0xA8
        port 0x1F, 0xFD
        port 0x07, 0x32
        port 0x04, 7
        port 0x05, 0
        port 0x06, 128
        port 0x91, 0x0F
        port 0x90, 0x0F
frame:  in al, 2                    ; wait for the end of the picture
        cmp al, 144
        jne frame
        mov bp, [0x40]
        inc word [0x40]
        mov ax, bp                  ; a new video mode every 256 frames
        shr ax, 8
        and ax, 3
        mov bx, ax
        mov al, [cs:modes + bx]
        out 0x60, al
        mov ax, bp                  ; windows change every 32
        shr ax, 5
        and ax, 7
        mov bx, ax
        mov al, [cs:shows + bx]
        out 0x00, al
        mov ax, bp
        shr al, 4
        out 0x01, al
        mov ax, bp                  ; scroll
        out 0x10, al
        out 0x13, al
        shr al, 1
        out 0x11, al
        neg al
        out 0x12, al
        mov ax, bp
        and al, 63
        out 0x08, al
        add al, 20
        out 0x09, al
        port 0x0A, 180
        port 0x0B, 120
        port 0x0C, 40
        port 0x0D, 30
        mov ax, bp
        shr al, 1
        add al, 60
        out 0x0E, al
        port 0x0F, 110
        mov di, 0x0E00              ; sprites
        mov cx, 128
.spr:   mov ax, cx
        shl ax, 9
        xor ax, cx
        stosw
        mov ax, cx
        imul ax, ax, 37
        add ax, bp
        stosb
        mov ax, cx
        imul ax, ax, 91
        test cl, 1
        jz .still
        sub ax, bp
.still: stosb
        loop .spr
        mov ax, bp                  ; a tune
        shr ax, 4
        and ax, 7
        mov bx, ax
        shl bx, 1
        mov ax, [cs:notes + bx]
        out 0x80, ax
        add ax, 5
        out 0x82, ax
        shr ax, 1
        add ax, 900
        out 0x84, ax
        mov ax, bp
        not al
        and al, 15
        mov ah, al
        shl ah, 4
        or al, ah
        out 0x88, al
        and al, 0xF7
        out 0x89, al
        and al, 0x7F
        out 0x8A, al
        mov ax, bp
        test al, 0x40
        jz .tone
        port 0x90, 0x8F
        mov ax, bp
        shr al, 4
        and al, 7
        or al, 0x10
        out 0x8E, al
        jmp .last
.tone:  port 0x90, 0x0F
.last:  mov ax, 1700
        out 0x86, ax
        port 0x8B, 0x55
        test bp, 0xFF               ; a new waveform now and then
        jnz .same
        mov di, 0x0D00
        mov cx, 8
.new:   call rnd
        stosw
        loop .new
.same:  in al, 2
        cmp al, 144
        je .same
        jmp frame
rnd:    mov ax, [0x42]
        imul ax, ax, 25173
        add ax, 13849
        mov [0x42], ax
        xchg al, ah
        ret
modes:  db 0xE0, 0xC0, 0x80, 0x00
shows:  db 0x07, 0x27, 0x37, 0x0F, 0x2F, 0x3F, 0x03, 0x05
notes:  dw 1750, 1782, 1814, 1838, 1864, 1887, 1899, 1920
        times 0xFFF0 - ($ - $$) db 0xFF
        jmp 0xF000:start
        db 0, 0, 1, 0, 0, 1, 0, 4, 0, 0, 0
