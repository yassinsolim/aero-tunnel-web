import { FAN_CELL, type Mask } from '../geometry/raster';
import type { Fan, Wheel } from '../geometry/profiles';
import type { FlowParams, Grid } from './domain';
import { rakeColor, RAKE, SMOKE_DECAY } from './rake';
import { FAN_SINK, WHEEL_SINK, type SurfaceList } from './surface';

/** Fades out faint curl: confinement would otherwise grow ripples in undisturbed air. */
function vortexOnly(w: number): number {
  const t = Math.min(1, Math.max(0, (Math.abs(w) - 0.06) / 0.18));
  return w * t * t * (3 - 2 * t);
}

/**
 * Reference solver: the same staggered-grid scheme as the shaders, in plain arrays. It backs the
 * unit tests and runs the app on GPUs that cannot render to float textures.
 *
 * u[i, j] lives on the left face of a cell, v[i, j] on its bottom face, pressure at its centre.
 * Speeds are fractions of the free stream and pressure is p / (rho U^2), so Cp = 2p.
 */
export class CpuFluid {
  readonly u: Float32Array;
  readonly v: Float32Array;
  readonly pressure: Float32Array;
  /** At cell corners. */
  readonly curl: Float32Array;
  readonly divergence: Float32Array;
  readonly smoke: Float32Array;
  private readonly u1: Float32Array;
  private readonly v1: Float32Array;
  private readonly smoke1: Float32Array;
  private mask: Mask;
  private wheels: readonly Wheel[] = [];
  private fan: Fan | null = null;

  constructor(readonly grid: Grid) {
    const n = grid.width * grid.height;
    this.u = new Float32Array(n).fill(1);
    this.v = new Float32Array(n);
    this.u1 = new Float32Array(n);
    this.v1 = new Float32Array(n);
    this.pressure = new Float32Array(n);
    this.curl = new Float32Array(n);
    this.divergence = new Float32Array(n);
    this.smoke = new Float32Array(n * 3);
    this.smoke1 = new Float32Array(n * 3);
    this.mask = { grid, solid: new Uint8Array(n), wheel: new Uint8Array(n) };
  }

  setObstacle(mask: Mask, wheels: readonly Wheel[] = [], fan: Fan | null = null): void {
    this.mask = mask;
    this.wheels = wheels;
    this.fan = fan;
    this.applyBoundaries();
  }

  reset(): void {
    this.u.fill(1);
    this.v.fill(0);
    this.pressure.fill(0);
    this.smoke.fill(0);
    this.applyBoundaries();
  }

  step(params: FlowParams): void {
    this.advect(params.courant);
    this.applyForces(params);
    this.applyBoundaries();
    this.computeDivergence();
    this.solvePressure(params);
    this.subtractGradient(params.courant);
    this.applyBoundaries();
    this.advectSmoke(params.courant);
    this.computeCurl();
  }

  /** Bilinear sample with coordinates in array units, clamped to the edges. */
  private sample(a: Float32Array, x: number, y: number, stride = 1, offset = 0): number {
    const { width: w, height: h } = this.grid;
    const cx = Math.min(w - 1.0001, Math.max(0, x));
    const cy = Math.min(h - 1.0001, Math.max(0, y));
    const i = cx | 0;
    const j = cy | 0;
    const fx = cx - i;
    const fy = cy - j;
    const k = (j * w + i) * stride + offset;
    const up = w * stride;
    return (a[k] * (1 - fx) + a[k + stride] * fx) * (1 - fy) + (a[k + up] * (1 - fx) + a[k + up + stride] * fx) * fy;
  }

