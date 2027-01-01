// The five views of the tunnel.
uniform sampler2D uPressure;
uniform sampler2D uCurl;
uniform sampler2D uSmoke;
uniform sampler2D uSculpt;
uniform int uMode;
uniform vec4 uView;     // world origin and size in metres
uniform vec2 uCanvas;   // pixels
uniform vec2 uTunnel;   // metres
uniform float uBelt;    // belt travel in metres
uniform float uCurlScale; // cells per metre: makes vorticity independent of the grid
uniform bool uShowSculpt;
out vec4 outColor;

float fetchLinear(sampler2D t, vec2 p) {
  // Manual filter: 32-bit float textures are not filterable everywhere.
  ivec2 top = ivec2(uSize) - 1;
  vec2 b = p - 0.5;
  ivec2 i = ivec2(floor(b));
  vec2 f = b - vec2(i);
  float a = texelFetch(t, clamp(i, ivec2(0), top), 0).r;
  float c = texelFetch(t, clamp(i + ivec2(1, 0), ivec2(0), top), 0).r;
  float d = texelFetch(t, clamp(i + ivec2(0, 1), ivec2(0), top), 0).r;
  float e = texelFetch(t, clamp(i + 1, ivec2(0), top), 0).r;
  return mix(mix(a, c, f.x), mix(d, e, f.x), f.y);
}

vec3 viridis(float t) {
  const vec3 c[9] = vec3[9](
    vec3(0.267, 0.005, 0.329), vec3(0.279, 0.175, 0.483), vec3(0.230, 0.322, 0.546),
    vec3(0.173, 0.449, 0.558), vec3(0.128, 0.567, 0.551), vec3(0.158, 0.684, 0.502),
    vec3(0.369, 0.789, 0.383), vec3(0.678, 0.864, 0.190), vec3(0.993, 0.906, 0.144));
  float x = clamp(t, 0.0, 1.0) * 8.0;
  int i = min(int(x), 7);
  return mix(c[i], c[i + 1], x - float(i));
}

vec3 pressureColor(float cp) {
  vec3 neutral = vec3(0.075, 0.085, 0.095);
  if (cp > 0.0) {
    float t = clamp(cp, 0.0, 1.0);
    return t < 0.5 ? mix(neutral, vec3(0.78, 0.13, 0.06), t * 2.0) : mix(vec3(0.78, 0.13, 0.06), vec3(1.0, 0.72, 0.2), t * 2.0 - 1.0);
  }
  float t = clamp(-cp / 1.8, 0.0, 1.0);
  return t < 0.45 ? mix(neutral, vec3(0.02, 0.3, 0.62), t / 0.45) : mix(vec3(0.02, 0.3, 0.62), vec3(0.35, 0.95, 1.0), (t - 0.45) / 0.55);
}

float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }

vec3 chamber(vec2 world) {
  float glow = exp(-pow((world.y - 1.5) / 1.5, 2.0));
  vec3 c = mix(vec3(0.018, 0.021, 0.025), vec3(0.046, 0.052, 0.06), glow);
  // Panel joints of the working section.
  vec2 joint = abs(fract(world / 1.2 + 0.5) - 0.5) * 1.2;
  float px = uView.z / uCanvas.x;
  c += 0.012 * (1.0 - smoothstep(0.0, 1.5 * px, min(joint.x, joint.y)));
  return c;
}

vec3 belt(vec2 world) {
  float depth = clamp(-world.y / 0.22, 0.0, 1.0);
  vec3 c = mix(vec3(0.115, 0.12, 0.128), vec3(0.028, 0.03, 0.034), depth);
  float tread = smoothstep(0.42, 0.44, abs(fract((world.x - uBelt) / 0.3) - 0.5));
  c *= 1.0 - 0.45 * tread * (1.0 - depth);
  float px = uView.w / uCanvas.y;
  return mix(vec3(0.55, 0.58, 0.6), c, smoothstep(0.0, 2.0 * px, -world.y));
}

