import { DEG, rotate, v, type Vec } from './vec';

export interface Naca4 {
  /** Maximum camber as a fraction of chord (first digit / 100). */
  m: number;
  /** Position of maximum camber as a fraction of chord (second digit / 10). */
  p: number;
  /** Maximum thickness as a fraction of chord (last two digits / 100). */
  t: number;
}

export function parseNaca4(code: string): Naca4 {
  if (!/^\d{4}$/.test(code)) throw new Error(`Not a NACA 4-digit code: ${code}`);
  return { m: +code[0] / 100, p: +code[1] / 10, t: +code.slice(2) / 100 };
}

export function nacaCode({ m, p, t }: Naca4): string {
  const camber = Math.round(m * 100);
  return `${camber}${camber ? Math.round(p * 10) : 0}${String(Math.round(t * 100)).padStart(2, '0')}`;
}

/** Half thickness at x in [0,1]. The -0.1036 term closes the trailing edge. */
export function halfThickness(x: number, t: number): number {
  return 5 * t * (0.2969 * Math.sqrt(x) + x * (-0.126 + x * (-0.3516 + x * (0.2843 - 0.1036 * x))));
}

/** Camber line height and slope at x in [0,1]. */
export function camber(x: number, { m, p }: Naca4): { y: number; slope: number } {
  if (m === 0 || p <= 0 || p >= 1) return { y: 0, slope: 0 };
  const k = x < p ? m / (p * p) : m / ((1 - p) * (1 - p));
  const y = x < p ? k * (2 * p * x - x * x) : k * (1 - 2 * p + 2 * p * x - x * x);
  return { y, slope: 2 * k * (p - x) };
}

/**
 * Unit-chord section, leading edge at the origin: along the upper surface from the trailing edge
 * to the leading edge, then back along the lower one. Counter-clockwise, without a repeated point.
 */
export function nacaSection(spec: Naca4, perSide = 32): Vec[] {
  const upper: Vec[] = [];
  const lower: Vec[] = [];
  for (let i = 0; i <= perSide; i++) {
    // Cosine spacing packs points where the nose curvature is.
    const x = 0.5 * (1 - Math.cos((Math.PI * i) / perSide));
    const yt = halfThickness(x, spec.t);
    const { y, slope } = camber(x, spec);
    const theta = Math.atan(slope);
    upper.push(v(x - yt * Math.sin(theta), y + yt * Math.cos(theta)));
    lower.push(v(x + yt * Math.sin(theta), y - yt * Math.cos(theta)));
  }
  return [...upper.reverse(), ...lower.slice(1, -1)];
}

/** Lifting section at an angle of attack (degrees, nose up positive), turned about quarter chord. */
export function placeAirfoil(spec: Naca4, quarterChord: Vec, chord: number, aoa: number): Vec[] {
  return nacaSection(spec).map((p) =>
    rotate(
      v(quarterChord.x + (p.x - 0.25) * chord, quarterChord.y + p.y * chord),
      quarterChord,
      -aoa * DEG,
    ),
  );
}

/** Downforce section: mirrored camber, turned about its leading edge so the trailing edge rises. */
export function placeWing(spec: Naca4, leadingEdge: Vec, chord: number, angle: number): Vec[] {
  return nacaSection(spec, 14)
    .map((p) =>
      rotate(v(leadingEdge.x + p.x * chord, leadingEdge.y - p.y * chord), leadingEdge, angle * DEG),
    )
    .reverse();
}
