/** The test section in metres. Air enters at x = 0; the belt is y = 0. */
export const TUNNEL = { width: 9.6, height: 3.6 } as const;

export interface Grid {
  width: number;
  height: number;
  /** Cell size in metres. */
  h: number;
}

/** Every grid keeps the tunnel's 8:3 shape, so cells are square. */
export function makeGrid(height: number): Grid {
  return { width: (height * 8) / 3, height, h: TUNNEL.height / height };
}

export const QUALITY = { low: 144, medium: 216, high: 288, ultra: 384 } as const;
export type Quality = keyof typeof QUALITY;

/** Simulated at 60 Hz with this many solver steps each. */
export const SUBSTEPS = 2;

export const AIR_DENSITY = 1.225;
export const GRAVITY = 9.81;
/** Length that the Reynolds number refers to. */
export const REFERENCE_LENGTH = 4.6;
/** Resolved Reynolds number at 200 km/h and viscosity x1. A road car's real one is near 1.6e7. */
const BASE_REYNOLDS = 40_000;

export const dynamicPressure = (kmh: number): number => 0.5 * AIR_DENSITY * (kmh / 3.6) ** 2;

export const reynolds = (kmh: number, viscosity: number): number =>
  (BASE_REYNOLDS * (kmh / 200)) / viscosity;

/** Metres the free stream moves in one solver step: faster wind is visibly faster smoke. */
export const stepLength = (kmh: number): number => 0.008 + 0.014 * ((kmh - 50) / 300);

export interface FlowParams {
  /** Cells the free stream crosses per step. */
  courant: number;
  /** Kinematic viscosity over free-stream speed, in cells. */
  nu: number;
  confinement: number;
  iterations: number;
}

export function flowParams(
  grid: Grid,
  s: { wind: number; viscosity: number; confinement: number; iterations: number },
): FlowParams {
  return {
    courant: stepLength(s.wind) / grid.h,
    nu: REFERENCE_LENGTH / grid.h / reynolds(s.wind, s.viscosity),
    confinement: s.confinement,
    iterations: s.iterations,
  };
}
