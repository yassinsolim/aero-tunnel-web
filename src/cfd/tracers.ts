import type { Vec } from '../geometry/vec';
import { TUNNEL } from './domain';

/** Micro-particles of the PIV overlay. */
export const TRACERS = {
  count: 9216,
  /** Share released low in the tunnel, where the car is, and the height of that layer in metres. */
  nearShare: 0.6,
  nearHeight: 2.2,
  /** Seconds: shortest life and the spread on top. Short lives keep wakes as full as the free stream. */
  life: { min: 0.8, spread: 1.6 },
} as const;

/** Floats per tracer: x and y in metres, age and life in seconds. */
export const TRACER_STRIDE = 4;

export interface Tracer extends Vec {
  age: number;
  life: number;
}

export function releaseTracer(random: () => number): Tracer {
  const height = random() < TRACERS.nearShare ? TRACERS.nearHeight : TUNNEL.height;
  return { x: random() * TUNNEL.width, y: random() * height, age: 0, life: TRACERS.life.min + TRACERS.life.spread * random() };
}

/** The first cloud, with mixed ages so that it does not blink out all at once. */
export function seedTracers(random: () => number, count: number = TRACERS.count): Float32Array {
  const out = new Float32Array(count * TRACER_STRIDE);
  for (let n = 0; n < count; n++) {
    const t = releaseTracer(random);
    out.set([t.x, t.y, t.life * random(), t.life], n * TRACER_STRIDE);
  }
  return out;
}

/**
 * Reference for the tracer step shader: a midpoint step of `travel` metres at free-stream speed.
 * Returns null when the tracer is spent, left the tunnel or hit a solid, and must be released again.
 */
export function moveTracer(t: Tracer, flow: (at: Vec) => Vec, solid: (at: Vec) => boolean, travel: number, tick: number): Tracer | null {
  const a = flow(t);
  const b = flow({ x: t.x + 0.5 * travel * a.x, y: t.y + 0.5 * travel * a.y });
  const x = t.x + travel * b.x;
  const y = t.y + travel * b.y;
  const age = t.age + tick;
  if (age > t.life || x < 0 || y < 0 || x >= TUNNEL.width || y >= TUNNEL.height || solid({ x, y })) return null;
  return { x, y, age, life: t.life };
}
