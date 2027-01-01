import type { ProfileId, SetupKey } from '../geometry/profiles';
import type { FlowForces } from './surface';
import type { Telemetry } from './telemetry';

export interface PolarPoint {
  /** Degrees of the swept control. */
  angle: number;
  telemetry: Telemetry;
}

export interface SweepRange {
  key: Extract<SetupKey, 'wingAngle' | 'aoa'>;
  label: string;
  from: number;
  to: number;
}

export const SWEEPS: readonly SweepRange[] = [
  { key: 'wingAngle', label: 'Rear wing angle', from: 0, to: 35 },
  { key: 'aoa', label: 'Angle of attack', from: -10, to: 25 },
];

export const SWEEP_POINTS = 8;

/**
 * Metres of air per point, so that slow wind gets the time it needs. The first point starts from
 * whatever the tunnel held before and waits for a whole new car length of air.
 */
export const SWEEP_TRAVEL = { first: 8, settle: 3.5, average: 5 } as const;

/** Evenly spaced angles, both ends included. */
export const sweepAngles = (from: number, to: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => from + ((to - from) * i) / (count - 1));

/** Steps through the angles: let the flow settle, average the forces, next angle. */
export class PolarSweep {
  readonly points: PolarPoint[] = [];
  /** The flow starts from rest or from another setup, not from the previous angle. */
  private cold = true;
  private travelled = 0;
  private weight = 0;
  private drag = 0;
  private lift = 0;
  private frontLoad: number | null = 0;

  constructor(readonly angles: readonly number[], private readonly read: (mean: FlowForces) => Telemetry) {}

  /** The angle to test now, or null when the sweep is over. */
  get angle(): number | null {
    return this.angles[this.points.length] ?? null;
  }

  get progress(): number {
    const here = this.travelled / (this.settle + SWEEP_TRAVEL.average);
    return Math.min(1, (this.points.length + Math.min(1, here)) / this.angles.length);
  }

  private get settle(): number {
    return this.cold ? SWEEP_TRAVEL.first : SWEEP_TRAVEL.settle;
  }

  /** Forces that held while the air moved `travel` metres. True when that finished the current angle. */
  push(f: FlowForces, travel: number): boolean {
    if (this.angle === null) return false;
    this.travelled += travel;
    if (this.travelled <= this.settle) return false;
    this.weight += travel;
    this.drag += f.drag * travel;
    this.lift += f.lift * travel;
    this.frontLoad = f.frontLoad === null || this.frontLoad === null ? null : this.frontLoad + f.frontLoad * travel;
    if (this.travelled < this.settle + SWEEP_TRAVEL.average) return false;
    const point = this.partial;
    if (point) this.points.push(point);
    this.clear();
    this.cold = false;
    return true;
  }

  /** The current angle's average so far, or null while it settles. */
  get partial(): PolarPoint | null {
    if (this.angle === null || !this.weight) return null;
    const mean: FlowForces = {
      drag: this.drag / this.weight,
      lift: this.lift / this.weight,
      frontLoad: this.frontLoad === null ? null : this.frontLoad / this.weight,
      parts: [],
      separation: 0,
    };
    return { angle: this.angle, telemetry: this.read(mean) };
  }

  /** Forgets the current angle's readings: for a flow that had to be restarted. */
  restartPoint(): void {
    this.clear();
    this.cold = true;
  }

  private clear(): void {
    this.travelled = this.weight = this.drag = this.lift = 0;
    this.frontLoad = 0;
  }
}

/** The measured point with the best L/D. */
export function peakEfficiency(points: readonly PolarPoint[]): PolarPoint | null {
  let best: PolarPoint | null = null;
  for (const p of points) if (!best || p.telemetry.efficiency > best.telemetry.efficiency) best = p;
  return best;
}

export interface PolarResult {
  profile: ProfileId;
  /** Setup code of the shared link, see setup.ts. The swept angle in it is the one before the sweep. */
  setup: string;
  wind: number;
  key: SweepRange['key'];
  points: readonly PolarPoint[];
}

const COLUMNS = ['profile', 'wind_kmh', 'swept', 'angle_deg', 'cd', 'cl', 'drag_n', 'downforce_kg', 'l_over_d', 'front_balance_pct', 'peak', 'setup'];

/** One row per angle. CL is positive up; L/D counts downforce for cars and lift for the airfoil. */
export function polarCsv(r: PolarResult): string {
  const peak = peakEfficiency(r.points);
  const rows = r.points.map(({ angle, telemetry: t }, i) => [
    r.profile, r.wind, r.key, angle, t.cd.toFixed(4), t.cl.toFixed(4), t.dragN.toFixed(1), t.downforceKg.toFixed(1),
    t.efficiency.toFixed(3), t.frontBalance === null ? '' : t.frontBalance.toFixed(1), r.points[i] === peak ? 1 : 0, r.setup,
  ]);
  return [COLUMNS, ...rows].map((row) => row.join(',')).join('\r\n') + '\r\n';
}