void main() {
  vec2 screen = gl_FragCoord.xy / uCanvas;
  vec2 world = uView.xy + screen * uView.zw;
  vec3 color;
  if (world.y < 0.0) {
    color = belt(world);
  } else {
    vec2 uv = world / uTunnel;
    vec2 cell = uv * uSize;
    vec3 smoke = texture(uSmoke, uv).rgb;
    float haze = dot(smoke, vec3(0.3333));
    vec2 vel = velocityAt(cell);

    if (uMode == 0) {
      vec2 t = 1.0 / vec2(textureSize(uSmoke, 0));
      float gx = dot(texture(uSmoke, uv + vec2(t.x, 0.0)).rgb - texture(uSmoke, uv - vec2(t.x, 0.0)).rgb, vec3(0.333));
      float gy = dot(texture(uSmoke, uv + vec2(0.0, t.y)).rgb - texture(uSmoke, uv - vec2(0.0, t.y)).rgb, vec3(0.333));
      // Lit from above left: gives the ribbons a little body.
      float light = clamp(1.0 + 0.9 * (gx * 0.5 - gy), 0.55, 1.6);
      vec3 glow = textureLod(uSmoke, uv, 0.0).rgb;
      for (int i = 0; i < 6; i++) {
        float a = float(i) * 1.0472;
        glow += texture(uSmoke, uv + vec2(cos(a), sin(a)) * t * 4.0).rgb;
      }
      color = chamber(world) * (1.0 - 0.6 * min(haze, 1.0));
      color += (1.0 - exp(-1.5 * smoke * light)) + 0.045 * glow;
    } else if (uMode == 1) {
      color = viridis(length(vel) / 1.7) * (0.8 + 0.35 * haze);
    } else if (uMode == 2) {
      float cp = 2.0 * fetchLinear(uPressure, cell);
      color = pressureColor(cp);
      float level = cp / 0.15;
      float line = abs(fract(level - 0.5) - 0.5) / max(fwidth(level), 1e-4);
      color = mix(color, color * 1.55 + 0.03, 0.5 * (1.0 - smoothstep(0.6, 1.4, line)));
      color += 0.05 * haze;
    } else if (uMode == 3) {
      float w = fetchLinear(uCurl, cell + 0.5) * uCurlScale / 9.0;
      float s = 1.0 - exp(-abs(w) * 1.5);
      vec3 tint = w > 0.0 ? vec3(0.1, 0.9, 1.0) : vec3(1.0, 0.12, 0.62);
      color = vec3(0.022, 0.024, 0.032) + tint * s + vec3(0.9) * pow(s, 6.0) * 0.5 + 0.025 * haze;
    } else {
      // Knife edge at 45 degrees on density from the linearised gas law (rho' ~ Cp), with the
      // refraction of thin shear layers added from vorticity.
      vec2 e = vec2(1.25, 0.0);
      float dx = fetchLinear(uPressure, cell + e.xy) - fetchLinear(uPressure, cell - e.xy);
      float dy = fetchLinear(uPressure, cell + e.yx) - fetchLinear(uPressure, cell - e.yx);
      float curl = fetchLinear(uCurl, cell + 0.5) * uCurlScale;
      float knife = (dx - dy) * uCurlScale * 0.16 + curl * 0.022;
      float g = 0.5 + 0.48 * tanh(knife * 1.4);
      g += (hash(gl_FragCoord.xy) - 0.5) * 0.02;
      vec2 q = screen - 0.5;
      color = vec3(g, g * 1.005, g * 0.99) * (1.0 - 0.55 * dot(q, q));
    }

    if (uShowSculpt) {
      float s = texture(uSculpt, uv).r;
      float w = max(fwidth(s), 0.02);
      float body = smoothstep(0.5 - w, 0.5 + w, s);
      vec2 t = 1.0 / vec2(textureSize(uSculpt, 0));
      vec2 g = vec2(texture(uSculpt, uv + vec2(t.x, 0.0)).r - texture(uSculpt, uv - vec2(t.x, 0.0)).r,
                    texture(uSculpt, uv + vec2(0.0, t.y)).r - texture(uSculpt, uv - vec2(0.0, t.y)).r);
      vec2 weave = floor(world / 0.03);
      vec3 shell = vec3(0.085, 0.09, 0.098) + 0.014 * mod(weave.x + weave.y, 2.0);
      shell += vec3(0.5, 0.54, 0.58) * clamp(dot(g, vec2(0.35, -0.9)), 0.0, 1.0);
      color = mix(color, shell, body);
    }
  }
  outColor = vec4(color, 1.0);
}
