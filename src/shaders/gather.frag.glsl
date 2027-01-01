// Collects the flow next to the surface into a small texture for readback.
uniform sampler2D uPressure;
uniform sampler2D uMask;
uniform sampler2D uList;
uniform int uCount;
out vec4 outSample;

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  if (at.y * textureSize(uList, 0).x + at.x >= uCount) { outSample = vec4(0.0); return; }
  ivec2 c = ivec2(texelFetch(uList, at, 0).xy + 0.5);
  ivec2 top = ivec2(uSize) - 1;
  vec2 here = texelFetch(uVel, c, 0).xy;
  float right = texelFetch(uVel, min(c + ivec2(1, 0), top), 0).x;
  float up = texelFetch(uVel, min(c + ivec2(0, 1), top), 0).y;
  outSample = vec4(texelFetch(uPressure, c, 0).r, 0.5 * (here.x + right), 0.5 * (here.y + up),
    texelFetch(uMask, c, 0).r > 0.0 ? 0.0 : 1.0);
}
