// Vorticity confinement, porous wheels and fans, viscosity, then boundary conditions.
uniform sampler2D uCurl;
uniform sampler2D uMask;
uniform float uCourant;
uniform float uAlpha;
uniform float uConfinement;
uniform float uWheelKeep; // 1 switches wheels and fans off
uniform float uFanKeep;
out vec2 outVel;

float curlAt(ivec2 c) { return texelFetch(uCurl, c, 0).r; }
float solidAt(ivec2 c) { return texelFetch(uMask, c, 0).r; }

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  ivec2 top = ivec2(uSize) - 1;
  const ivec2 X = ivec2(1, 0);
  const ivec2 Y = ivec2(0, 1);
  vec2 here = texelFetch(uVel, c, 0).xy;
  vec2 l = texelFetch(uVel, max(c - X, 0), 0).xy;
  vec2 r = texelFetch(uVel, min(c + X, top), 0).xy;
  vec2 d = texelFetch(uVel, max(c - Y, 0), 0).xy;
  vec2 t = texelFetch(uVel, min(c + Y, top), 0).xy;
  // The belt moves with the free stream, so the ghost row below it reflects about 1.
  if (c.y == 0) d.x = 2.0 - here.x;
  vec2 vel = here + uAlpha * (l + r + d + t - 4.0 * here);

  bool interior = all(greaterThan(c, ivec2(1))) && all(lessThan(c, top - 1));
  if (uConfinement > 0.0 && interior &&
      solidAt(c) + solidAt(c - X) + solidAt(c + X) + solidAt(c - Y) + solidAt(c + Y) == 0.0) {
    float c0 = curlAt(c);
    float cu = curlAt(c + Y);
    float cr = curlAt(c + X);
    float a0 = abs(c0);
    vec2 nu = vec2(
      (abs(cr) + abs(curlAt(c + X + Y)) - abs(curlAt(c - X)) - abs(curlAt(c - X + Y))) * 0.25, abs(cu) - a0);
    vec2 nv = vec2(
      abs(cr) - a0, (abs(cu) + abs(curlAt(c + X + Y)) - abs(curlAt(c - Y)) - abs(curlAt(c - Y + X))) * 0.25);
    float k = uCourant * uConfinement * 0.5;
    // Only real vortices: feeding faint curl as well would grow ripples in undisturbed air.
    vec2 w = c0 + vec2(cu, cr);
    w *= smoothstep(0.06, 0.24, abs(w));
    vel.x += k * nu.y / (length(nu) + 1e-5) * w.x;
    vel.y -= k * nv.x / (length(nv) + 1e-5) * w.y;
  }

  if (uWheelKeep < 1.0) {
    vec4 m = texelFetch(uMask, c, 0);
    if (m.g > 0.25) {
      vec2 surface = m.ba * 2.0 - 1.0;
      vel = surface + (vel - surface) * (m.g > 0.75 ? uWheelKeep : uFanKeep);
    }
  }
  outVel = enforce(vel, c, uMask);
}
