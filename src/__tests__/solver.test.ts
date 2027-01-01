import { describe, expect, it } from 'vitest';
import { CpuFluid } from '../cfd/cpuSolver';
import { flowParams, makeGrid } from '../cfd/domain';
import { buildSurface, integrateSurface, type SurfaceList } from '../cfd/surface';
import { toTelemetry, type Telemetry } from '../cfd/telemetry';
import { buildModel, DEFAULT_PARAMS, PROFILES, type AeroParams, type Model, type ProfileId } from '../geometry/profiles';
import { rasterize, type Mask } from '../geometry/raster';

const AIR = { wind: 200, viscosity: 1, confinement: 0.05, iterations: 24 };

interface Run {
  fluid: CpuFluid;
  mean: Telemetry;
  model: Model;
  mask: Mask;
}

/** Runs the reference solver and averages the forces over the last half. */
function run(id: ProfileId, change: Partial<AeroParams> = {}, { rows = 96, steps = 700 } = {}): Run {
  const grid = makeGrid(rows);
  const model = buildModel(id, { ...DEFAULT_PARAMS, ...PROFILES.find((p) => p.id === id)?.defaults, ...change });
  const mask = rasterize(model, grid);
  const list = buildSurface(mask);
  const fluid = new CpuFluid(grid);
  fluid.setObstacle(mask, model.wheels);
  const params = flowParams(grid, AIR);
  let drag = 0;
  let lift = 0;
  let count = 0;
  for (let i = 0; i < steps; i++) {
    fluid.step(params);
    if (i < steps / 2) continue;
    const f = integrateSurface(list, fluid.sampleSurface(list), model, mask, params.nu);
    drag += f.drag;
    lift += f.lift;
    count++;
  }
  const mean = toTelemetry({ drag: drag / count, lift: lift / count, frontLoad: null, parts: [], separation: 0 }, model, AIR.wind);
  return { fluid, mean, model, mask };
}

const peak = (a: Float32Array) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);

describe('reference solver', () => {
  it('leaves an empty tunnel alone', () => {
    const grid = makeGrid(48);
    const fluid = new CpuFluid(grid);
    for (let i = 0; i < 50; i++) fluid.step(flowParams(grid, AIR));
    expect(Math.max(...fluid.u.map((u) => Math.abs(u - 1)))).toBeLessThan(1e-4);
    expect(peak(fluid.v)).toBeLessThan(1e-4);
    expect(peak(fluid.pressure)).toBeLessThan(1e-4);
  });

  it('projects to nearly divergence-free flow with no flow through walls', () => {
    const { fluid, mask } = run('airfoil', { aoa: 8 }, { steps: 300 });
    const { width, height } = fluid.grid;
    fluid.computeDivergence();
    const rms = Math.sqrt(fluid.divergence.reduce((a, d) => a + d * d, 0) / fluid.divergence.length);
    expect(rms).toBeLessThan(2e-3);
    for (let j = 1; j < height; j++)
      for (let i = 1; i < width; i++) {
        const k = j * width + i;
        if (mask.solid[k] || mask.solid[k - 1]) expect(fluid.u[k]).toBe(0);
        if (mask.solid[k] || mask.solid[k - width]) expect(fluid.v[k]).toBe(0);
      }
  });

  it('builds a stagnation point near Cp = 1 on the nose', () => {
    const { fluid, mask } = run('airfoil', { aoa: 0 }, { steps: 400 });
    const list = buildSurface(mask);
    const s = fluid.sampleSurface(list);
    let cp = -Infinity;
    for (let n = 0; n < list.count; n++) cp = Math.max(cp, 2 * s[n * 4]);
    expect(cp).toBeGreaterThan(0.6);
    expect(cp).toBeLessThan(1.4);
  });

  it('lifts with angle of attack', () => {
    // 64 cells of chord: coarser grids separate at the nose and lose most of the lift.
    const fine = { rows: 144, steps: 500 };
    const down = run('airfoil', { aoa: -8 }, fine).mean;
    const up = run('airfoil', { aoa: 8 }, fine).mean;
    expect(up.cl).toBeGreaterThan(0.3);
    expect(down.cl).toBeLessThan(up.cl - 0.5);
    expect(up.cd).toBeGreaterThan(0);
  }, 180_000);

  it('gives more downforce and drag for more wing, and less of both with DRS open', () => {
    const low = run('gt3', { wingAngle: 2 }).mean;
    const high = run('gt3', { wingAngle: 30 }).mean;
    const open = run('gt3', { wingAngle: 30, drs: true }).mean;
    expect(high.downforceKg).toBeGreaterThan(low.downforceKg);
    expect(high.dragN).toBeGreaterThan(low.dragN);
    expect(open.downforceKg).toBeLessThan(high.downforceKg);
    expect(open.dragN).toBeLessThan(high.dragN);
  });

  it.each(['coupe', 'formula', 'prototype'] as const)('keeps %s finite and believable at the setup extremes', (id) => {
    const { mean, fluid } = run(id, { rideHeight: -20, pitch: -3, wingAngle: 35, diffuser: 18 }, { steps: 300 });
    for (const value of [mean.cd, mean.cl, mean.dragN, mean.downforceKg, mean.efficiency]) expect(Number.isFinite(value)).toBe(true);
    expect(mean.cd).toBeGreaterThan(0.05);
    expect(mean.cd).toBeLessThan(3);
    expect(peak(fluid.u)).toBeLessThan(6);
  });
});

describe('surface integration', () => {
  const grid = makeGrid(144);
  const model = buildModel('airfoil', { ...DEFAULT_PARAMS, aoa: 0, naca: { m: 0, p: 0.4, t: 0.2 } });
  const mask = rasterize(model, grid);
  const list = buildSurface(mask);
  const fill = (l: SurfaceList, p: (x: number, y: number) => number) => {
    const s = new Float32Array(l.count * 4);
    for (let n = 0; n < l.count; n++) s.set([p((l.data[n * 4] + 0.5) * grid.h, (l.data[n * 4 + 1] + 0.5) * grid.h), 0, 0, 1], n * 4);
    return s;
  };

  it('gets no force from uniform pressure', () => {
    const f = integrateSurface(list, fill(list, () => 0.7), model, mask, 0);
    expect(f.drag).toBeCloseTo(0, 6);
    expect(f.lift).toBeCloseTo(0, 6);
  });

  it('recovers buoyancy from a linear pressure field', () => {
    // Gauss: the force of p = -y is the area, doubled because Cp = 2p. Faces sit half a cell out.
    const f = integrateSurface(list, fill(list, (_, y) => -y), model, mask, 0);
    const area = mask.solid.reduce((a, c) => a + (c ? 1 : 0), 0) * grid.h ** 2;
    const width = mask.solid.reduce((a, c, k) => a + (c && !mask.solid[k - grid.width] ? 1 : 0), 0) * grid.h;
    expect(f.lift).toBeCloseTo(2 * (area + width * grid.h), 4);
    expect(f.drag).toBeCloseTo(0, 6);
  });
});
