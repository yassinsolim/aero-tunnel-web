// Chebyshev-Jacobi sweep for the pressure correction on the coarse grid. G marks blocks with air.
uniform sampler2D uPressure;
uniform sampler2D uOlder;
uniform sampler2D uResidual;
uniform sampler2D uLinks;
uniform float uOmega;
out vec2 outCorrection;

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  ivec2 top = textureSize(uLinks, 0) - 1;
  vec4 w = texelFetch(uLinks, c, 0);
  float total = w.x + w.y + w.z + w.w;
  if (total < 1e-4) { outCorrection = vec2(0.0); return; }
  float sum = 0.0;
  if (c.x > 0) sum += w.x * texelFetch(uPressure, c - ivec2(1, 0), 0).r;
  if (c.x < top.x) sum += w.y * texelFetch(uPressure, c + ivec2(1, 0), 0).r;
  if (c.y > 0) sum += w.z * texelFetch(uPressure, c - ivec2(0, 1), 0).r;
  if (c.y < top.y) sum += w.w * texelFetch(uPressure, c + ivec2(0, 1), 0).r;
  float older = texelFetch(uOlder, c, 0).r;
  outCorrection = vec2(older + uOmega * ((sum - texelFetch(uResidual, c, 0).r) / total - older), 1.0);
}
