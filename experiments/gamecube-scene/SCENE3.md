# SCENE3 · experimental

Version 3 of [SCENE1](https://github.com/lowtolerance/RBI), for games with richer shading. Movements, new matrices, sound and recovery work as in SCENE1, and artwork as in [SCENE2](../dreamcast-scene/SCENE2.md). It names no console.

A client advertises `SCENE3`. The setup is `{"setup":{"scene":3,"size":[640,480]}}`, always at that size, with `"sound":2` as before.

`u` is an unsigned number, 7 bits to a byte, low bits first. `s` is a signed one: 0, -1, 1, -2 and so on. `f` is a little-endian float and `word` four bytes, high first. Packets are raw Deflate, with the last 32 KB as the dictionary.

## Packet

| Part | Contents |
| --- | --- |
| Flags | u. Bit 1: things to forget follow. Bit 2: a new background follows |
| Forget | Artwork, models, styles and views, each a count and then ascending numbers as differences |
| Background | word, red first. Every picture starts from it |
| Artwork | As in SCENE2. Its wrapping is 0, because styles carry that |
| Models | Below |
| Model edits | Below |
| Styles | A count, then each as a length and JSON |
| Views | A count, then 16 f of projection and 6 f: scale x and y, center x and y, and scale and offset of depth |
| Cells | A count, then each: u cell, u count, and that many f. A lamp takes 16 and a coordinate matrix 12 |
| Drawing list | As in SCENE1. A new call is u style, u model, a count of pictures with each number plus one or 0 for none, then a change |
| New matrices, movements | As in SCENE1 |

**Change:** a u mask, then these in order.

| Bit | Field |
| ---: | --- |
| 1 | Fixed colors: a count up to 48, then s differences from before. Numbers left out are 0. First four registers, then four constants, then ambient and own color for both channels, each red, green, blue, alpha |
| 2 | View, u |
| 4, 8, 16 | Matrices, lamps and coordinate matrices: a count, then numbers |

**Model:** u corner count, u what it has, s power of two for places, then lists. Places, x for all corners, then y, then z, as s differences. Bit 1: directions, three signed bytes, one axis at a time. Bits 2 and 4: first and second color, one channel at a time. Bit 8: a byte a corner for its matrix. Bits 16 to 2048: coordinates, each with s power of two and then two lists of s differences. Last a u triangle count and every corner number as an s difference.

**Model edit:** u model, u what changes. 1 places, as the difference from where the last step would carry them. 2 directions, 4 and 8 colors, as bytes to add. 16 to 2048 coordinates, as s to add.

## Style

Every key is required. Colors count from 0 to 255.

| Key | Meaning |
| --- | --- |
| `steps` | 1 to 16 lists of 25 numbers, below |
| `art` | For each picture, null or: wrap x and y (0 edge, 1 repeat, 2 mirror), smooth when large, smooth when small, smaller copies (0 none, 1 nearest, 2 blended), and how much smaller to lean |
| `paths` | For each coordinate: source, and whether to divide by the third number. 0 place, 1 direction, 2 and 3 a lit color, 4 to 11 the model's own. Places and directions count as (x, y, z, 1), the rest as (x, y, 1, 1). Three rows of four give x, y and the divisor, in texels |
| `light` | For both channels, null for the corner's color, or color and alpha as: own color from the corner, lit, ambient from the corner, facing (0 ignored, 1 signed, 2 not below 0), falloff (0 and 2 none, 1 shine, 3 cone and distance), and a bit for each lamp |
| `cut` | null, or two comparisons of alpha, each a kind and a number, and how they join: 0 both, 1 either, 2 one only, 3 alike |
| `blend` | New and old weight as in SCENE2, and whether to take the new from the old instead |
| `write`, `alpha` | Keep color, keep alpha, and a fixed alpha to leave behind or -1 |
| `depth` | Comparison, and whether to keep the new depth |
| `cull` | 0 none, 1 counterclockwise on screen, 2 clockwise, 3 both |
| `fog` | null, or kind, flat, a, b, c and a color |
| `box` | Left, top, right, bottom |

Comparisons: 0 never, 1 less, 2 equal, 3 less or equal, 4 greater, 5 different, 6 greater or equal, 7 always. Depth runs from 0 near to 1 far in 24 bits.

**Step:** four color sources, four alpha sources, color arithmetic, alpha arithmetic, a constant for color and one for alpha, a picture (-1 none, -2 white), its coordinate, a channel (0, 1, or 7 for zero), and how to rearrange the channel's color and the picture's, two bits for each of red, green, blue and alpha.

Color sources are register 0 and its alpha, then registers 1, 2 and 3 the same way, the picture (8) and its alpha, the channel (10) and its alpha, 255, 128, the constant and zero. Alpha sources are the four registers, picture, channel, constant and zero.

Arithmetic is bias (0 none, 1 plus 128, 2 minus 128, 3 compare), subtract, clamp, scale (1, 2, 4, a half) and the register to fill. The result is (d + bias ± (a + (b − a) × c)) × scale, held between 0 and 255, or with no clamp between −1024 and 1023. a, b and c use only their low eight bits. Comparing adds c to d where a is greater than b, or equal to it with subtract set, looking at red, two colors, three colors or each alone.

**Constant:** 0 to 7 are eighths from 1 down to 1/8. 12 to 15 are a constant's color. 16 to 31 are one number of a constant, red for all four, then green, blue and alpha.

**Lamp:** color, three numbers for the cone, three for distance, place and direction, all as the eye sees them.

**Fog:** e is a × depth if flat, or else a ÷ (b − depth), less c, held between 0 and 1. Kinds: 2 is e, 4 is 1 − 2^(−8e), 5 the same with e squared, 6 is 2^(−8(1 − e)), 7 the same with its square.

Directions turn by the inverse transpose of the matrix and are made one long. Smaller copies are averaged by the client.

## Limits

Relay's are in its `src/scene3.hpp`. The ones to stay under: 16 million pixels of artwork together, 65,535 corners in a model, 1.5 million triangle corners in a picture, 8,192 drawing calls, 64 matrices in a call, and 4 MB for a packet.
