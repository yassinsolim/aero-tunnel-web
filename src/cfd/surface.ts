import { bounds } from '../geometry/vec';
import { FAN_CELL, type Mask } from '../geometry/raster';
import type { Model, PartName } from '../geometry/profiles';

/** Side of the air cell that touches the solid, or a sample inside a porous wheel or fan. */
export const Side = { Right: 0, Left: 1, Top: 2, Bottom: 3, Wheel: 4, Fan: 5 } as const;

/** Momentum sink of a wheel per metre of path: two narrow tyres across a wide car. */
export const WHEEL_SINK = 0.9;
const WHEEL_STRIDE = 3;
/** Width and relief that turn the wheels' slice force into newtons. */
const WHEEL_SPAN = 0.55;
/** Momentum source of a fan per metre of path: how hard it pulls the duct towards its jet speed. */
export const FAN_SINK = 12;
/** Width and relief of the duct, like the body round it. */
const FAN_SPAN = 0.55;

/** Air cells to read back, packed as (i, j, side, part or wheel index) for direct texture upload. */
export interface SurfaceList {
  count: number;
  data: Float32Array;
}

export function buildSurface(mask: Mask, limit = Infinity): SurfaceList {
  const { width, height } = mask.grid;
  const { solid, wheel } = mask;
  const out: number[] = [];
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const k = j * width + i;
      if (solid[k]) continue;
      if (i + 1 < width && solid[k + 1]) out.push(i, j, Side.Right, solid[k + 1] - 1);
      if (i > 0 && solid[k - 1]) out.push(i, j, Side.Left, solid[k - 1] - 1);
      if (j + 1 < height && solid[k + width]) out.push(i, j, Side.Top, solid[k + width] - 1);
      if (j > 0 && solid[k - width]) out.push(i, j, Side.Bottom, solid[k - width] - 1);
      if (wheel[k] === FAN_CELL) out.push(i, j, Side.Fan, 0);
      else if (wheel[k] && i % WHEEL_STRIDE === 0 && j % WHEEL_STRIDE === 0) out.push(i, j, Side.Wheel, wheel[k] - 1);
    }
  }
  const count = Math.min(out.length / 4, limit);
  return { count, data: Float32Array.from(out.slice(0, count * 4)) };
}

/** Coefficient x area, in m2: multiply by dynamic pressure for newtons. */
export interface FlowForces {
  drag: number;
  /** Positive is up. */
  lift: number;
  /** Downforce on the front axle in the same units as `lift`, null without axles. */
  frontLoad: number | null;
  parts: { name: PartName | 'Wheels' | 'Fan'; drag: number; lift: number }[];
  /** Airfoil only: share of the upper surface with reversed flow, 0..1. */
  separation: number;
}

/**
 * Integrates pressure and wall shear over the staircase surface.
 * `samples` holds (pressure / rho U^2, u / U, v / U, 1 for air) for every list entry.
 */
