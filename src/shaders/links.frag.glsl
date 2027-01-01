// Coarse grid couplings (left, right, down, up) for blocks of 8 x 8 cells: how much of each block
// face is open, over the distance between block centres. Blocks at the open edges are tied to
// still air instead.
uniform sampler2D uMask;
uniform vec2 uSize;
out vec4 outLinks;

const int N = 8;

float air(ivec2 c) { return texelFetch(uMask, c, 0).r > 0.0 ? 0.0 : 1.0; }

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy) * N;
  ivec2 top = ivec2(uSize) - 1;
  outLinks = vec4(0.0);
  for (int k = 0; k < N; k++) {
    ivec2 row = c + ivec2(0, k);
    ivec2 col = c + ivec2(k, 0);
    if (c.x > 0) outLinks.x += air(row) * air(row - ivec2(1, 0));
    if (c.y > 0) outLinks.z += air(col) * air(col - ivec2(0, 1));
    ivec2 r = row + ivec2(N - 1, 0);
    ivec2 u = col + ivec2(0, N - 1);
    outLinks.y += r.x < top.x ? air(r) * air(r + ivec2(1, 0)) : air(r) * air(r - ivec2(1, 0)) * 8.0 / 3.5;
    outLinks.w += u.y < top.y ? air(u) * air(u + ivec2(0, 1)) : air(u) * air(u - ivec2(0, 1)) * 8.0 / 3.5;
  }
  outLinks /= 8.0;
}
