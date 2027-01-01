// Semi-Lagrangian advection with a midpoint backtrace and a cubic lookup.
uniform float uCourant;
out vec2 outVel;

vec2 origin(vec2 p) {
  vec2 mid = p - 0.5 * uCourant * velocityAt(p);
  return p - uCourant * velocityAt(mid);
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 a = origin(cell + vec2(0.0, 0.5));
  vec2 b = origin(cell + vec2(0.5, 0.0));
  outVel = vec2(a.x < 0.0 ? 1.0 : catmullRom(uVel, a + vec2(0.5, 0.0), uSize).x, b.x < 0.0 ? 0.0 : catmullRom(uVel, b + vec2(0.0, 0.5), uSize).y);
}
