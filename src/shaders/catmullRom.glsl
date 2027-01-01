// Catmull-Rom lookup at a position in texels, built from five bilinear taps. Plain bilinear lookups
// smear away the small eddies. Clamping to the four nearest texels keeps it from overshooting.
vec4 catmullRom(sampler2D t, vec2 p, vec2 size) {
  vec2 base = floor(p - 0.5) + 0.5;
  vec2 f = p - base;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (base - 1.0) / size;
  vec2 t3 = (base + 2.0) / size;
  vec2 t12 = (base + w2 / w12) / size;
  // The corner taps carry almost no weight; dropping them needs the renormalisation below.
  float total = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  vec4 sum = texture(t, vec2(t12.x, t0.y)) * (w12.x * w0.y) + texture(t, vec2(t0.x, t12.y)) * (w0.x * w12.y)
    + texture(t, t12) * (w12.x * w12.y) + texture(t, vec2(t3.x, t12.y)) * (w3.x * w12.y)
    + texture(t, vec2(t12.x, t3.y)) * (w12.x * w3.y);
  ivec2 i = ivec2(floor(base));
  ivec2 top = ivec2(size) - 1;
  vec4 a = texelFetch(t, clamp(i, ivec2(0), top), 0);
  vec4 b = texelFetch(t, clamp(i + ivec2(1, 0), ivec2(0), top), 0);
  vec4 c = texelFetch(t, clamp(i + ivec2(0, 1), ivec2(0), top), 0);
  vec4 d = texelFetch(t, clamp(i + 1, ivec2(0), top), 0);
  return clamp(sum / total, min(min(a, b), min(c, d)), max(max(a, b), max(c, d)));
}
