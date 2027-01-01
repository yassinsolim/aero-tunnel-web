import { describe, expect, it } from 'vitest';
import { makeGrid, QUALITY } from '../cfd/domain';
import { buildSurface, Side } from '../cfd/surface';
import { buildModel, DEFAULT_PARAMS, PROFILES } from '../geometry/profiles';
import { fillPolygon, pointInPolygon, rasterize, SKIN } from '../geometry/raster';
import { SculptField } from '../geometry/sculpt';
import { v, type Vec } from '../geometry/vec';

const distance = (poly: Vec[], x: number, y: number) =>
  Math.min(
    ...poly.map((a, i) => {
      const b = poly[(i + 1) % poly.length];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(x - a.x - dx * t, y - a.y - dy * t);
    }),
  );

describe('obstacle mask', () => {
  const grid = makeGrid(QUALITY.low);

  it('agrees cell by cell with the distance rule the GPU pass evaluates', () => {
    const model = buildModel('gt3', { ...DEFAULT_PARAMS, wingAngle: 25 });
    for (const part of model.parts) {
      const out = new Uint8Array(grid.width * grid.height);
      fillPolygon(out, grid, part.poly, 1);
      const cells = part.poly.map((p) => v(p.x / grid.h, p.y / grid.h));
      for (let j = 0; j < 70; j++)
        for (let i = 60; i < 290; i++) {
          const d = distance(cells, i + 0.5, j + 0.5);
          if (Math.abs(d - SKIN) < 1e-6) continue;
          const expected = pointInPolygon(cells, i + 0.5, j + 0.5) || d < SKIN ? 1 : 0;
          if (out[j * grid.width + i] !== expected) expect.fail(`${part.name} differs at ${i}, ${j}`);
        }
    }
  });

  it('keeps every part solid and sealed on the coarsest grid', () => {
    for (const { id } of PROFILES.filter((p) => p.id !== 'sculpt')) {
      const model = buildModel(id, { ...DEFAULT_PARAMS, wingAngle: 20 });
      model.parts.forEach((part) => {
        const out = new Uint8Array(grid.width * grid.height);
        fillPolygon(out, grid, part.poly, 1);
        const xs = part.poly.map((p) => p.x / grid.h);
        for (let i = Math.ceil(Math.min(...xs)); i < Math.floor(Math.max(...xs)); i++) {
          let column = 0;
          for (let j = 0; j < grid.height; j++) column += out[j * grid.width + i];
          expect(column, `${id} ${part.name} column ${i}`).toBeGreaterThan(0);
        }
      });
    }
  });

  it('clips polygons that leave the tunnel', () => {
    const out = new Uint8Array(grid.width * grid.height);
    fillPolygon(out, grid, [v(-1, -1), v(20, -1), v(20, 20), v(-1, 20)], 7);
    expect(out.every((c) => c === 7)).toBe(true);
  });

  it('lists each face between air and solid once, and the faces close', () => {
    const model = buildModel('airfoil', DEFAULT_PARAMS);
    const mask = rasterize(model, grid);
    const list = buildSurface(mask);
    const sides = [0, 0, 0, 0];
    for (let n = 0; n < list.count; n++) {
      const [i, j, side] = list.data.slice(n * 4);
      expect(mask.solid[j * grid.width + i]).toBe(0);
      sides[side]++;
    }
    expect(sides[Side.Right]).toBe(sides[Side.Left]);
    expect(sides[Side.Top]).toBe(sides[Side.Bottom]);
    expect(sides[Side.Top]).toBeGreaterThan(50);
  });

  it('never marks a wheel cell as solid', () => {
    const mask = rasterize(buildModel('formula', DEFAULT_PARAMS), grid);
    expect(mask.wheel.some((w) => w > 0)).toBe(true);
    expect(mask.wheel.some((w, k) => w > 0 && mask.solid[k] > 0)).toBe(false);
  });
});

describe('sculpt field', () => {
  it('paints, erases, smooths and clears', () => {
    const f = new SculptField();
    expect(f.isEmpty).toBe(true);
    f.stroke(v(3, 1), v(4, 1), 0.2);
    expect(f.sample(3.5, 1)).toBe(255);
    expect(f.sample(3.5, 1.5)).toBe(0);
    f.stroke(v(3.5, 1), v(3.5, 1), 0.1, true);
    expect(f.sample(3.5, 1)).toBe(0);
    expect(f.sample(3.05, 1)).toBe(255);
    f.stroke(v(6, 2), v(6, 2), 0.02);
    f.smooth();
    expect(f.sample(6, 2)).toBeLessThan(128);
    expect(f.sample(3.05, 1)).toBeGreaterThan(200);
    f.clear();
    expect(f.isEmpty).toBe(true);
  });

  it('survives strokes that leave the tunnel', () => {
    const f = new SculptField();
    f.stroke(v(-5, -5), v(50, 50), 0.3);
    expect(f.sample(1, 1)).toBe(255);
  });
});
