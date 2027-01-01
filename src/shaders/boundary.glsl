// No flow through solid faces, no slip along them, uniform inlet, moving belt, no return at the outlet.
vec2 enforce(vec2 vel, ivec2 c, sampler2D mask) {
  float here = texelFetch(mask, c, 0).r;
  if (here + texelFetch(mask, max(c - ivec2(1, 0), 0), 0).r > 0.0) vel.x = 0.0;
  if (here + texelFetch(mask, max(c - ivec2(0, 1), 0), 0).r > 0.0) vel.y = 0.0;
  if (c.x == 0) vel = vec2(1.0, 0.0);
  if (c.y == 0) vel.y = 0.0;
  if (c.x >= int(uSize.x) - 2) vel.x = max(vel.x, 0.0);
  return vel;
}
