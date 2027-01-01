import type { Model } from '../geometry/profiles';
import { dynamicPressure, GRAVITY } from './domain';
import type { FlowForces } from './surface';

export interface Telemetry {
  cd: number;
  /** Positive is up. */
  cl: number;
  dragN: number;
  downforceKg: number;
  /** Downforce over drag for cars, lift over drag for the airfoil. */
  efficiency: number;
  /** Front axle share of the downforce in percent, null when there is too little to share. */
  frontBalance: number | null;
  separation: number;
  parts: FlowForces['parts'];
}

/** Downforce coefficient below which the axle ratio blows up and says nothing. */
const MIN_BALANCE_CL = 0.25;

/** |L/D| is capped: with no drag to divide by, a larger number means nothing. */
const MAX_EFFICIENCY = 99;

export function toTelemetry(f: FlowForces, model: Model, windKmh: number): Telemetry {
  const q = dynamicPressure(windKmh);
  const wanted = model.profile === 'airfoil' ? f.lift : -f.lift;
  const ratio = Math.abs(f.drag) > 1e-4 ? wanted / f.drag : 0;
  return {
    cd: f.drag / model.refArea,
    cl: f.lift / model.refArea,
    dragN: f.drag * q,
    downforceKg: (-f.lift * q) / GRAVITY,
    efficiency: Math.min(MAX_EFFICIENCY, Math.max(-MAX_EFFICIENCY, ratio)),
    frontBalance: f.frontLoad !== null && -f.lift > MIN_BALANCE_CL * model.refArea ? (100 * f.frontLoad) / -f.lift : null,
    separation: f.separation,
    parts: f.parts,
  };
}

/** Seconds ignored after a restart: air that starts from rest against the car pushes with a huge spike. */
const WARMUP = 0.6;

/**
 * Running mean of an unsteady wake. The window grows with the time since the setup last changed,
 * so a change shows at once and a settled setup reads steadily.
 */
export class ForceAverage {
  private mean: FlowForces | null = null;
  private age = 0;
  private warmup = WARMUP;

  /** `hard` forgets the old forces: for a new shape rather than a tweak. */
  disturb(hard = false): void {
    this.age = 0;
    if (!hard) return;
    this.mean = null;
    this.warmup = WARMUP;
  }

  /** Seconds of simulated time since the last change. */
  get settledFor(): number {
    return this.age;
  }

  /** Null while the flow is still starting up. */
  push(f: FlowForces, dt: number): FlowForces | null {
    if (this.warmup > 0) {
      this.warmup -= dt;
      return null;
    }
    this.age += dt;
    if (!this.mean || this.mean.parts.length !== f.parts.length) {
      this.mean = { ...f, parts: f.parts.map((p) => ({ ...p })) };
      return this.mean;
    }
    const window = Math.min(10, Math.max(0.35, this.age * 0.6));
    const k = 1 - Math.exp(-dt / window);
    const m = this.mean;
    m.drag += k * (f.drag - m.drag);
    m.lift += k * (f.lift - m.lift);
    m.separation += k * (f.separation - m.separation);
    m.parts.forEach((p, i) => {
      p.drag += k * (f.parts[i].drag - p.drag);
      p.lift += k * (f.parts[i].lift - p.lift);
    });
    // Average axle load, not the percentage: the ratio is not linear.
    m.frontLoad = f.frontLoad === null || m.frontLoad === null ? f.frontLoad : m.frontLoad + k * (f.frontLoad - m.frontLoad);
    return m;
  }
}
