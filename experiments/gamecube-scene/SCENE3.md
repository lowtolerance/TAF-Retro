# SCENE3 · experimental

Version 3 of [SCENE1](https://github.com/lowtolerance/RBI), for games with richer shading. Movements, new matrices, sound and recovery work as in SCENE1, and artwork as in [SCENE2](../dreamcast-scene/SCENE2.md). It names no console.

A client advertises `SCENE3`. The setup is `{"setup":{"scene":3,"size":[640,480]}}`, always at that size, with `"sound":2` as before.

`u` is an unsigned number, 7 bits to a byte, low bits first. `s` is a signed one: 0, -1, 1, -2 and so on. `f` is a little-endian float and `word` four bytes, high first. Packets are raw Deflate, with the last 32 KB as the dictionary.

A client that also advertises `SWARM1` takes the two additions marked with it: models that move by themselves, and triangles left out of a call. Packets that use neither are as before, byte for byte. The same goes for four smaller ones: `SORT1` allows one more key in a style, `FOG1` one more kind of fog, and `GAMMA1` and `KEEP1` one more flag each.

## Packet

| Part | Contents |
| --- | --- |
| Flags | u. Bit 1: things to forget follow. Bit 2: a new background follows. Bit 4, `SWARM1`: swarm changes follow. Bit 8, `GAMMA1`: a new gamma follows. Bit 16, `KEEP1`: draw this picture over the last one |
| Forget | Artwork, models, styles and views, each a count and then ascending numbers as differences |
| Background | word, red first. Every picture starts from it, unless it keeps the last. Depth always starts far |
| Gamma | u, from 25 to 400, and 100 at first. The finished picture is shown raised to the power of 100 over this. What is drawn later still blends with the picture as it was |
| Artwork | As in SCENE2. Its wrapping is 0, because styles carry that |
| Models | Below |
| Model edits | Below |
| Swarm changes | Below |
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
| 32 | `SWARM1`. Triangles to leave out: a count of numbers, then how many to draw, how many to skip, and so on |

**Model:** u corner count, u what it has, s power of two for places, then lists. Places, x for all corners, then y, then z, as s differences. Bit 1: directions, three signed bytes, one axis at a time. Bits 2 and 4: first and second color, one channel at a time. Bit 8: a byte a corner for its matrix. Bits 16 to 2048: coordinates, each with s power of two and then two lists of s differences. Last a u triangle count and every corner number as an s difference.

**Model edit:** u model, u what changes. 1 places, as the difference from where the last step would carry them. 2 directions, 4 and 8 colors, as bytes to add. 16 to 2048 coordinates, as s to add.

## Swarms

`SWARM1`. For sparks, smoke, blood, rain: many small triangles that move by themselves. The server says once where a dot starts, how fast it goes and which law it follows. The client does the rest, and the server speaks up only when the real thing strays.

**Model:** u how many dots it can hold, up to 16,384, then u 4096, which marks a swarm. s power of two for places, s power of two for coordinates, six s of coordinates for the three corners, and 12 f for the sides. A side leads from the first corner to another as the eye sees it: x, y and z, each as so much and so much more for each unit of distance. It is drawn with one matrix. Its corner color is the dot's.

**Every packet moves every swarm one step**, drawn or not, before anything in the packet counts. All of it is whole numbers, so both ends stay exactly alike. Places and speeds count in 256ths of the model's unit. For each axis: place += speed, then speed += floor(speed × grow / 65536) + pull, held within ±2^30. Age goes up by one. A dot is gone when its law's colors run out, or beyond 2^27 units.

**Changes**, in this order:

| Part | Contents |
| --- | --- |
| Laws | A count, then each: u number below 4,096, three s grow, three s pull, and a u count up to 64 of colors, each a word and u steps. 0 steps means for good, and only the last may say so. Dots keep the law they were given if its number is used again |
| Corrections | A count, then each: u model, u how many dots, then one list after another: places in the swarm as u gaps, u what (1 move, 2 change speed, 4 new law, 8 end), moves as s in units with all x first, speeds as s, and for each new law u number and u age |
| Births | A count, then each: u model, u law, u exact, u power of two for places and one for speeds, three s for a middle, and u how many dots. Then lists: places in the swarm as u gaps, u ages, offsets from the middle as s with all x first, and speeds as s. With exact 1, places count in 256ths of a unit. **Exact 2 is a burst**, below |

**Burst:** many dots at once, drawn by lot, for explosions and splashes. After u model, u law and u 2 come: word seed, u how many dots, u how many more laws (up to 63) and their numbers, s middle, u reach each way, s speed and u reach of speed, three of each, in units and in 256ths of a unit a step. Nothing else follows.

For every draw, x = x × 1664525 + 1013904223 in 32 bits, starting from the seed, and a lot out of n is floor((x >> 16) × n / 65536). Each dot takes seven lots in turn: its law, then for x, y and z the middle − reach + a lot out of 2 × reach + 1, then its speed in the same way. Its age is 0, and it goes in the lowest free place. Both ends draw the same lots, so they still agree exactly.

To bring in someone who joins late, send the model and then every living dot as an exact birth.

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
| `fog` | null, or kind, flat, a, b, c and a color. Kind 3, `FOG1`, is kind 2 worked out at the corners and spread across the face. It takes the place of channel 1's alpha |
| `box` | Left, top, right, bottom |
| `sort` | `SORT1`, and may be left out. 1 draws neighboring calls that have it face by face, by their farthest corner, farthest first. Equally far ones, to about 1 part in 6,000, keep their order |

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
