// Vorticity at the lower left corner of each cell, in units of free stream per cell.
out float outCurl;

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  if (c.x == 0 || c.y == 0) { outCurl = 0.0; return; }
  vec2 here = texelFetch(uVel, c, 0).xy;
  outCurl = here.y - texelFetch(uVel, c - ivec2(1, 0), 0).y - here.x + texelFetch(uVel, c - ivec2(0, 1), 0).x;
}
