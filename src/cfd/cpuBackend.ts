import type { Mask } from '../geometry/raster';
import type { Model } from '../geometry/profiles';
import type { FlowBackend, WandStroke } from './backend';
import { CpuFluid } from './cpuSolver';
import type { FlowParams, Grid } from './domain';
import { createTexture, updateTexture, type Format, type GL } from './gl';
import type { SurfaceList } from './surface';

/** Solves on the CPU and uploads the fields: for GPUs that cannot render to float textures. */
export class CpuBackend implements FlowBackend {
  readonly label = 'CPU fallback';
  readonly velocity: WebGLTexture;
  readonly pressure: WebGLTexture;
  readonly curl: WebGLTexture;
  readonly smoke: WebGLTexture;
  readonly mask: WebGLTexture;
  private readonly fluid: CpuFluid;
  private readonly rg: Format;
  private readonly r: Format;
  private readonly rgba: Format;
  private readonly rgba8: Format;
  private readonly velocityData: Float32Array;
  private readonly smokeData: Float32Array;
  private solid: Uint8Array;
  private list: SurfaceList = { count: 0, data: new Float32Array() };
  private samples: Float32Array | null = null;

  constructor(private readonly gl: GL, readonly grid: Grid) {
    const { width: w, height: h } = grid;
    this.fluid = new CpuFluid(grid);
    // Half-float textures accept 32-bit uploads and are filterable on every WebGL2 device.
    this.rg = { internal: gl.RG16F, format: gl.RG, type: gl.FLOAT };
    this.r = { internal: gl.R16F, format: gl.RED, type: gl.FLOAT };
    this.rgba = { internal: gl.RGBA16F, format: gl.RGBA, type: gl.FLOAT };
    this.rgba8 = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    this.velocity = createTexture(gl, w, h, this.rg, gl.LINEAR);
    this.pressure = createTexture(gl, w, h, this.r, gl.NEAREST);
    this.curl = createTexture(gl, w, h, this.r, gl.NEAREST);
    this.smoke = createTexture(gl, w, h, this.rgba, gl.LINEAR);
    this.mask = createTexture(gl, w, h, this.rgba8, gl.NEAREST);
    this.velocityData = new Float32Array(w * h * 2);
    this.smokeData = new Float32Array(w * h * 4);
    this.solid = new Uint8Array(w * h);
    this.upload();
  }

  setObstacle(model: Model, mask: Mask, list: SurfaceList): void {
    this.fluid.setObstacle(mask, model.wheels, model.fan);
    this.solid = mask.solid;
    this.list = list;
    this.samples = null;
    const rgba = new Uint8Array(mask.solid.length * 4);
    mask.solid.forEach((id, k) => (rgba[k * 4] = id));
    updateTexture(this.gl, this.mask, this.grid.width, this.grid.height, this.rgba8, rgba);
  }

  reset(): void {
    this.fluid.reset();
    this.upload();
  }

  step(params: FlowParams, wand: WandStroke | null): void {
    this.fluid.step(params);
    if (wand) this.fluid.splat(wand.ax, wand.ay, wand.bx, wand.by, wand.radius, wand.color);
    this.upload();
  }

  private upload(): void {
    const { gl, fluid } = this;
    const { width: w, height: h } = this.grid;
    for (let k = 0; k < w * h; k++) {
      this.velocityData[k * 2] = fluid.u[k];
      this.velocityData[k * 2 + 1] = fluid.v[k];
      this.smokeData[k * 4] = fluid.smoke[k * 3];
      this.smokeData[k * 4 + 1] = fluid.smoke[k * 3 + 1];
      this.smokeData[k * 4 + 2] = fluid.smoke[k * 3 + 2];
    }
    gl.activeTexture(gl.TEXTURE0);
    updateTexture(gl, this.velocity, w, h, this.rg, this.velocityData);
    updateTexture(gl, this.smoke, w, h, this.rgba, this.smokeData);
    updateTexture(gl, this.pressure, w, h, this.r, fluid.pressure);
    updateTexture(gl, this.curl, w, h, this.r, fluid.curl);
  }

  requestSurface(): void {
    if (this.list.count) this.samples = this.fluid.sampleSurface(this.list);
  }

  takeSurface(): Float32Array | null {
    const s = this.samples;
    this.samples = null;
    return s;
  }

  readMask(): Uint8Array {
    return this.solid;
  }

  dispose(): void {
    for (const t of [this.velocity, this.pressure, this.curl, this.smoke, this.mask]) this.gl.deleteTexture(t);
  }
}
