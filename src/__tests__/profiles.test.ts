import { describe, expect, it } from 'vitest';
import { TUNNEL } from '../cfd/domain';
import { buildModel, DEFAULT_PARAMS, MIN_CLEARANCE, PROFILES, type AeroParams, type ProfileId } from '../geometry/profiles';
import { bounds, signedArea, type Vec } from '../geometry/vec';

const CARS: ProfileId[] = ['coupe', 'gt3', 'formula', 'prototype'];
const build = (id: ProfileId, change: Partial<AeroParams> = {}) =>
  buildModel(id, { ...DEFAULT_PARAMS, ...PROFILES.find((p) => p.id === id)?.defaults, ...change });
const flap = (id: ProfileId, change: Partial<AeroParams>) => build(id, change).parts.at(-1)!.poly;
const height = (poly: Vec[]) => bounds(poly).maxY - bounds(poly).minY;
const lowest = (id: ProfileId, change: Partial<AeroParams>) =>
  Math.min(...build(id, change).parts.map((p) => bounds(p.poly).minY));

describe.each(CARS)('%s', (id) => {
  it('stays inside the tunnel and off the belt at every extreme', () => {
    for (const rideHeight of [-20, 60])
      for (const pitch of [-3, 3])
        for (const diffuser of [0, 18])
          for (const wingAngle of [0, 35]) {
            for (const { poly } of build(id, { rideHeight, pitch, diffuser, wingAngle, splitter: 150 }).parts) {
              const b = bounds(poly);
              expect(b.minX).toBeGreaterThan(0.5);
              expect(b.maxX).toBeLessThan(TUNNEL.width - 1);
              expect(b.minY).toBeGreaterThanOrEqual(MIN_CLEARANCE - 1e-9);
              expect(b.maxY).toBeLessThan(TUNNEL.height / 2);
              expect(Math.abs(signedArea(poly))).toBeGreaterThan(1e-4);
            }
          }
  });

  it('steepens the flap with the wing slider and flattens it with DRS', () => {
    const low = height(flap(id, { wingAngle: 5 }));
    const high = height(flap(id, { wingAngle: 30 }));
    const open = height(flap(id, { wingAngle: 30, drs: true }));
    expect(high).toBeGreaterThan(low * 1.5);
    expect(open).toBeLessThan(high * 0.5);
  });

  it('moves the body with ride height but leaves the wheels on the belt', () => {
    expect(lowest(id, { rideHeight: 40 }) - lowest(id, { rideHeight: 0 })).toBeCloseTo(0.04, 6);
    for (const w of build(id, { rideHeight: 40 }).wheels) expect(w.y).toBe(w.r);
  });

  it('drops the nose at negative pitch', () => {
    const nose = (pitch: number) => build(id, { pitch, rideHeight: 60 }).parts[0].poly.reduce((a, p) => (p.x < a.x ? p : a)).y;
    expect(nose(-1)).toBeLessThan(nose(0));
    expect(nose(1)).toBeGreaterThan(nose(0));
  });
});

it('reports when the floor limit holds the car up', () => {
  expect(build('coupe').floorStrike).toBe(false);
  expect(build('coupe', { rideHeight: -20, pitch: -3 }).floorStrike).toBe(true);
});

it('lengthens the splitter and raises the diffuser exit', () => {
  const splitter = (mm: number) => bounds(build('gt3', { splitter: mm }).parts[1].poly).minX;
  expect(splitter(0) - splitter(120)).toBeCloseTo(0.12, 6);
  const exit = (angle: number) => build('gt3', { diffuser: angle }).parts[0].poly.filter((p) => p.x > 6.1 && p.y < 0.5).reduce((a, p) => Math.max(a, p.y), 0);
  expect(exit(14)).toBeGreaterThan(exit(4) + 0.15);
});
