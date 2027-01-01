// Moves one tracer per vertex with the flow; transform feedback stores the result. The reference
// version in cfd/tracers.ts must follow every change made here.
layout(location = 0) in vec4 aTracer; // position in metres, age and life in seconds
uniform sampler2D uMask;
uniform vec2 uTunnel;
uniform float uTravel; // metres the free stream moves per step
uniform float uTick;   // seconds per step
uniform float uNearShare;
uniform float uNearHeight;
uniform vec2 uLife;    // shortest life and spread
uniform int uSeed;
out vec4 vTracer;

uint state;
float random() {
  state = state * 747796405u + 2891336453u;
  uint w = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return float(((w >> 22u) ^ w) >> 8u) / 16777216.0;
}

vec2 flow(vec2 at) { return velocityAt(at / uTunnel * uSize); }
bool solid(vec2 at) { return texture(uMask, at / uTunnel).r > 0.0; }

void main() {
  vec2 at = aTracer.xy;
  vec2 mid = at + 0.5 * uTravel * flow(at);
  at += uTravel * flow(mid);
  float age = aTracer.z + uTick;
  float life = aTracer.w;
  if (age > life || any(lessThan(at, vec2(0.0))) || any(greaterThanEqual(at, uTunnel)) || solid(at)) {
    // Two rounds, so that neighbouring ids and steps do not draw related numbers.
    state = uint(gl_VertexID) * 1664525u + 1013904223u;
    random();
    state ^= uint(uSeed) * 2654435769u;
    random();
    for (int i = 0; i < 4; i++) {
      float height = random() < uNearShare ? uNearHeight : uTunnel.y;
      at = vec2(random() * uTunnel.x, random() * height);
      if (!solid(at)) break;
    }
    age = 0.0;
    life = uLife.x + uLife.y * random();
  }
  vTracer = vec4(at, age, life);
}
