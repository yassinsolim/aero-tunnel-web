// Obstacle rasteriser. R: part id / 255, G: 1 inside a porous wheel and 0.5 inside a fan, BA: speed
// of the wheel's surface or of the fan's jet.
uniform int uMode; // 0 polygon, 1 wheel, 2 painted field, 3 fan
uniform sampler2D uEdges;
uniform int uCount;
uniform float uId;
uniform float uSkin;
uniform vec3 uWheel;
uniform vec2 uFan;
uniform sampler2D uSculpt;
uniform vec2 uSize;
out vec4 outColor;

void main() {
  vec2 p = gl_FragCoord.xy;
  if (uMode == 2) {
    if (texture(uSculpt, p / uSize).r <= 0.5) discard;
    outColor = vec4(uId / 255.0, 0.0, 0.5, 0.5);
    return;
  }
  if (uMode == 1 || uMode == 3) {
    vec2 d = (p - uWheel.xy) / uWheel.z;
    if (dot(d, d) >= 1.0) discard;
    // Rolling on the belt: the contact patch moves downstream with it.
    outColor = uMode == 3 ? vec4(0.0, 0.5, uFan * 0.5 + 0.5) : vec4(0.0, 1.0, vec2(-d.y, d.x) * 0.5 + 0.5);
    return;
  }
  bool inside = false;
  float nearest = 1e9;
  vec2 b = texelFetch(uEdges, ivec2(uCount - 1, 0), 0).xy;
  for (int i = 0; i < uCount; i++) {
    vec2 a = texelFetch(uEdges, ivec2(i, 0), 0).xy;
    if ((a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    vec2 e = a - b;
    vec2 r = p - b;
    vec2 off = r - e * clamp(dot(r, e) / max(dot(e, e), 1e-12), 0.0, 1.0);
    nearest = min(nearest, dot(off, off));
    b = a;
  }
  if (!inside && nearest > uSkin * uSkin) discard;
  outColor = vec4(uId / 255.0, 0.0, 0.5, 0.5);
}
