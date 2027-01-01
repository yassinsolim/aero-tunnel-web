import { describe, expect, it } from 'vitest';
import { camber, halfThickness, nacaCode, nacaSection, parseNaca4, placeAirfoil, placeWing } from '../geometry/naca';
import { bounds, signedArea, v } from '../geometry/vec';

describe('NACA 4-digit sections', () => {
  it('matches the published NACA 0012 ordinates', () => {
    // Abbott & von Doenhoff, y/c in percent. The closed trailing edge only differs near x = 1.
    for (const [x, y] of [[0.0125, 1.894], [0.05, 3.555], [0.1, 4.683], [0.3, 6.002], [0.5, 5.294], [0.7, 3.664]])
      expect(halfThickness(x, 0.12) * 100).toBeCloseTo(y, 1);
    expect(halfThickness(1, 0.12)).toBeCloseTo(0, 6);
  });

  it('puts the maximum camber where the second digit says', () => {
    const spec = parseNaca4('4412');
    expect(camber(0.4, spec).y).toBeCloseTo(0.04, 10);
    expect(camber(0.4, spec).slope).toBeCloseTo(0, 10);
    expect(camber(0, spec).y).toBe(0);
    expect(camber(1, spec).y).toBeCloseTo(0, 10);
  });

  it('round-trips designations and writes symmetric ones with two zeros', () => {
    expect(nacaCode(parseNaca4('2412'))).toBe('2412');
    expect(nacaCode({ m: 0, p: 0.4, t: 0.09 })).toBe('0009');
    expect(() => parseNaca4('24')).toThrow();
  });

  it('makes symmetric sections symmetric and cambered ones not', () => {
    const b = bounds(nacaSection(parseNaca4('0015')));
    expect(b.maxY).toBeCloseTo(-b.minY, 10);
    const c = bounds(nacaSection(parseNaca4('6409')));
    expect(c.maxY).toBeGreaterThan(-c.minY * 2);
  });

  it('pitches the nose up at positive angle of attack without changing the area', () => {
    const flat = placeAirfoil(parseNaca4('0012'), v(0, 0), 2, 0);
    const up = placeAirfoil(parseNaca4('0012'), v(0, 0), 2, 15);
    const nose = up.reduce((a, p) => (p.x < a.x ? p : a));
    const tail = up.reduce((a, p) => (p.x > a.x ? p : a));
    expect(nose.y).toBeGreaterThan(0.1);
    expect(tail.y).toBeLessThan(-0.3);
    expect(signedArea(up)).toBeCloseTo(signedArea(flat), 10);
  });

  it('turns wings the other way, trailing edge up', () => {
    const wing = placeWing(parseNaca4('6412'), v(1, 1), 0.3, 20);
    const tail = wing.reduce((a, p) => (p.x > a.x ? p : a));
    expect(tail.y).toBeCloseTo(1 + 0.3 * Math.sin((20 * Math.PI) / 180), 2);
  });
});
