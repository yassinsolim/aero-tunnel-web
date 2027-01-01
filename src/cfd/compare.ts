import type { Telemetry } from './telemetry';

export interface Delta {
  downforceKg: number;
  dragN: number;
  efficiency: number;
  cd: number;
  cl: number;
  /** Percentage points of front balance, or null when either side has none. */
  frontBalance: number | null;
}

/** Live setup minus baseline. */
export function compareSetups(baseline: Telemetry, live: Telemetry): Delta {
  return {
    downforceKg: live.downforceKg - baseline.downforceKg,
    dragN: live.dragN - baseline.dragN,
    efficiency: live.efficiency - baseline.efficiency,
    cd: live.cd - baseline.cd,
    cl: live.cl - baseline.cl,
    frontBalance:
      live.frontBalance === null || baseline.frontBalance === null ? null : live.frontBalance - baseline.frontBalance,
  };
}

/** Fixed decimals with an explicit sign, and never "-0.0". */
export function signed(value: number, digits = 0): string {
  const text = Math.abs(value).toFixed(digits);
  if (Number(text) === 0) return text;
  return (value > 0 ? '+' : '\u2212') + text;
}