  private advect(c: number): void {
    const { width: w, height: h } = this.grid;
    const { u, v, u1, v1 } = this;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const k = j * w + i;
        // Midpoint backtrace from each face. (x, y) are cell coordinates.
        let vx = u[k];
        let vy = this.sample(v, i - 0.5, j + 0.5);
        let mx = i - 0.5 * c * vx;
        let my = j + 0.5 - 0.5 * c * vy;
        vx = this.sample(u, mx, my - 0.5);
        vy = this.sample(v, mx - 0.5, my);
        let x = i - c * vx;
        u1[k] = x < 0 ? 1 : this.sample(u, x, j - c * vy);

        vx = this.sample(u, i + 0.5, j - 0.5);
        vy = v[k];
        mx = i + 0.5 - 0.5 * c * vx;
        my = j - 0.5 * c * vy;
        vx = this.sample(u, mx, my - 0.5);
        vy = this.sample(v, mx - 0.5, my);
        x = i + 0.5 - c * vx;
        v1[k] = x < 0 ? 0 : this.sample(v, x - 0.5, j - c * vy);
      }
    }
  }

  private applyForces({ courant, nu, confinement }: FlowParams): void {
    const { width: w, height: h, h: size } = this.grid;
    const { u, v, u1, v1, curl } = this;
    const { solid, wheel } = this.mask;
    const passes = Math.max(1, Math.ceil((courant * nu) / 0.2));
    const alpha = (courant * nu) / passes;
    for (let pass = 0; pass < passes; pass++) {
      if (pass > 0) {
        u1.set(u);
        v1.set(v);
      }
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const k = j * w + i;
          const l = i > 0 ? k - 1 : k;
          const r = i < w - 1 ? k + 1 : k;
          const d = j > 0 ? k - w : k;
          const t = j < h - 1 ? k + w : k;
          // The belt moves with the free stream, so the ghost row below it reflects about 1.
          const below = j > 0 ? u1[d] : 2 - u1[k];
          u[k] = u1[k] + alpha * (u1[l] + u1[r] + below + u1[t] - 4 * u1[k]);
          v[k] = v1[k] + alpha * (v1[l] + v1[r] + v1[d] + v1[t] - 4 * v1[k]);
          if (pass > 0) continue;
          if (confinement > 0 && i > 1 && i < w - 2 && j > 1 && j < h - 2 && !solid[k] && !solid[l] && !solid[d] && !solid[r] && !solid[t]) {
            const c0 = curl[k];
            const a0 = Math.abs(c0);
            const aU = Math.abs(curl[t]);
            const aR = Math.abs(curl[r]);
            let nx = (aR + Math.abs(curl[t + 1]) - Math.abs(curl[l]) - Math.abs(curl[t - 1])) / 4;
            let ny = aU - a0;
            let inv = 1 / (Math.hypot(nx, ny) + 1e-5);
            u[k] += courant * confinement * ny * inv * 0.5 * vortexOnly(c0 + curl[t]);
            nx = aR - a0;
            ny = (aU + Math.abs(curl[t + 1]) - Math.abs(curl[d]) - Math.abs(curl[d + 1])) / 4;
            inv = 1 / (Math.hypot(nx, ny) + 1e-5);
            v[k] -= courant * confinement * nx * inv * 0.5 * vortexOnly(c0 + curl[r]);
          }
          if (wheel[k] === FAN_CELL && this.fan) {
            const keep = Math.exp(-FAN_SINK * size * courant);
            u[k] = this.fan.vx + (u[k] - this.fan.vx) * keep;
            v[k] = this.fan.vy + (v[k] - this.fan.vy) * keep;
          } else if (wheel[k]) {
            const wh = this.wheels[wheel[k] - 1];
            const keep = Math.exp(-WHEEL_SINK * size * courant);
            const ut = -((j + 0.5) * size - wh.y) / wh.r;
            const vt = ((i + 0.5) * size - wh.x) / wh.r;
            u[k] = ut + (u[k] - ut) * keep;
            v[k] = vt + (v[k] - vt) * keep;
          }
        }
      }
    }
  }

  private applyBoundaries(): void {
    const { width: w, height: h } = this.grid;
    const { u, v } = this;
    const { solid } = this.mask;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const k = j * w + i;
        if (solid[k] || (i > 0 && solid[k - 1])) u[k] = 0;
        if (solid[k] || (j > 0 && solid[k - w])) v[k] = 0;
        if (i === 0) u[k] = 1;
        if (i === 0 || j === 0) v[k] = 0;
        // No inflow through the outlet.
        if (i >= w - 2 && u[k] < 0) u[k] = 0;
      }
    }
  }

  computeDivergence(): void {
    const { width: w, height: h } = this.grid;
    const { u, v, divergence } = this;
    const { solid } = this.mask;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const k = j * w + i;
        // The top row and last column are open to still-pressure air and carry no constraint.
        divergence[k] = solid[k] || i === w - 1 || j === h - 1 ? 0 : u[k + 1] - u[k] + v[k + w] - v[k];
      }
  }

  /** Red-black SOR. The GPU uses Chebyshev-accelerated Jacobi, which suits it better. */
  private solvePressure({ iterations, courant }: FlowParams): void {
    const { width: w, height: h } = this.grid;
    const { pressure: p, divergence } = this;
    const { solid } = this.mask;
    const omega = 1.88;
    for (let n = 0; n < iterations; n++) {
      for (let color = 0; color < 2; color++) {
        for (let j = 0; j < h - 1; j++) {
          for (let i = (j + color) & 1; i < w - 1; i += 2) {
            const k = j * w + i;
            if (solid[k]) continue;
            let sum = 0;
            let open = 0;
            if (i > 0 && !solid[k - 1]) (sum += p[k - 1]), open++;
            if (!solid[k + 1]) (sum += p[k + 1]), open++;
            if (j > 0 && !solid[k - w]) (sum += p[k - w]), open++;
            if (!solid[k + w]) (sum += p[k + w]), open++;
            if (open) p[k] += omega * ((sum - divergence[k] / courant) / open - p[k]);
          }
        }
      }
    }
  }

  private subtractGradient(c: number): void {
    const { width: w, height: h } = this.grid;
    const { u, v, pressure: p } = this;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const k = j * w + i;
        if (i > 0) u[k] -= c * (p[k] - p[k - 1]);
        if (j > 0) v[k] -= c * (p[k] - p[k - w]);
      }
  }

  private computeCurl(): void {
    const { width: w, height: h } = this.grid;
    const { u, v, curl } = this;
    for (let j = 1; j < h; j++)
      for (let i = 1; i < w; i++) {
        const k = j * w + i;
        curl[k] = v[k] - v[k - 1] - u[k] + u[k - w];
      }
  }

  private advectSmoke(c: number): void {
    const { width: w, height: h, h: size } = this.grid;
    const { u, v, smoke, smoke1 } = this;
    const { solid } = this.mask;
    smoke1.set(smoke);
    for (let j = 0; j < h; j++) {
      const rake = rakeColor((j + 0.5) * size);
      for (let i = 0; i < w; i++) {
        const k = j * w + i;
        const vx = (u[k] + u[i < w - 1 ? k + 1 : k]) / 2;
        const vy = (v[k] + v[j < h - 1 ? k + w : k]) / 2;
        const x = i - c * vx;
        const y = j - c * vy;
        for (let ch = 0; ch < 3; ch++) {
          const s = solid[k] ? 0 : SMOKE_DECAY * this.sample(smoke1, x, y, 3, ch);
          smoke[k * 3 + ch] = rake && (i + 0.5) * size < RAKE.length ? rake[ch] : x < 0 && !rake ? 0 : s;
        }
      }
    }
  }

  /** Adds smoke along a stroke; metres. */
  splat(ax: number, ay: number, bx: number, by: number, radius: number, color: readonly number[]): void {
    const { width: w, height: h, h: size } = this.grid;
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const px = (i + 0.5) * size - ax;
        const py = (j + 0.5) * size - ay;
        const t = lengthSq > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy) / lengthSq)) : 0;
        const g = Math.exp(-((px - dx * t) ** 2 + (py - dy * t) ** 2) / (radius * radius));
        if (g < 0.01) continue;
        for (let ch = 0; ch < 3; ch++) {
          const k = (j * w + i) * 3 + ch;
          this.smoke[k] = Math.max(this.smoke[k], g * color[ch]);
        }
      }
  }

  sampleSurface(list: SurfaceList, out = new Float32Array(list.count * 4)): Float32Array {
    const { width: w, height: h } = this.grid;
    for (let n = 0; n < list.count; n++) {
      const i = list.data[n * 4];
      const j = list.data[n * 4 + 1];
      const k = j * w + i;
      out[n * 4] = this.pressure[k];
      out[n * 4 + 1] = (this.u[k] + this.u[i < w - 1 ? k + 1 : k]) / 2;
      out[n * 4 + 2] = (this.v[k] + this.v[j < h - 1 ? k + w : k]) / 2;
      out[n * 4 + 3] = this.mask.solid[k] ? 0 : 1;
    }
    return out;
  }
}
