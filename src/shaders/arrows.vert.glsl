// Velocity arrows that drift with the flow: instanced, placed entirely on the GPU.
uniform vec4 uView;
uniform vec2 uTunnel;
uniform vec2 uCount;
uniform float uPhase;
uniform sampler2D uMask;
out float vAlpha;

void main() {
  const vec2 shape[9] = vec2[9](
    vec2(-0.5, -0.045), vec2(0.2, -0.045), vec2(0.2, 0.045),
    vec2(-0.5, -0.045), vec2(0.2, 0.045), vec2(-0.5, 0.045),
    vec2(0.16, -0.16), vec2(0.5, 0.0), vec2(0.16, 0.16));
  float n = float(gl_InstanceID);
  vec2 slot = vec2(mod(n, uCount.x), floor(n / uCount.x));
  vec2 pitch = uTunnel / uCount;
  vec2 home = (slot + 0.5) * pitch;
  float t = fract(uPhase + fract(sin(n * 12.9898) * 43758.5453));
  vec2 vel = velocityAt(home / uTunnel * uSize);
  vec2 at = home + vel * (t - 0.5) * 0.22;
  vel = velocityAt(at / uTunnel * uSize);
  float speed = length(vel);
  vec2 dir = speed > 1e-4 ? vel / speed : vec2(1.0, 0.0);
  float size = 0.18 * clamp(speed, 0.15, 1.8);
  vec2 p = shape[gl_VertexID];
  vec2 world = at + (dir * p.x + vec2(-dir.y, dir.x) * p.y * 0.55) * size;
  vAlpha = sin(t * 3.14159) * 0.8 * (texture(uMask, home / uTunnel).r > 0.0 ? 0.0 : 1.0);
  gl_Position = vec4((world - uView.xy) / uView.zw * 2.0 - 1.0, 0.0, 1.0);
}
