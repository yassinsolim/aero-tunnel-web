// Sums what is left of the pressure equation over each 8 x 8 block.
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
out vec2 outResidual;

void main() {
  ivec2 origin = ivec2(gl_FragCoord.xy) * 8;
  float total = 0.0;
  for (int j = 0; j < 8; j++) {
    for (int i = 0; i < 8; i++) {
      ivec2 c = origin + ivec2(i, j);
      vec2 d = texelFetch(uDivergence, c, 0).rg;
      int open = int(d.g + 0.5);
      if (open == 0 || open == 16) continue;
      float p = texelFetch(uPressure, c, 0).r;
      float flux = 0.0;
      if ((open & 1) != 0) flux += texelFetch(uPressure, c - ivec2(1, 0), 0).r - p;
      if ((open & 2) != 0) flux += texelFetch(uPressure, c + ivec2(1, 0), 0).r - p;
      if ((open & 4) != 0) flux += texelFetch(uPressure, c - ivec2(0, 1), 0).r - p;
      if ((open & 8) != 0) flux += texelFetch(uPressure, c + ivec2(0, 1), 0).r - p;
      total += d.r - flux;
    }
  }
  outResidual = vec2(total, 0.0);
}
