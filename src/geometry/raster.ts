import type { Grid } from '../cfd/domain';
import type { Model, Wheel } from './profiles';
import type { SculptField } from './sculpt';
import { bounds, type Vec } from './vec';

/**
 * A cell is solid when its centre is inside the section or within this many cells of its outline,
 * which keeps thin trailing edges from leaking. The GPU mask pass uses the same rule.
 */
export const SKIN = 0.35;

export interface Mask {
  grid: Grid;
  /** 0 is air, otherwise the part index + 1. */
  solid: Uint8Array;
  /** 0, the wheel index + 1, or FAN_CELL. Wheels and fans are porous, see README. */
  wheel: Uint8Array;
}

export const FAN_CELL = 255;

export function pointInPolygon(poly: readonly Vec[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Scanline even-odd fill at cell centres, plus the skin round each edge. */
export function fillPolygon(out: Uint8Array, grid: Grid, poly: readonly Vec[], value: number): void {
  if (poly.length < 3) return;
  const { width, height, h } = grid;
  const pts = poly.map((p) => ({ x: p.x / h, y: p.y / h }));
  const b = bounds(pts);
  const crossings: number[] = [];
  for (let j = Math.max(0, Math.ceil(b.minY - 0.5)); j < height && j + 0.5 <= b.maxY; j++) {
    const y = j + 0.5;
    crossings.length = 0;
    for (let i = 0, k = pts.length - 1; i < pts.length; k = i++) {
      const p = pts[i];
      const q = pts[k];
      if (p.y > y !== q.y > y) crossings.push(((q.x - p.x) * (y - p.y)) / (q.y - p.y) + p.x);
    }
    crossings.sort((l, r) => l - r);
    for (let c = 0; c + 1 < crossings.length; c += 2) {
      const from = Math.max(0, Math.ceil(crossings[c] - 0.5));
      const to = Math.min(width - 1, Math.ceil(crossings[c + 1] - 0.5) - 1);
      for (let i = from; i <= to; i++) out[j * width + i] = value;
    }
  }
  for (let i = 0, k = pts.length - 1; i < pts.length; k = i++) {
    const p = pts[k];
    const q = pts[i];
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const lengthSq = dx * dx + dy * dy;
    const x0 = Math.max(0, Math.floor(Math.min(p.x, q.x) - SKIN - 0.5));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(p.x, q.x) + SKIN - 0.5));
    const y0 = Math.max(0, Math.floor(Math.min(p.y, q.y) - SKIN - 0.5));
    const y1 = Math.min(height - 1, Math.ceil(Math.max(p.y, q.y) + SKIN - 0.5));
    for (let jj = y0; jj <= y1; jj++) {
      for (let ii = x0; ii <= x1; ii++) {
        const px = ii + 0.5 - p.x;
        const py = jj + 0.5 - p.y;
        const t = lengthSq > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy) / lengthSq)) : 0;
        if ((px - dx * t) ** 2 + (py - dy * t) ** 2 <= SKIN * SKIN) out[jj * width + ii] = value;
      }
    }
  }
}

export function rasterize(model: Model, grid: Grid, sculpt?: SculptField): Mask {
  const { width, height, h } = grid;
  const solid = new Uint8Array(width * height);
  const wheel = new Uint8Array(width * height);
  const { painted } = model;
  if (painted !== null && sculpt)
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++)
        if (sculpt.sample((i + 0.5) * h, (j + 0.5) * h) > 127.5) solid[j * width + i] = painted + 1;
  model.parts.forEach((part, index) => fillPolygon(solid, grid, part.poly, index + 1));
  const fillDisc = (d: Wheel, value: number) => {
    const x0 = Math.max(0, Math.floor((d.x - d.r) / h));
    const x1 = Math.min(width - 1, Math.ceil((d.x + d.r) / h));
    const y1 = Math.min(height - 1, Math.ceil((d.y + d.r) / h));
    for (let j = Math.max(0, Math.floor((d.y - d.r) / h)); j <= y1; j++)
      for (let i = x0; i <= x1; i++)
        if (!solid[j * width + i] && Math.hypot((i + 0.5) * h - d.x, (j + 0.5) * h - d.y) < d.r) wheel[j * width + i] = value;
  };
  model.wheels.forEach((w, index) => fillDisc(w, index + 1));
  if (model.fan) fillDisc(model.fan, FAN_CELL);
  return { grid, solid, wheel };
}
