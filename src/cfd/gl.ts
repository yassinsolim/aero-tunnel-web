export type GL = WebGL2RenderingContext;

export class Program {
  readonly handle: WebGLProgram;
  private readonly locations = new Map<string, WebGLUniformLocation | null>();

  /** `captured` names the vertex outputs that transform feedback writes, interleaved. */
  constructor(private readonly gl: GL, vertex: string, fragment: string, captured: string[] = []) {
    const program = gl.createProgram();
    const stages = [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const;
    const compiled = stages.map(([type, source]) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('The WebGL context is lost');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      return shader;
    });
    if (captured.length) gl.transformFeedbackVaryings(program, captured, gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const log = compiled.map((s) => gl.getShaderInfoLog(s)).join('\n') + gl.getProgramInfoLog(program);
      throw new Error(`Shader failed: ${log}`);
    }
    compiled.forEach((s) => gl.deleteShader(s));
    this.handle = program;
  }

  use(): this {
    this.gl.useProgram(this.handle);
    return this;
  }

  private at(name: string): WebGLUniformLocation | null {
    let location = this.locations.get(name);
    if (location === undefined) {
      location = this.gl.getUniformLocation(this.handle, name);
      this.locations.set(name, location);
    }
    return location;
  }

  int(name: string, value: number): this {
    this.gl.uniform1i(this.at(name), value);
    return this;
  }

  float(name: string, value: number): this {
    this.gl.uniform1f(this.at(name), value);
    return this;
  }

  vec2(name: string, x: number, y: number): this {
    this.gl.uniform2f(this.at(name), x, y);
    return this;
  }

  vec3(name: string, x: number, y: number, z: number): this {
    this.gl.uniform3f(this.at(name), x, y, z);
    return this;
  }

  vec4(name: string, x: number, y: number, z: number, w: number): this {
    this.gl.uniform4f(this.at(name), x, y, z, w);
    return this;
  }

  vec3Array(name: string, values: Float32Array): this {
    this.gl.uniform3fv(this.at(name), values);
    return this;
  }

  texture(name: string, unit: number, texture: WebGLTexture): this {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
    return this.int(name, unit);
  }
}

export interface Format {
  internal: number;
  format: number;
  type: number;
}

export function createTexture(
  gl: GL,
  width: number,
  height: number,
  f: Format,
  filter: number,
  data: ArrayBufferView | null = null,
): WebGLTexture {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, f.internal, width, height, 0, f.format, f.type, data);
  return texture;
}

export function updateTexture(gl: GL, t: WebGLTexture, w: number, h: number, f: Format, data: ArrayBufferView): void {
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, f.format, f.type, data);
}

export class Target {
  readonly texture: WebGLTexture;
  readonly framebuffer: WebGLFramebuffer;

  constructor(private readonly gl: GL, readonly width: number, readonly height: number, f: Format, filter: number) {
    this.texture = createTexture(gl, width, height, f, filter);
    this.framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, 0);
  }

  bind(): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.framebuffer);
    this.gl.viewport(0, 0, this.width, this.height);
  }

  clear(r = 0, g = 0, b = 0, a = 0): void {
    this.bind();
    this.gl.clearColor(r, g, b, a);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }

  dispose(): void {
    this.gl.deleteTexture(this.texture);
    this.gl.deleteFramebuffer(this.framebuffer);
  }
}

/** Read from `front`, draw into `back`, then swap. */
export class PingPong {
  front: Target;
  back: Target;

  constructor(gl: GL, width: number, height: number, f: Format, filter: number) {
    this.front = new Target(gl, width, height, f, filter);
    this.back = new Target(gl, width, height, f, filter);
  }

  swap(): void {
    [this.front, this.back] = [this.back, this.front];
  }

  dispose(): void {
    this.front.dispose();
    this.back.dispose();
  }
}

export interface FlowFormats {
  velocity: Format;
  pressure: Format;
  divergence: Format;
  curl: Format;
  smoke: Format;
  gather: Format;
  label: string;
}

function renderable(gl: GL, f: Format): boolean {
  const t = new Target(gl, 4, 4, f, gl.NEAREST);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  t.dispose();
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return ok;
}

/** Best float formats this GPU can render to, or null when it has none and the CPU must solve. */
export function pickFormats(gl: GL, preferHalf = false): FlowFormats | null {
  const full = gl.getExtension('EXT_color_buffer_float');
  if (!full && !gl.getExtension('EXT_color_buffer_half_float')) return null;
  const linear32 = gl.getExtension('OES_texture_float_linear');
  const half = {
    r: { internal: gl.R16F, format: gl.RED, type: gl.HALF_FLOAT },
    rg: { internal: gl.RG16F, format: gl.RG, type: gl.HALF_FLOAT },
    rgba: { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT },
  };
  const wide = {
    r: { internal: gl.R32F, format: gl.RED, type: gl.FLOAT },
    rg: { internal: gl.RG32F, format: gl.RG, type: gl.FLOAT },
    rgba: { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT },
  };
  const halfWorks = renderable(gl, half.r) && renderable(gl, half.rg) && renderable(gl, half.rgba);
  if (!halfWorks) return null;
  const use32 = !preferHalf && full && renderable(gl, wide.r) && renderable(gl, wide.rg) && renderable(gl, wide.rgba);
  // Velocity is sampled between texels, so it needs filterable floats.
  const velocity = use32 && linear32 ? wide.rg : half.rg;
  const solve = use32 ? wide : half;
  return {
    velocity,
    pressure: solve.r,
    divergence: solve.rg,
    curl: half.r,
    smoke: half.rgba,
    gather: solve.rgba,
    label: velocity === wide.rg ? '32F' : use32 ? '16F/32F' : '16F',
  };
}
