# SCENE2 · experimental

Version 2 of [SCENE1](https://github.com/lowtolerance/RBI), for games whose pictures carry no models of their own. Deflate, matrices, movements, drawing lists, sound and recovery are unchanged. It still names no console.

A client advertises `SCENE2`. The setup is `{"setup":{"scene":2,"size":[640,480]}}`, always at that size, with `"sound":2` as before.

`u` is an unsigned number, 7 bits to a byte, low bits first. `s` is a signed one: 0, -1, 1, -2 and so on.

## What changes in a packet

| Part | Change |
| --- | --- |
| Flags | Bit 4: mesh edits follow the meshes. Bit 8: fog follows those |
| Textures | Kind 3: a count less one, up to 255, of squares of four pixels. Then the squares, one byte of each at a time: red for all four pixels, green, blue, alpha. Then one byte for each square of the picture. Both sides must be even |
| Meshes | Places reach 67,108,864 either way. After the matrix numbers, a u says whether second colors follow, four bytes a corner, one channel at a time |
| Mesh edits | A count, then for each: the mesh, and a u with 1 for places, 2 for colors, 4 for second colors. A place is sent as its difference from where the last step would carry it, x for all corners, then y, then z. A color is a difference to add, a channel at a time |
| Fog | Color for table fog, color for corner fog, a float density, then 128 first values and 128 second values |
| Views | The fifth number is how near a corner may come before it is cut |
| Drawing calls | Bit 512: a count of hidden ranges, each as triangles skipped since the last range and how many to hide |

## Styles

| Name | Meaning |
| --- | --- |
| `stages` | As before. Only `tex0`, `flat`, `shade`, `one` and `zero` are used |
| `second` | Add the second color after the steps |
| `fog` | `table` looks up 1/w times the density. `vertex` uses the second color's alpha |
| `cut`, `level` | `level` drops pixels with less alpha than this, and makes the rest solid |
| `src`, `dst` | How the new and old pixels are weighed: 0 none, 1 all, 2 the other's color, 3 one less that, 4 new alpha, 5 one less that, 6 old alpha, 7 one less that |
| `cmp` | Depth is 1/w, so larger is nearer: 0 never, 1 farther, 2 equal, 3 farther or equal, 4 nearer, 5 different, 6 nearer or equal, 7 always |
| `write` | Keep the new depth |
| `smooth` | Blend the four nearest texels, measured from their centers |
| `cull` | 0 none, 1 counterclockwise on screen, 2 clockwise |
| `sort` | Draw neighboring calls with this set face by face, farthest first. Equal depths keep their order |

A rectangle is only used for the background, behind everything.

## Table fog

`z` is 1/w times the density, held between 1 and 255.9999. Its whole power of two `e` and the next four bits pick entry `16e + n`. The bits after those blend from the entry's second value to its first.

## Limits that differ

| Thing | Most |
| --- | --- |
| Textures held | 16 million pixels together, and 1,048,576 in one |
| Hidden ranges in one call | 4,096 |
