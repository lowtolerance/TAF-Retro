; Boot sector probe for TAF-DOS's VGA capture. Mode 13h, then unchained VGA scrolling with palette cycling, then 16-color EGA scrolling.
org 0x7c00
  xor ax,ax
  mov ds,ax
  mov ss,ax
  mov sp,0x7c00
  mov [drive],dl
  mov ax,0x0204
  mov bx,0x7e00
  mov es,ax
  xor ax,ax
  mov es,ax
  mov ax,0x0203
  mov cx,2
  mov dh,0
  mov dl,[drive]
  int 0x13
  jmp main
drive: db 0
times 510-($-$$) db 0
dw 0xaa55
main:
  mov ax,0x13
  int 0x10
  mov ax,0xa000
  mov es,ax
  xor di,di
  xor bx,bx
.y: xor cx,cx
.x: mov ax,cx
  xor ax,bx
  stosb
  inc cx
  cmp cx,320
  jb .x
  inc bx
  cmp bx,200
  jb .y
  mov cx,60
  call hold
; a moving 16x16 square, drawn and put back
  mov word [n],0
.m: call sync
  mov ax,[n]
  mov bx,ax
  call square
  inc word [n]
  cmp word [n],120
  jb .m
; unchain: 1024 pixels wide in memory
  mov dx,0x3c4
  mov ax,0x0604
  out dx,ax
  mov dx,0x3d4
  mov ax,0x0014
  out dx,ax
  mov ax,0xe317
  out dx,ax
  mov ax,0x8013
  out dx,ax
  mov bp,0
.plane: mov dx,0x3c4
  mov cx,bp
  mov ah,1
  shl ah,cl
  mov al,2
  out dx,ax
  xor di,di
.p: mov ax,di
  mov bx,di
  shr bx,8
  shr ax,2
  and ax,15
  add ax,bx
  and al,0x3f
  add ax,bp
  stosb
  cmp di,0xc800
  jb .p
  inc bp
  cmp bp,4
  jb .plane
  mov word [n],0
.s: mov dx,0x3d4
  mov ax,[n]
  shr ax,2
  mov bh,al
  mov bl,0x0d
  xchg ax,bx
  out dx,ax
  mov ah,bh
  mov al,0x0c
  out dx,ax
  call sync
  mov dx,0x3c0
  mov al,0x33
  out dx,al
  mov ax,[n]
  and al,3
  shl al,1
  out dx,al
; turn eight colors
  mov dx,0x3c8
  mov al,16
  out dx,al
  inc dx
  mov cx,24
  mov ax,[n]
.c: add al,9
  and al,63
  out dx,al
  loop .c
  inc word [n]
  cmp word [n],300
  jb .s
; EGA 320x200 in 16 colors
  mov ax,0x0d
  int 0x10
  mov ax,0xa000
  mov es,ax
  xor di,di
.e: mov dx,0x3c4
  mov ax,di
  shr ax,3
  and ah,15
  mov ah,al
  and ah,15
  mov al,2
  out dx,ax
  mov ax,di
  stosb
  cmp di,16000
  jb .e
  mov word [n],0
.g: mov dx,0x3d4
  mov ax,[n]
  shr ax,3
  mov ah,al
  mov al,0x0d
  out dx,ax
  call sync
  inc word [n]
  cmp word [n],200
  jb .g
  mov al,0x42
  out 0xe9,al
  hlt
  jmp $
hold: call sync
  loop hold
  ret
sync: push ax
  push dx
  mov dx,0x3da
.a: in al,dx
  test al,8
  jnz .a
.b: in al,dx
  test al,8
  jz .b
  pop dx
  pop ax
  ret
square: mov di,320*90
  add di,bx
  mov bx,16
.r: mov cx,16
  mov ax,[n]
  or al,1
  rep stosb
  add di,304
  dec bx
  jnz .r
  ret
n: dw 0
times 2048-($-$$) db 0
times 1474560-($-$$) db 0
