import { SKIN, type Mask } from '../geometry/raster';
import type { Model } from '../geometry/profiles';
import type { SculptField } from '../geometry/sculpt';
import { bounds } from '../geometry/vec';
import { shaders } from '../shaders';
import { SURFACE_LIMIT, SURFACE_ROWS, SURFACE_WIDTH, type FlowBackend, type WandStroke } from './backend';
import type { FlowParams, Grid } from './domain';
import { createTexture, PingPong, Program, Target, updateTexture, type FlowFormats, type Format, type GL } from './gl';
import { RAKE, RAKE_COLORS, SMOKE_DECAY } from './rake';
import { FAN_SINK, WHEEL_SINK, type SurfaceList } from './surface';

const MAX_EDGES = 512;
/** Smoke is finer than the flow that carries it. */
const SMOKE_SCALE = 2;
/**
 * Chebyshev sweeps leave an error that swings in sign within +-1 / cosh(MARGIN). What one step leaves
 * behind is fed to the next through the velocity, and that loop is only stable while the swing stays
 * above -1/3, so the design spectral radius follows from the sweep count. Sweep counts must be even:
 * then the checkerboard mode is never over-corrected.
 */
const MARGIN = 2.3;
/**
 * Pressure waves longer than the fine sweeps can reach are solved on blocks of 8 x 8 cells first.
 * Without this the tunnel sloshes for many seconds after every change.
 */
const COARSE = { factor: 8, iterations: 48 };

interface Readback {
  sync: WebGLSync;
  rows: number;
  /** The obstacle changed after the request. */
  stale: boolean;
}

export class GpuSolver implements FlowBackend {
  readonly label: string;
  private readonly programs;
  private readonly vel: PingPong;
  private pressures: [Target, Target, Target];
  private corrections: [Target, Target, Target];
  private readonly residual: Target;
  private readonly links: Target;
  private readonly div: Target;
  private readonly curlTarget: Target;
  private readonly smokes: PingPong;
  private readonly maskTarget: Target;
  private readonly gather: Target;
  private readonly edges: WebGLTexture;
  private readonly listTexture: WebGLTexture;
  private readonly sculptTexture: WebGLTexture;
  private readonly rg32: Format;
  private readonly rgba32: Format;
  private readonly r8: Format;
  private readonly pixelBuffer: WebGLBuffer;
  private readonly rakeColors = Float32Array.from(RAKE_COLORS.flat());
  private readonly edgeData = new Float32Array(MAX_EDGES * 2);
  private listCount = 0;
  private pending: Readback | null = null;

  constructor(private readonly gl: GL, readonly grid: Grid, formats: FlowFormats, sculpt: SculptField) {
    const { width: w, height: h } = grid;
    const program = (fragment: string) => new Program(gl, shaders.fullscreen, fragment);
    this.programs = {
      mask: program(shaders.mask),
      advect: program(shaders.advect),
      curl: program(shaders.curl),
      forces: program(shaders.forces),
      divergence: program(shaders.divergence),
      pressure: program(shaders.pressure),
      links: program(shaders.links),
      restrict: program(shaders.restrict),
      coarse: program(shaders.coarse),
      prolong: program(shaders.prolong),
      gradient: program(shaders.gradient),
      smoke: program(shaders.smoke),
      gather: program(shaders.gather),
    };
    this.label = `GPU ${formats.label}`;
    this.vel = new PingPong(gl, w, h, formats.velocity, gl.LINEAR);
    const pressure = () => new Target(gl, w, h, formats.pressure, gl.NEAREST);
    this.pressures = [pressure(), pressure(), pressure()];
    const coarse = (f: Format) => new Target(gl, w / COARSE.factor, h / COARSE.factor, f, gl.NEAREST);
    this.corrections = [coarse(formats.divergence), coarse(formats.divergence), coarse(formats.divergence)];
    this.residual = coarse(formats.divergence);
    this.links = coarse(formats.smoke);
    this.div = new Target(gl, w, h, formats.divergence, gl.NEAREST);
    this.curlTarget = new Target(gl, w, h, formats.curl, gl.NEAREST);
    this.smokes = new PingPong(gl, w * SMOKE_SCALE, h * SMOKE_SCALE, formats.smoke, gl.LINEAR);
    const rgba8 = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    this.maskTarget = new Target(gl, w, h, rgba8, gl.NEAREST);
    this.gather = new Target(gl, SURFACE_WIDTH, SURFACE_ROWS, formats.gather, gl.NEAREST);
    this.rg32 = { internal: gl.RG32F, format: gl.RG, type: gl.FLOAT };
    this.rgba32 = { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT };
    this.r8 = { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE };
    this.edges = createTexture(gl, MAX_EDGES, 1, this.rg32, gl.NEAREST);
    this.listTexture = createTexture(gl, SURFACE_WIDTH, SURFACE_ROWS, this.rgba32, gl.NEAREST);
    this.sculptTexture = createTexture(gl, sculpt.width, sculpt.height, this.r8, gl.LINEAR, sculpt.data);
    this.pixelBuffer = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pixelBuffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, SURFACE_LIMIT * 16, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.maskTarget.clear(0, 0, 0.5, 0.5);
    this.updateLinks();
    this.reset();
  }

