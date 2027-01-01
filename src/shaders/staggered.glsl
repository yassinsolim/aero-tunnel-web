// Staggered velocity: .x sits on the left face of a cell, .y on its bottom face.
// Positions are in cells. Speeds are fractions of the free stream.
uniform sampler2D uVel;
uniform vec2 uSize;

float sampleU(sampler2D t, vec2 p) { return texture(t, (p + vec2(0.5, 0.0)) / uSize).x; }
float sampleV(sampler2D t, vec2 p) { return texture(t, (p + vec2(0.0, 0.5)) / uSize).y; }
vec2 velocityAt(vec2 p) { return vec2(sampleU(uVel, p), sampleV(uVel, p)); }
