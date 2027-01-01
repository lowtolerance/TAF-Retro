// SPDX-License-Identifier: GPL-2.0-or-later
// Runs a recording from tap through the model recovery: recover game.log > game.scene
#include "emit.hpp"
int main(int argc, char **argv) {
  FILE *in = argc > 1 ? fopen(argv[1], "rb") : nullptr; if (!in) { fprintf(stderr, "Usage: recover game.log > game.scene\n"); return 1; }
  Emit emit(stdout); std::vector<char> b; char k; uint32_t n;
  while (fread(&k, 1, 1, in) == 1 && fread(&n, 4, 1, in) == 1) {
    b.resize(n); if (fread(b.data(), 1, n, in) != n) break;
    if (k != 'F') { fputc(k, stdout); fwrite(&n, 4, 1, stdout); fwrite(b.data(), 1, n, stdout); continue; }
    uint32_t h[2]; memcpy(h, b.data(), 8); TapFrame f; memcpy(&f, b.data() + 8, sizeof f); auto *p = reinterpret_cast<TapPoly *>(b.data() + 8 + sizeof f); auto *v = reinterpret_cast<recover::Vert *>(p + f.polys);
    emit.frame(h[1], f, p, v, reinterpret_cast<uint32_t *>(b.data() + n - 512));
  }
  const auto& s = emit.stats(); fprintf(stderr, "%llu pictures, %llu strips: %.1f%% solid, %.1f%% bending, %.1f%% new, %.1f%% cut pieces\n", (unsigned long long)s.frames, (unsigned long long)s.strips, 100. * s.rigid / s.strips, 100. * s.soft / s.strips, 100. * s.fresh / s.strips, 100. * s.covered / s.strips);
}