  get velocity(): WebGLTexture {
    return this.vel.front.texture;
  }
  get pressure(): WebGLTexture {
    return this.pressures[0].texture;
  }
  get curl(): WebGLTexture {
    return this.curlTarget.texture;
  }
  get smoke(): WebGLTexture {
    return this.smokes.front.texture;
  }
  get mask(): WebGLTexture {
    return this.maskTarget.texture;
  }

  reset(): void {
    for (const t of [this.vel.front, this.vel.back]) t.clear(1, 0);
    for (const t of [...this.pressures, this.div, this.curlTarget, this.smokes.front, this.smokes.back]) t.clear();
  }

  setObstacle(model: Model, _mask: Mask, list: SurfaceList, sculpt: SculptField): void {
    const { gl } = this;
    const { h, width, height } = this.grid;
    this.maskTarget.clear(0, 0, 0.5, 0.5);
    const p = this.programs.mask.use().vec2('uSize', width, height).float('uSkin', SKIN);
    p.texture('uEdges', 0, this.edges).texture('uSculpt', 1, this.sculptTexture);
    p.int('uMode', 1);
    for (const w of model.wheels) this.draw(p.vec3('uWheel', w.x / h, w.y / h, w.r / h));
    const { fan } = model;
    if (fan) this.draw(p.int('uMode', 3).vec3('uWheel', fan.x / h, fan.y / h, fan.r / h).vec2('uFan', fan.vx, fan.vy));
    if (model.painted !== null) {
      updateTexture(gl, this.sculptTexture, sculpt.width, sculpt.height, this.r8, sculpt.data);
      this.draw(p.int('uMode', 2).float('uId', model.painted + 1));
    }
    p.int('uMode', 0);
    gl.enable(gl.SCISSOR_TEST);
    model.parts.forEach((part, index) => {
      if (part.poly.length < 3) return;
      const count = Math.min(part.poly.length, MAX_EDGES);
      for (let i = 0; i < count; i++) {
        this.edgeData[i * 2] = part.poly[i].x / h;
        this.edgeData[i * 2 + 1] = part.poly[i].y / h;
      }
      gl.activeTexture(gl.TEXTURE0);
      updateTexture(gl, this.edges, MAX_EDGES, 1, this.rg32, this.edgeData);
      const b = bounds(part.poly);
      const x = Math.max(0, Math.floor(b.minX / h) - 1);
      const y = Math.max(0, Math.floor(b.minY / h) - 1);
      gl.scissor(x, y, Math.ceil(b.maxX / h) + 1 - x, Math.ceil(b.maxY / h) + 1 - y);
      this.draw(p.int('uCount', count).float('uId', index + 1));
    });
    gl.disable(gl.SCISSOR_TEST);
    this.updateLinks();

    this.listCount = list.count;
    const padded = new Float32Array(SURFACE_LIMIT * 4);
    padded.set(list.data);
    updateTexture(gl, this.listTexture, SURFACE_WIDTH, SURFACE_ROWS, this.rgba32, padded);
    if (this.pending) this.pending.stale = true;
  }

  private updateLinks(): void {
    this.links.bind();
    this.draw(this.programs.links.use().vec2('uSize', this.grid.width, this.grid.height).texture('uMask', 0, this.mask));
  }

  step(params: FlowParams, wand: WandStroke | null): void {
    const { width: w, height: h, h: size } = this.grid;
    const { programs: P, vel } = this;
    const c = params.courant;

    vel.back.bind();
    this.draw(P.advect.use().vec2('uSize', w, h).texture('uVel', 0, this.velocity).float('uCourant', c));
    vel.swap();

    // Explicit diffusion is stable below 0.25, so thick air takes more than one pass.
    const passes = Math.max(1, Math.ceil((c * params.nu) / 0.2));
    P.forces.use().vec2('uSize', w, h).float('uCourant', c).float('uAlpha', (c * params.nu) / passes);
    for (let i = 0; i < passes; i++) {
      vel.back.bind();
      this.draw(
        P.forces.texture('uVel', 0, this.velocity).texture('uCurl', 1, this.curl).texture('uMask', 2, this.mask)
          .float('uConfinement', i ? 0 : params.confinement)
          .float('uWheelKeep', i ? 1 : Math.exp(-WHEEL_SINK * size * c))
          .float('uFanKeep', Math.exp(-FAN_SINK * size * c)),
      );
      vel.swap();
    }

    this.div.bind();
    this.draw(
      P.divergence.use().vec2('uSize', w, h).texture('uVel', 0, this.velocity).texture('uMask', 1, this.mask)
        .float('uCourant', c),
    );
    this.solvePressure(params.iterations);

    vel.back.bind();
    this.draw(
      P.gradient.use().vec2('uSize', w, h).texture('uVel', 0, this.velocity).texture('uPressure', 1, this.pressure)
        .texture('uMask', 2, this.mask).float('uCourant', c),
    );
    vel.swap();

    this.curlTarget.bind();
    this.draw(P.curl.use().vec2('uSize', w, h).texture('uVel', 0, this.velocity));

    const { back } = this.smokes;
    back.bind();
    const s = P.smoke.use().vec2('uSize', w, h).vec2('uSmokeSize', back.width, back.height);
    s.texture('uVel', 0, this.velocity).texture('uSmoke', 1, this.smoke).texture('uMask', 2, this.mask)
      .float('uCourant', c).float('uDecay', SMOKE_DECAY).float('uCellSize', size)
      .vec4('uRake', RAKE.first, RAKE.spacing, RAKE.radius, RAKE.length).float('uRakeRows', RAKE.rows)
      .vec3Array('uRakeColors', this.rakeColors);
    if (wand) s.vec4('uStroke', wand.ax, wand.ay, wand.bx, wand.by).vec4('uWand', ...wand.color, wand.radius);
    else s.vec4('uWand', 0, 0, 0, 0);
    this.draw(s);
    this.smokes.swap();
  }

