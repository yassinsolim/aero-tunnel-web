// Takes the pressure gradient out of the velocity, which leaves it divergence free.
uniform sampler2D uPressure;
uniform sampler2D uMask;
uniform float uCourant;
out vec2 outVel;

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float p = texelFetch(uPressure, c, 0).r;
  vec2 g = vec2(
    c.x > 0 ? p - texelFetch(uPressure, c - ivec2(1, 0), 0).r : 0.0,
    c.y > 0 ? p - texelFetch(uPressure, c - ivec2(0, 1), 0).r : 0.0);
  outVel = enforce(texelFetch(uVel, c, 0).xy - uCourant * g, c, uMask);
}
