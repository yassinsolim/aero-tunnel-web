import { describe, expect, it } from 'vitest';
import { PolarSweep, peakEfficiency, polarCsv, SWEEP_POINTS, SWEEP_TRAVEL, sweepAngles } from '../cfd/polar';
import { moveTracer, releaseTracer, seedTracers, TRACER_STRIDE, TRACERS } from '../cfd/tracers';
import { makeGrid, QUALITY, TUNNEL } from '../cfd/domain';
import { buildModel, DEFAULT_PARAMS, profileInfo } from '../geometry/profiles';
import { rasterize } from '../geometry/raster';
import { DEFAULT_AIR, decodeSetup, encodeSetup, setupFromHash, setupHash, type Setup } from '../setup';
import type { Telemetry } from '../cfd/telemetry';

const fakeTelemetry = (cd: number, cl: number): Telemetry => ({
  cd,
  cl,
  dragN: cd * 500,
  downforceKg: -cl * 100,
  efficiency: -cl / cd,
  frontBalance: 46,
  separation: 0,
  parts: [],
});

describe('v2 polar sweep, tracers, setup links and new profiles', () => {
  it('sweeps evenly spaced angles, settles first and picks peak L/D', () => {
    const angles = sweepAngles(0, 35, SWEEP_POINTS);
    expect(angles).toHaveLength(SWEEP_POINTS);
    expect(angles[0]).toBe(0);
    expect(angles.at(-1)).toBe(35);

    const sweep = new PolarSweep(angles, (mean) => fakeTelemetry(mean.drag, mean.lift));
    expect(sweep.angle).toBe(0);
    for (let i = 0; i < angles.length; i++) {
      const a = sweep.angle!;
      // Settle + average travel
      const settle = i === 0 ? SWEEP_TRAVEL.first : SWEEP_TRAVEL.settle;
      expect(sweep.push({ drag: 0.4 + a * 0.01, lift: -(0.3 + Math.sin((a / 35) * Math.PI)), frontLoad: 0.45, parts: [], separation: 0 }, settle)).toBe(false);
      expect(sweep.push({ drag: 0.4 + a * 0.01, lift: -(0.3 + Math.sin((a / 35) * Math.PI)), frontLoad: 0.45, parts: [], separation: 0 }, SWEEP_TRAVEL.average + 0.1)).toBe(true);
    }
    expect(sweep.angle).toBeNull();
    expect(sweep.points).toHaveLength(SWEEP_POINTS);
    const peak = peakEfficiency(sweep.points)!;
    expect(peak.angle).toBeGreaterThan(0);
    expect(peak.angle).toBeLessThan(35);

    const csv = polarCsv({ profile: 'gt3', setup: 'gt3_wing18', wind: 200, key: 'wingAngle', points: sweep.points });
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(SWEEP_POINTS + 1);
    expect(lines[0]).toContain('angle_deg,cd,cl');
    expect(lines.filter((l) => l.includes(',1,gt3_wing18'))).toHaveLength(1);
  });

  it('seeds and advects PIV tracers safely within tunnel bounds', () => {
    let s = 1;
    const rand = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    const cloud = seedTracers(rand, 64);
    expect(cloud.length).toBe(64 * TRACER_STRIDE);
    for (let i = 0; i < 64; i++) {
      expect(cloud[i * 4]).toBeGreaterThanOrEqual(0);
      expect(cloud[i * 4]).toBeLessThanOrEqual(TUNNEL.width);
      expect(cloud[i * 4 + 1]).toBeGreaterThanOrEqual(0);
      expect(cloud[i * 4 + 1]).toBeLessThanOrEqual(TUNNEL.height);
    }
    const t = releaseTracer(() => 0.5);
    const next = moveTracer(t, () => ({ x: 1, y: 0 }), () => false, 0.2, 0.016);
    expect(next).not.toBeNull();
    expect(next!.x).toBeCloseTo(t.x + 0.2, 5);
    // Solid hit or expiry returns null
    expect(moveTracer(t, () => ({ x: 1, y: 0 }), () => true, 0.2, 0.016)).toBeNull();
    expect(moveTracer({ ...t, age: t.life }, () => ({ x: 1, y: 0 }), () => false, 0.1, 0.05)).toBeNull();
    expect(TRACERS.count).toBeGreaterThanOrEqual(8000);
  });

  it('encodes and decodes setup URL hashes cleanly and rejects unknown profiles', () => {
    const original: Setup = {
      profile: 'fancar',
      aero: { ...DEFAULT_PARAMS, ...profileInfo('fancar').defaults, rideHeight: -10, skirts: true, drs: false },
      air: { ...DEFAULT_AIR, wind: 260 },
      mode: 'pressure',
      tracers: true,
    };
    const hash = setupHash(original);
    expect(hash.startsWith('#a=fancar_')).toBe(true);
    const parsed = setupFromHash(hash)!;
    expect(parsed).not.toBeNull();
    expect(parsed.profile).toBe('fancar');
    expect(parsed.aero.rideHeight).toBe(-10);
    expect(parsed.aero.skirts).toBe(true);
    expect(parsed.air.wind).toBe(260);
    expect(parsed.mode).toBe('pressure');
    expect(parsed.tracers).toBe(true);
    expect(decodeSetup('nope_wind200')).toBeNull();
    expect(encodeSetup(parsed)).toBe(encodeSetup(original));
  });

  it('rasterizes fancar and truck profiles cleanly without empty masks', () => {
    const grid = makeGrid(QUALITY.low);
    for (const id of ['fancar', 'truck'] as const) {
      const info = profileInfo(id);
      const model = buildModel(id, { ...DEFAULT_PARAMS, ...info.defaults });
      expect(model.parts.length).toBeGreaterThan(0);
      const mask = rasterize(model, grid, undefined);
      let solid = 0;
      for (let i = 0; i < mask.solid.length; i++) if (mask.solid[i] > 0) solid++;
      expect(solid).toBeGreaterThan(100);
    }
  });
});
