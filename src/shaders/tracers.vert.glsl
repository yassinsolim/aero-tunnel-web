// One short streak per tracer: a ribbon that follows the streamline upstream from its head.
layout(location = 0) in vec4 aTracer;
uniform sampler2D uMask;
uniform vec4 uView;
uniform vec2 uTunnel;
uniform float uWidth;  // half width of the glow in metres
uniform float uLength; // metres at free-stream speed
uniform int uSegments;
out vec2 vAcross; // across the streak -1..1, and along it from head to tail 0..1
out float vFade;
out float vSpeed;

vec2 flow(vec2 at) { return velocityAt(at / uTunnel * uSize); }

void main() {
  int ring = gl_VertexID / 2;
  float side = float(gl_VertexID % 2) * 2.0 - 1.0;
  vec2 at = aTracer.xy;
  vec2 vel = flow(at);
  float speed = length(vel);
  vec2 dir = speed > 1e-4 ? vel / speed : vec2(1.0, 0.0);
  // Round caps: even air at rest shows as a dot.
  vec2 cap = dir * uWidth;
  for (int i = 0; i < ring; i++) {
    at -= vel * uLength / float(uSegments);
    vel = flow(at);
    float s = length(vel);
    if (s > 1e-4) dir = vel / s;
  }
  at += ring == 0 ? cap : ring == uSegments ? -dir * uWidth : vec2(0.0);
  at += vec2(-dir.y, dir.x) * side * uWidth;
  vAcross = vec2(side, float(ring) / float(uSegments));
  vSpeed = speed;
  vFade = smoothstep(0.0, 0.2, aTracer.z) * smoothstep(0.0, 0.3, aTracer.w - aTracer.z);
  if (texture(uMask, aTracer.xy / uTunnel).r > 0.0) vFade = 0.0;
  gl_Position = vec4((at - uView.xy) / uView.zw * 2.0 - 1.0, 0.0, 1.0);
}
