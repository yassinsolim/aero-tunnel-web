// R: divergence / courant. G: which neighbours are air, as bits (1 left, 2 right, 4 down, 8 up);
// 0 is solid or sealed, 16 is open to still-pressure air.
uniform sampler2D uMask;
uniform float uCourant;
out vec2 outDiv;

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  ivec2 top = ivec2(uSize) - 1;
  if (texelFetch(uMask, c, 0).r > 0.0) { outDiv = vec2(0.0); return; }
  if (c.x == top.x || c.y == top.y) { outDiv = vec2(0.0, 16.0); return; }
  vec2 here = texelFetch(uVel, c, 0).xy;
  float div = texelFetch(uVel, c + ivec2(1, 0), 0).x - here.x + texelFetch(uVel, c + ivec2(0, 1), 0).y - here.y;
  float open = 0.0;
  if (c.x > 0 && texelFetch(uMask, c - ivec2(1, 0), 0).r == 0.0) open += 1.0;
  if (texelFetch(uMask, c + ivec2(1, 0), 0).r == 0.0) open += 2.0;
  if (c.y > 0 && texelFetch(uMask, c - ivec2(0, 1), 0).r == 0.0) open += 4.0;
  if (texelFetch(uMask, c + ivec2(0, 1), 0).r == 0.0) open += 8.0;
  outDiv = vec2(div / uCourant, open);
}