  private solvePressure(iterations: number): void {
    const P = this.programs;
    this.residual.bind();
    this.draw(P.restrict.use().texture('uPressure', 0, this.pressure).texture('uDivergence', 1, this.div.texture));
    for (const t of this.corrections) t.clear();
    P.coarse.use().texture('uResidual', 2, this.residual.texture).texture('uLinks', 3, this.links.texture);
    this.corrections = this.chebyshev(P.coarse, this.corrections, COARSE.iterations);

    const [now, older, next] = this.pressures;
    next.bind();
    this.draw(
      P.prolong.use().texture('uPressure', 0, now.texture).texture('uDivergence', 1, this.div.texture)
        .texture('uCorrection', 2, this.corrections[0].texture),
    );
    P.pressure.use().texture('uDivergence', 2, this.div.texture);
    this.pressures = this.chebyshev(P.pressure, [next, now, older], iterations);
  }

  /** Jacobi sweeps over [newest, previous, spare]; returns the rotated textures. */
  private chebyshev(p: Program, t: [Target, Target, Target], iterations: number): [Target, Target, Target] {
    const rho2 = 1 / Math.cosh(MARGIN / iterations) ** 2;
    let omega = 1;
    for (let n = 0; n < iterations; n++) {
      omega = n === 0 ? 1 : n === 1 ? 2 / (2 - rho2) : 1 / (1 - (rho2 * omega) / 4);
      const [now, older, next] = t;
      next.bind();
      this.draw(p.texture('uPressure', 0, now.texture).texture('uOlder', 1, older.texture).float('uOmega', omega));
      t = [next, now, older];
    }
    return t;
  }

  requestSurface(): void {
    const { gl } = this;
    if (this.pending || this.listCount === 0) return;
    this.gather.bind();
    this.draw(
      this.programs.gather.use().vec2('uSize', this.grid.width, this.grid.height).texture('uVel', 0, this.velocity)
        .texture('uPressure', 1, this.pressure).texture('uMask', 2, this.mask).texture('uList', 3, this.listTexture)
        .int('uCount', this.listCount),
    );
    const rows = Math.ceil(this.listCount / SURFACE_WIDTH);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pixelBuffer);
    gl.readPixels(0, 0, SURFACE_WIDTH, rows, gl.RGBA, gl.FLOAT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return;
    gl.flush();
    this.pending = { sync, rows, stale: false };
  }

  takeSurface(): Float32Array | null {
    const { gl, pending } = this;
    if (!pending) return null;
    const state = gl.clientWaitSync(pending.sync, 0, 0);
    if (state === gl.TIMEOUT_EXPIRED) return null;
    this.dropReadback();
    if (state === gl.WAIT_FAILED) return null;
    const out = new Float32Array(pending.rows * SURFACE_WIDTH * 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pixelBuffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return pending.stale ? null : out;
  }

  private dropReadback(): void {
    if (this.pending) this.gl.deleteSync(this.pending.sync);
    this.pending = null;
  }

  readMask(): Uint8Array {
    const { width, height } = this.grid;
    const rgba = new Uint8Array(width * height * 4);
    this.maskTarget.bind();
    this.gl.readPixels(0, 0, width, height, this.gl.RGBA, this.gl.UNSIGNED_BYTE, rgba);
    return Uint8Array.from({ length: width * height }, (_, k) => rgba[k * 4]);
  }

  private draw(_program: Program): void {
    this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    const { gl } = this;
    this.dropReadback();
    for (const p of Object.values(this.programs)) gl.deleteProgram(p.handle);
    for (const t of [this.vel, ...this.pressures, ...this.corrections, this.residual, this.links, this.div, this.curlTarget, this.smokes, this.maskTarget, this.gather])
      t.dispose();
    for (const t of [this.edges, this.listTexture, this.sculptTexture]) gl.deleteTexture(t);
    gl.deleteBuffer(this.pixelBuffer);
  }
}
