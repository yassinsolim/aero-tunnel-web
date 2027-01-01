// Adds the coarse correction to the fine pressure, interpolating between blocks that hold air.
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
uniform sampler2D uCorrection;
out float outPressure;

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float p = texelFetch(uPressure, c, 0).r;
  int open = int(texelFetch(uDivergence, c, 0).g + 0.5);
  if (open == 0 || open == 16) { outPressure = 0.0; return; }
  ivec2 top = textureSize(uCorrection, 0) - 1;
  vec2 at = gl_FragCoord.xy / 8.0 - 0.5;
  ivec2 i = ivec2(floor(at));
  vec2 f = at - vec2(i);
  vec2 sum = vec2(0.0);
  for (int k = 0; k < 4; k++) {
    ivec2 o = ivec2(k & 1, k >> 1);
    vec2 w = mix(1.0 - f, f, vec2(o));
    sum += w.x * w.y * texelFetch(uCorrection, clamp(i + o, ivec2(0), top), 0).rg;
  }
  outPressure = p + sum.x / max(sum.y, 1e-3);
}