export function integrateSurface(
  list: SurfaceList,
  samples: Float32Array,
  model: Model,
  mask: Mask,
  nu: number,
): FlowForces {
  const { h } = mask.grid;
  const parts: FlowForces['parts'] = model.parts.map((p) => ({ name: p.name, drag: 0, lift: 0 }));
  const wheels = { name: 'Wheels' as const, drag: 0, lift: 0 };
  const fan = { name: 'Fan' as const, drag: 0, lift: 0 };
  let noseUp = 0;
  let front = 0;
  let upper = 0;
  let reversed = 0;
  for (let n = 0; n < list.count; n++) {
    const s = n * 4;
    if (samples[s + 3] < 0.5) continue;
    const p = samples[s];
    const u = samples[s + 1];
    const vy = samples[s + 2];
    const x = (list.data[s] + 0.5) * h;
    const y = (list.data[s + 1] + 0.5) * h;
    const side = list.data[s + 2];
    const index = list.data[s + 3];
    let fx: number;
    let fy: number;
    if (side === Side.Wheel) {
      const w = model.wheels[index];
      const scale = 2 * WHEEL_SINK * h * h * WHEEL_STRIDE ** 2 * WHEEL_SPAN;
      fx = scale * (u + (y - w.y) / w.r);
      fy = scale * (vy - (x - w.x) / w.r);
      wheels.drag += fx;
      wheels.lift += fy;
    } else if (side === Side.Fan && model.fan) {
      const scale = 2 * FAN_SINK * h * h * FAN_SPAN;
      fx = scale * (u - model.fan.vx);
      fy = scale * (vy - model.fan.vy);
      fan.drag += fx;
      fan.lift += fy;
    } else {
      // Cp = 2p. Shear: velocity half a cell from a no-slip wall, doubled for the same reason.
      const cp = 2 * p;
      const shear = 4 * nu;
      if (side === Side.Right || side === Side.Left) {
        fx = side === Side.Right ? cp : -cp;
        fy = shear * vy;
      } else {
        fx = shear * u;
        fy = side === Side.Top ? cp : -cp;
        if (side === Side.Bottom) {
          upper++;
          if (u < 0) reversed++;
        }
      }
      const part = model.parts[index];
      fx *= h * part.span * part.reliefDrag;
      fy *= h * part.span * part.reliefLift;
      parts[index].drag += fx;
      parts[index].lift += fy;
    }
    if (model.axles) {
      const base = model.axles[1] - model.axles[0];
      front += (-fy * (model.axles[1] - x)) / base;
      noseUp += (fx * y) / base;
    }
  }
  if (model.wheels.length) parts.push(wheels);
  if (model.fan) parts.push(fan);
  const drag = parts.reduce((a, p) => a + p.drag, 0);
  const lift = parts.reduce((a, p) => a + p.lift, 0);
  return {
    drag,
    lift,
    frontLoad: model.axles ? front - noseUp : null,
    parts,
    separation: model.profile === 'airfoil' && upper ? reversed / upper : 0,
  };
}

export interface PressureTap {
  x: number;
  y: number;
  /** Outward unit normal. */
  nx: number;
  ny: number;
  /** Surface list entries averaged for this tap. */
  entries: number[];
}

/** Evenly spaced taps on the smooth outlines, each fed by the staircase faces round it. */
export function buildTaps(model: Model, list: SurfaceList, h: number, spacing = 0.11): PressureTap[] {
  const taps: PressureTap[] = [];
  const reach = (2.2 * h) ** 2;
  model.parts.forEach((part, index) => {
    const { poly } = part;
    if (poly.length < 3) return;
    const b = bounds(poly);
    const local: number[] = [];
    for (let n = 0; n < list.count; n++) {
      if (list.data[n * 4 + 3] === index && list.data[n * 4 + 2] !== Side.Wheel) local.push(n);
    }
    let area = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) area += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
    const turn = area > 0 ? 1 : -1;
    // Small wing elements still get a few arrows.
    const step = Math.min(spacing, (b.maxX - b.minX) / 4);
    let carry = step / 2;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const length = Math.hypot(q.x - p.x, q.y - p.y);
      if (length === 0) continue;
      const nx = (turn * (q.y - p.y)) / length;
      const ny = (-turn * (q.x - p.x)) / length;
      for (; carry < length; carry += step) {
        const x = p.x + ((q.x - p.x) * carry) / length;
        const y = p.y + ((q.y - p.y) * carry) / length;
        const entries = local.filter((n) => {
          const dx = (list.data[n * 4] + 0.5) * h - x;
          const dy = (list.data[n * 4 + 1] + 0.5) * h - y;
          return dx * dx + dy * dy < reach && dx * nx + dy * ny > -h;
        });
        if (entries.length) taps.push({ x, y, nx, ny, entries });
      }
      carry -= length;
    }
  });
  return taps;
}

export function tapPressure(tap: PressureTap, samples: Float32Array): number {
  let sum = 0;
  for (const n of tap.entries) sum += samples[n * 4];
  return (2 * sum) / tap.entries.length;
}
