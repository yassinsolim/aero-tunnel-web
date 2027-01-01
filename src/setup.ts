import { DEFAULT_PARAMS, profileInfo, PROFILES, SETUP_RANGES, type AeroParams, type ProfileId, type Range, type SetupKey } from './geometry/profiles';
import type { Naca4 } from './geometry/naca';
import { MODES, type ModeId } from './render/display';

export interface Air {
  wind: number;
  viscosity: number;
  confinement: number;
  iterations: number;
}

/** Everything a shared link restores. Painted shapes are not part of it. */
export interface Setup {
  profile: ProfileId;
  aero: AeroParams;
  air: Air;
  mode: ModeId;
  tracers: boolean;
}

export const DEFAULT_AIR: Air = { wind: 200, viscosity: 1, confinement: 0.05, iterations: 32 };

/** Viscosity is set and shared as a power of ten. */
export const AIR_RANGES: Record<keyof Air, Range> = {
  wind: { min: 50, max: 350, step: 5 },
  viscosity: { min: -1, max: 1.3, step: 0.05 },
  confinement: { min: 0, max: 0.3, step: 0.01 },
  iterations: { min: 20, max: 48, step: 2 },
};

/** Percent of chord. */
export const NACA_RANGES: Record<keyof Naca4, Range> = {
  m: { min: 0, max: 9, step: 1 },
  p: { min: 20, max: 70, step: 10 },
  t: { min: 6, max: 24, step: 1 },
};

const FLAG: Range = { min: 0, max: 1, step: 1 };

interface Field {
  range: Range;
  get(): number;
  set(value: number): void;
}

/** Names of the numbers in the code. Links in the wild depend on them, so they must never change. */
const CONTROL_NAMES: Record<SetupKey, string> = {
  wingAngle: 'wing',
  rideHeight: 'ride',
  pitch: 'pitch',
  diffuser: 'diff',
  splitter: 'split',
  aoa: 'aoa',
};

function fields(s: Setup): Record<string, Field> {
  const { aero, air } = s;
  const out: Record<string, Field> = {};
  for (const key of profileInfo(s.profile).controls)
    out[CONTROL_NAMES[key]] = { range: SETUP_RANGES[key], get: () => aero[key], set: (x) => (aero[key] = x) };
  if (profileInfo(s.profile).controls.includes('wingAngle'))
    out.drs = { range: FLAG, get: () => Number(aero.drs), set: (x) => (aero.drs = x === 1) };
  if (s.profile === 'fancar') out.skirts = { range: FLAG, get: () => Number(aero.skirts), set: (x) => (aero.skirts = x === 1) };
  if (s.profile === 'airfoil')
    for (const [name, key] of [['camber', 'm'], ['crest', 'p'], ['thick', 't']] as const)
      out[name] = { range: NACA_RANGES[key], get: () => aero.naca[key] * 100, set: (x) => (aero.naca[key] = x / 100) };
  out.wind = { range: AIR_RANGES.wind, get: () => air.wind, set: (x) => (air.wind = x) };
  out.visc = { range: AIR_RANGES.viscosity, get: () => Math.log10(air.viscosity), set: (x) => (air.viscosity = 10 ** x) };
  out.conf = { range: AIR_RANGES.confinement, get: () => air.confinement, set: (x) => (air.confinement = x) };
  out.iter = { range: AIR_RANGES.iterations, get: () => air.iterations, set: (x) => (air.iterations = x) };
  out.view = {
    range: { min: 1, max: MODES.length, step: 1 },
    get: () => MODES.findIndex((m) => m.id === s.mode) + 1,
    set: (x) => (s.mode = MODES[x - 1].id),
  };
  out.piv = { range: FLAG, get: () => Number(s.tracers), set: (x) => (s.tracers = x === 1) };
  return out;
}

/** What the sliders can show: on a step and inside the range. */
function snap(value: number, { min, max, step }: Range): number {
  const steps = Math.round((Math.min(max, Math.max(min, value)) - min) / step);
  return Number(Math.min(max, min + steps * step).toFixed(4));
}

/** For example `gt3_wing18_ride-5_..._wind200_view1_piv0`: no characters that links or CSV escape. */
export function encodeSetup(s: Setup): string {
  return [s.profile, ...Object.entries(fields(s)).map(([name, f]) => name + snap(f.get(), f.range))].join('_');
}

/** Reads a code; unknown or broken numbers keep their defaults. Null when the profile is unknown. */
export function decodeSetup(code: string): Setup | null {
  const [id, ...tokens] = code.split('_');
  const info = PROFILES.find((p) => p.id === id);
  if (!info) return null;
  const setup: Setup = {
    profile: info.id,
    aero: { ...DEFAULT_PARAMS, ...info.defaults, naca: { ...DEFAULT_PARAMS.naca } },
    air: { ...DEFAULT_AIR },
    mode: 'smoke',
    tracers: false,
  };
  const known = new Map(Object.entries(fields(setup)));
  for (const token of tokens) {
    const match = /^([a-z]+)(-?\d+(?:\.\d+)?)$/.exec(token);
    const field = match && known.get(match[1]);
    if (match && field) field.set(snap(Number(match[2]), field.range));
  }
  return setup;
}

/** The code in `#a=...`, or null when the hash holds no setup. */
export const setupFromHash = (hash: string): Setup | null => (hash.startsWith('#a=') ? decodeSetup(hash.slice(3)) : null);
export const setupHash = (s: Setup): string => `#a=${encodeSetup(s)}`;
