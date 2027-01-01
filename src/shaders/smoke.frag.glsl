// Advects the coloured smoke with the same filter, so the ribbons stay thin, and feeds the rake.
uniform sampler2D uSmoke;
uniform sampler2D uMask;
uniform vec2 uSmokeSize;
uniform float uCourant;
uniform float uDecay;
uniform float uCellSize; // metres per velocity cell
uniform vec4 uRake;      // first row, spacing, radius, length in metres
uniform float uRakeRows;
uniform vec3 uRakeColors[4];
uniform vec4 uStroke;    // wand path in metres
uniform vec4 uWand;      // colour, radius in metres (0 is off)
out vec4 outSmoke;

void main() {
  vec2 uv = gl_FragCoord.xy / uSmokeSize;
  vec2 cell = uv * uSize;
  vec2 metres = cell * uCellSize;
  if (texture(uMask, uv).r > 0.0) { outSmoke = vec4(0.0); return; }

  vec2 mid = cell - 0.5 * uCourant * velocityAt(cell);
  vec2 from = cell - uCourant * velocityAt(mid);
  // Air drawn in through the open edges is clean.
  vec3 smoke = from.x < 0.0 || from.y > uSize.y - 1.0 ? vec3(0.0) : catmullRom(uSmoke, from * uSmokeSize / uSize, uSmokeSize).rgb * uDecay;

  if (metres.x < uRake.w) {
    float row = floor((metres.y - uRake.x) / uRake.y + 0.5);
    float off = abs(metres.y - uRake.x - row * uRake.y);
    smoke = vec3(0.0);
    if (row >= 0.0 && row < uRakeRows)
      smoke = uRakeColors[int(row) % 4] * smoothstep(uRake.z * 1.3, uRake.z * 0.5, off);
  }
  if (uWand.w > 0.0) {
    vec2 a = metres - uStroke.xy;
    vec2 b = uStroke.zw - uStroke.xy;
    vec2 off = a - b * clamp(dot(a, b) / max(dot(b, b), 1e-9), 0.0, 1.0);
    smoke = max(smoke, uWand.rgb * 1.6 * exp(-dot(off, off) / (uWand.w * uWand.w)));
  }
  outSmoke = vec4(smoke, 1.0);
}
