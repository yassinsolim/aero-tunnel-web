// Blue to red with speed, white hot in the middle. Output is premultiplied.
in vec2 vAcross;
in float vFade;
in float vSpeed;
out vec4 outColor;

vec3 ramp(float speed) {
  const vec3 c[5] = vec3[5](
    vec3(0.24, 0.35, 1.0), vec3(0.0, 0.8, 1.0), vec3(0.25, 1.0, 0.45), vec3(1.0, 0.85, 0.1), vec3(1.0, 0.22, 0.08));
  float x = clamp(speed / 1.8, 0.0, 1.0) * 4.0;
  int i = min(int(x), 3);
  return mix(c[i], c[i + 1], x - float(i));
}

void main() {
  float d = vAcross.x * vAcross.x;
  float body = exp(-4.0 * d) - 0.018;
  float core = exp(-22.0 * d);
  float tail = pow(1.0 - vAcross.y, 1.3);
  float a = vFade * tail;
  outColor = vec4((ramp(vSpeed) * body + 0.55 * core) * a, 0.7 * body * a);
}
