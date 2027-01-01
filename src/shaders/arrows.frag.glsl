in float vAlpha;
out vec4 outColor;
void main() { outColor = vec4(vec3(1.0) * vAlpha, vAlpha); }
