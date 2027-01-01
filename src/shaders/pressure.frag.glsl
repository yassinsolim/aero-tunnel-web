// One Jacobi sweep for p / (rho U^2), with Chebyshev acceleration from the sweep before last.
uniform sampler2D uPressure;
uniform sampler2D uOlder;
uniform sampler2D uDivergence;
uniform float uOmega;
out float outPressure;

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 d = texelFetch(uDivergence, c, 0).rg;
  int open = int(d.g + 0.5);
  if (open == 0 || open == 16) { outPressure = 0.0; return; }
  float sum = 0.0;
  float n = 0.0;
  if ((open & 1) != 0) { sum += texelFetch(uPressure, c - ivec2(1, 0), 0).r; n += 1.0; }
  if ((open & 2) != 0) { sum += texelFetch(uPressure, c + ivec2(1, 0), 0).r; n += 1.0; }
  if ((open & 4) != 0) { sum += texelFetch(uPressure, c - ivec2(0, 1), 0).r; n += 1.0; }
  if ((open & 8) != 0) { sum += texelFetch(uPressure, c + ivec2(0, 1), 0).r; n += 1.0; }
  float older = texelFetch(uOlder, c, 0).r;
  outPressure = older + uOmega * ((sum - d.r) / n - older);
}
