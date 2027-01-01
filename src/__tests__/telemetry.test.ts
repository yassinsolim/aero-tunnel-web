import { describe, expect, it } from 'vitest';
import { compareSetups, signed } from '../cfd/compare';
import { dynamicPressure } from '../cfd/domain';
import type { FlowForces } from '../cfd/surface';
import { ForceAverage, toTelemetry, type Telemetry } from '../cfd/telemetry';
import { buildModel, DEFAULT_PARAMS } from '../geometry/profiles';

const car = buildModel('gt3', DEFAULT_PARAMS);
const forces = (drag: number, lift: number, frontLoad: number | null = 0.8): FlowForces => ({ drag, lift, frontLoad, parts: [], separation: 0 });
const setup = (downforceKg: number, dragN: number, frontBalance: number | null = 40): Telemetry => ({
  cd: dragN / 4000, cl: -downforceKg / 400, dragN, downforceKg, efficiency: (downforceKg * 9.81) / dragN, frontBalance, separation: 0, parts: [],
});

describe('telemetry', () => {
  it('scales forces with the square of speed but not the coefficients', () => {
    const slow = toTelemetry(forces(0.9, -1.8), car, 100);
    const fast = toTelemetry(forces(0.9, -1.8), car, 200);
    expect(fast.dragN).toBeCloseTo(4 * slow.dragN, 6);
    expect(fast.downforceKg).toBeCloseTo(4 * slow.downforceKg, 6);
    expect(fast.cd).toBe(slow.cd);
    expect(fast.efficiency).toBeCloseTo(2, 10);
    expect(slow.dragN).toBeCloseTo(0.9 * dynamicPressure(100), 10);
  });

  it('stays finite with no drag at all', () => {
    const t = toTelemetry(forces(0, 0, null), car, 200);
    expect(Object.values(t).filter((x) => typeof x === 'number').every(Number.isFinite)).toBe(true);
  });

  it('ignores the start-up spike after a restart', () => {
    const a = new ForceAverage();
    expect(a.push(forces(50, -9), 0.5)).toBeNull();
    a.push(forces(50, -9), 0.5);
    expect(a.push(forces(1, -2), 0.02)?.drag).toBe(1);
    a.disturb(true);
    expect(a.push(forces(50, -9), 0.02)).toBeNull();
  });

  it('hides the axle balance when there is almost no downforce', () => {
    expect(toTelemetry(forces(1, -0.01), car, 200).frontBalance).toBeNull();
    expect(toTelemetry(forces(1, 1), car, 200).frontBalance).toBeNull();
  });

  it('averages out an oscillating wake and follows a real change', () => {
    const a = new ForceAverage();
    let out: FlowForces | null = null;
    for (let i = 0; i < 1800; i++) out = a.push(forces(1 + Math.sin(i * 0.3), -2), 1 / 60);
    expect(out!.drag).toBeCloseTo(1, 1);
    expect(toTelemetry(out!, car, 200).frontBalance).toBeCloseTo(40, 6);
    a.disturb();
    for (let i = 0; i < 300; i++) out = a.push(forces(3, -4, 2.4), 1 / 60);
    expect(out!.drag).toBeGreaterThan(2.7);
    expect(toTelemetry(out!, car, 200).frontBalance).toBeGreaterThan(55);
  });
});

describe('A/B comparison', () => {
  it('subtracts the baseline from the live setup', () => {
    const d = compareSetups(setup(200, 1500), setup(260, 1700, 36));
    expect(d.downforceKg).toBe(60);
    expect(d.dragN).toBe(200);
    expect(d.efficiency).toBeCloseTo((260 * 9.81) / 1700 - (200 * 9.81) / 1500, 12);
    expect(d.frontBalance).toBe(-4);
  });

  it('is zero against itself and has no balance delta without a balance', () => {
    const a = setup(200, 1500, null);
    expect(compareSetups(a, a)).toEqual({ downforceKg: 0, dragN: 0, efficiency: 0, cd: 0, cl: 0, frontBalance: null });
  });

  it('formats signs without a negative zero', () => {
    expect(signed(12.4)).toBe('+12');
    expect(signed(-12.6)).toBe('\u221213');
    expect(signed(-0.2)).toBe('0');
    expect(signed(0.034, 2)).toBe('+0.03');
  });
});
