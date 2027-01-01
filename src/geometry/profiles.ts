import { bounds, DEG, rotate, spline, v, type Vec } from './vec';
import { nacaCode, placeAirfoil, placeWing, type Naca4 } from './naca';

export type ProfileId = 'coupe' | 'gt3' | 'formula' | 'prototype' | 'airfoil' | 'sculpt' | 'fancar' | 'truck';
export type PartName =
  | 'Body'
  | 'Undertray'
  | 'Skirts'
  | 'Splitter'
  | 'Dive plane'
  | 'Front wing'
  | 'Rear wing'
  | 'Beam wing'
  | 'Airfoil'
  | 'Sculpture'
  | 'Add-on';

export interface AeroParams {
  wingAngle: number;
  drs: boolean;
  /** Millimetres from the profile's design ride height. */
  rideHeight: number;
  /** Degrees, nose up positive. */
  pitch: number;
  /** Millimetres of splitter ahead of the nose. */
  splitter: number;
  /** Degrees. */
  diffuser: number;
  aoa: number;
  naca: Naca4;
  /** Fan car only: skirts down on the belt. */
  skirts: boolean;
}

/**
 * One solid section of the centreline slice. The solver is two dimensional, so each part's force
 * per metre is turned into a force by its span and a relief factor for the air that, on a real
 * car, escapes round the sides.
 */
export interface Part {
  name: PartName;
  poly: Vec[];
  span: number;
  reliefDrag: number;
  reliefLift: number;
}

export interface Wheel {
  x: number;
  y: number;
  r: number;
}

/** Porous disc across a duct that drives the air towards (vx, vy), in fractions of the free stream. */
export interface Fan {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
}

/** Drawing only: never part of the obstacle. */
export interface Detail {
  kind: 'glass' | 'line' | 'panel' | 'light' | 'mount' | 'endplate' | 'helmet' | 'halo';
  points: Vec[];
}

export interface Model {
  profile: ProfileId;
  parts: Part[];
  wheels: Wheel[];
  fan: Fan | null;
  /** Index of the part whose shape is the painted field, or null. */
  painted: number | null;
  details: Detail[];
  /** Reference area for the coefficients, m2. */
  refArea: number;
  /** Front and rear axle x, or null when balance has no meaning. */
  axles: [number, number] | null;
  /** True when the floor was held off the belt. */
  floorStrike: boolean;
  /** NACA designation for the airfoil lab. */
  label: string;
}

export type SetupKey = 'wingAngle' | 'rideHeight' | 'pitch' | 'diffuser' | 'splitter' | 'aoa';

export interface Range {
  min: number;
  max: number;
  step: number;
}

export const SETUP_RANGES: Record<SetupKey, Range> = {
  wingAngle: { min: 0, max: 35, step: 0.5 },
  rideHeight: { min: -20, max: 60, step: 1 },
  pitch: { min: -3, max: 3, step: 0.1 },
  diffuser: { min: 0, max: 18, step: 0.5 },
  splitter: { min: 0, max: 150, step: 5 },
  aoa: { min: -15, max: 25, step: 0.5 },
};

export interface ProfileInfo {
  id: ProfileId;
  name: string;
  note: string;
  defaults: Partial<AeroParams>;
  /** Setup sliders that act on this profile. */
  controls: readonly SetupKey[];
}

export const PROFILES: readonly ProfileInfo[] = [
  {
    id: 'coupe',
    name: 'GT Sport Coupe',
    note: 'Fastback road car, swan-neck wing',
    defaults: { wingAngle: 12, splitter: 50, diffuser: 9 },
    controls: ['wingAngle', 'rideHeight', 'pitch', 'diffuser', 'splitter'],
  },
  {
    id: 'gt3',
    name: 'Track GT3 Aero',
    note: 'Dive planes, big wing, Venturi floor',
    defaults: { wingAngle: 18, splitter: 110, diffuser: 12 },
    controls: ['wingAngle', 'rideHeight', 'pitch', 'diffuser', 'splitter'],
  },
  {
    id: 'formula',
    name: 'Formula Open-Wheel',
    note: 'Three-element front wing, beam wing, DRS',
    defaults: { wingAngle: 20, splitter: 0, diffuser: 13 },
    controls: ['wingAngle', 'rideHeight', 'pitch', 'diffuser'],
  },
  {
    id: 'prototype',
    name: 'Hypercar Prototype',
    note: 'Teardrop canopy, deep Venturi tunnels',
    defaults: { wingAngle: 9, splitter: 60, diffuser: 13 },
    controls: ['wingAngle', 'rideHeight', 'pitch', 'diffuser', 'splitter'],
  },
  {
    id: 'airfoil',
    name: 'NACA Airfoil Lab',
    note: 'Any 4-digit section, angle of attack to stall',
    defaults: { aoa: 6 },
    controls: ['aoa'],
  },
  {
    id: 'sculpt',
    name: 'Freehand Sculpt',
    note: 'Paint your own obstacle in the tunnel',
    defaults: {},
    controls: [],
  },
  {
    id: 'fancar',
    name: 'Fan Car Prototype',
    note: 'A fan empties the underfloor, active skirts seal it',
    defaults: { wingAngle: 10, splitter: 40, diffuser: 12 },
    controls: ['wingAngle', 'rideHeight', 'pitch', 'diffuser', 'splitter'],
  },
  {
    id: 'truck',
    name: 'Angular Cyber Truck',
    note: 'Flat-panel bluff body: paint a spoiler or tailgate cap on it',
    defaults: {},
    controls: ['rideHeight', 'pitch'],
  },
];

export function profileInfo(id: ProfileId): ProfileInfo {
  const info = PROFILES.find((p) => p.id === id);
  if (!info) throw new Error(`Unknown profile ${id}`);
  return info;
}

export const DEFAULT_PARAMS: AeroParams = {
  wingAngle: 12,
  drs: false,
  rideHeight: 0,
  pitch: 0,
  splitter: 50,
  diffuser: 10,
  aoa: 6,
  naca: { m: 0.02, p: 0.4, t: 0.12 },
  skirts: true,
};

/** Tunnel x of every car's nose. */
const CAR_X = 1.75;
/** The floor never gets closer to the belt than this: two cells of the finest common grid. */
export const MIN_CLEARANCE = 0.025;

interface RearWing {
  at: Vec;
  chord: number;
  flapChord: number;
  span: number;
}

interface CarSpec {
  length: number;
  width: number;
  refArea: number;
  axles: [number, number];
  wheelR: [number, number];
  /** Design floor height. */
  floor: number;
  /** Upper surface from nose to tail. */
  top: Vec[];
  /** Join `top` with flat panels instead of a smooth curve. */
  faceted?: true;
  /** Extra height of the floor's entry and the x where it reaches the throat. */
  entry: { lift: number; x: number };
  floorStart: number;
  diffuserStart: number;
  hasSplitter: boolean;
  bodyDrag: number;
  bodyLift: number;
  wing: RearWing | null;
  details: Detail[];
}

const CARS: Record<Exclude<ProfileId, 'airfoil' | 'sculpt'>, CarSpec> = {
  coupe: {
    length: 4.7,
    width: 1.88,
    refArea: 2.15,
    axles: [0.9, 3.74],
    wheelR: [0.34, 0.35],
    floor: 0.1,
    top: [
      v(0.07, 0.3), v(0.0, 0.46), v(0.05, 0.62), v(0.3, 0.74), v(0.85, 0.86), v(1.4, 0.94),
      v(1.75, 1.06), v(2.15, 1.25), v(2.55, 1.34), v(2.9, 1.335), v(3.35, 1.24), v(3.85, 1.09),
      v(4.3, 0.99), v(4.62, 0.985), v(4.69, 0.9), v(4.64, 0.62),
    ],
    entry: { lift: 0.03, x: 0.35 },
    floorStart: 0.12,
    diffuserStart: 3.85,
    hasSplitter: true,
    bodyDrag: 0.3,
    bodyLift: 0.16,
    wing: { at: v(4.2, 1.33), chord: 0.3, flapChord: 0.15, span: 1.55 },
    details: [
      { kind: 'glass', points: [v(1.62, 0.99), v(1.95, 1.16), v(2.25, 1.265), v(2.52, 1.3), v(2.56, 0.98)] },
      { kind: 'glass', points: [v(2.62, 0.98), v(2.58, 1.3), v(2.95, 1.29), v(3.4, 1.17), v(3.62, 1.06), v(3.3, 1.0)] },
      { kind: 'line', points: [v(2.6, 0.97), v(2.66, 0.5), v(2.5, 0.28)] },
      { kind: 'line', points: [v(1.52, 0.94), v(1.48, 0.55), v(1.58, 0.28)] },
      { kind: 'line', points: [v(0.45, 0.66), v(1.5, 0.76), v(2.9, 0.78), v(4.55, 0.82)] },
      { kind: 'panel', points: [v(1.32, 0.34), v(3.28, 0.34), v(3.24, 0.2), v(1.36, 0.2)] },
      { kind: 'panel', points: [v(1.3, 0.7), v(1.46, 0.72), v(1.4, 0.55), v(1.27, 0.56)] },
      { kind: 'light', points: [v(0.1, 0.62), v(0.42, 0.72), v(0.36, 0.64), v(0.14, 0.57)] },
      { kind: 'light', points: [v(4.64, 0.86), v(4.36, 0.88), v(4.4, 0.81), v(4.64, 0.79)] },
    ],
  },
  gt3: {
    length: 4.65,
    width: 2.0,
    refArea: 2.1,
    axles: [0.92, 3.6],
    wheelR: [0.34, 0.355],
    floor: 0.09,
    top: [
      v(0.08, 0.26), v(0.0, 0.4), v(0.05, 0.55), v(0.3, 0.68), v(0.9, 0.82), v(1.35, 0.86),
      v(1.7, 0.98), v(2.05, 1.15), v(2.4, 1.23), v(2.75, 1.225), v(3.15, 1.13), v(3.6, 0.99),
      v(4.1, 0.9), v(4.5, 0.91), v(4.6, 0.84), v(4.55, 0.6),
    ],
    entry: { lift: 0.05, x: 0.6 },
    floorStart: 0.14,
    diffuserStart: 3.35,
    hasSplitter: true,
    bodyDrag: 0.3,
    bodyLift: 0.2,
    wing: { at: v(4.28, 1.34), chord: 0.34, flapChord: 0.19, span: 1.85 },
    details: [
      { kind: 'glass', points: [v(1.58, 0.92), v(1.88, 1.07), v(2.15, 1.165), v(2.42, 1.195), v(2.46, 0.92)] },
      { kind: 'glass', points: [v(2.52, 0.92), v(2.48, 1.195), v(2.78, 1.185), v(3.12, 1.08), v(3.2, 0.96)] },
      { kind: 'line', points: [v(2.5, 0.9), v(2.56, 0.45), v(2.4, 0.26)] },
      { kind: 'line', points: [v(1.45, 0.86), v(1.42, 0.5), v(1.5, 0.26)] },
      { kind: 'line', points: [v(0.35, 0.58), v(1.45, 0.66), v(3.0, 0.68), v(4.45, 0.74)] },
      { kind: 'panel', points: [v(1.3, 0.32), v(3.18, 0.32), v(3.14, 0.16), v(1.34, 0.16)] },
      { kind: 'panel', points: [v(1.28, 0.72), v(1.44, 0.74), v(1.4, 0.48), v(1.26, 0.42)] },
      { kind: 'panel', points: [v(3.0, 0.78), v(3.26, 0.82), v(3.2, 0.66), v(3.02, 0.62)] },
      { kind: 'light', points: [v(0.1, 0.55), v(0.4, 0.66), v(0.34, 0.57), v(0.13, 0.49)] },
      { kind: 'light', points: [v(4.55, 0.82), v(4.24, 0.82), v(4.28, 0.76), v(4.55, 0.76)] },
    ],
  },
  formula: {
    length: 5.4,
    width: 1.5,
    refArea: 1.5,
    axles: [0.98, 4.4],
    wheelR: [0.35, 0.36],
    floor: 0.105,
    top: [
      v(0.42, 0.33), v(0.46, 0.39), v(0.8, 0.46), v(1.3, 0.55), v(1.8, 0.63), v(2.12, 0.66),
      v(2.28, 0.62), v(2.52, 0.64), v(2.66, 0.84), v(2.8, 0.99), v(3.0, 0.985), v(3.5, 0.82),
      v(4.1, 0.62), v(4.7, 0.47), v(4.98, 0.4), v(5.0, 0.33),
    ],
    entry: { lift: 0.09, x: 2.35 },
    floorStart: 1.72,
    diffuserStart: 3.95,
    hasSplitter: false,
    bodyDrag: 0.3,
    bodyLift: 0.3,
    // Higher than a real one: this 2D slice puts the whole span behind the airbox.
    wing: { at: v(4.9, 1.06), chord: 0.32, flapChord: 0.2, span: 1.05 },
    details: [
      { kind: 'panel', points: [v(1.95, 0.4), v(3.4, 0.46), v(4.3, 0.34), v(4.2, 0.2), v(2.0, 0.18)] },
      { kind: 'line', points: [v(0.5, 0.33), v(1.3, 0.46), v(2.0, 0.53), v(3.3, 0.6), v(4.6, 0.43)] },
      { kind: 'helmet', points: [v(2.4, 0.74), v(0.13, 0)] },
      { kind: 'halo', points: [v(1.98, 0.66), v(2.12, 0.83), v(2.4, 0.89), v(2.72, 0.87)] },
      { kind: 'glass', points: [v(2.72, 0.88), v(2.8, 0.95), v(2.86, 0.95), v(2.84, 0.84)] },
      { kind: 'light', points: [v(5.0, 0.38), v(4.92, 0.38), v(4.92, 0.33), v(5.0, 0.33)] },
    ],
  },
  prototype: {
    length: 4.95,
    width: 2.0,
    refArea: 1.9,
    axles: [0.98, 4.08],
    wheelR: [0.345, 0.355],
    floor: 0.085,
    top: [
      v(0.08, 0.24), v(0.0, 0.33), v(0.1, 0.43), v(0.5, 0.58), v(0.95, 0.68), v(1.4, 0.69),
      v(1.75, 0.76), v(2.1, 0.94), v(2.45, 1.04), v(2.8, 1.04), v(3.3, 0.94), v(3.9, 0.8),
      v(4.5, 0.69), v(4.85, 0.64), v(4.9, 0.58), v(4.86, 0.48),
    ],
    entry: { lift: 0.08, x: 0.85 },
    floorStart: 0.14,
    diffuserStart: 3.35,
    hasSplitter: true,
    bodyDrag: 0.3,
    bodyLift: 0.22,
    wing: { at: v(4.48, 0.96), chord: 0.3, flapChord: 0.16, span: 1.8 },
    details: [
      { kind: 'glass', points: [v(1.72, 0.77), v(2.0, 0.9), v(2.3, 0.995), v(2.52, 1.01), v(2.58, 0.78)] },
      { kind: 'glass', points: [v(2.64, 0.78), v(2.58, 1.01), v(2.82, 1.005), v(3.05, 0.95), v(3.0, 0.8)] },
      { kind: 'line', points: [v(2.62, 0.76), v(2.66, 0.42), v(2.5, 0.24)] },
      { kind: 'line', points: [v(0.5, 0.48), v(1.5, 0.54), v(3.2, 0.56), v(4.8, 0.55)] },
      { kind: 'panel', points: [v(1.38, 0.36), v(3.62, 0.36), v(3.58, 0.16), v(1.42, 0.16)] },
      { kind: 'panel', points: [v(3.02, 0.7), v(3.4, 0.72), v(3.34, 0.6), v(3.04, 0.58)] },
      { kind: 'light', points: [v(0.14, 0.41), v(0.46, 0.53), v(0.42, 0.45), v(0.18, 0.37)] },
      { kind: 'light', points: [v(4.88, 0.6), v(4.55, 0.63), v(4.58, 0.58), v(4.88, 0.55)] },
    ],
  },
  fancar: {
    length: 4.36,
    width: 1.95,
    refArea: 1.8,
    axles: [0.96, 3.6],
    wheelR: [0.34, 0.35],
    floor: 0.07,
    top: [
      v(0.08, 0.2), v(0.0, 0.3), v(0.1, 0.4), v(0.5, 0.55), v(0.95, 0.67), v(1.35, 0.68),
      v(1.7, 0.78), v(2.05, 0.97), v(2.4, 1.05), v(2.75, 1.03), v(3.2, 0.91), v(3.7, 0.79),
      v(4.15, 0.7), v(4.34, 0.65), v(4.36, 0.58), v(4.32, 0.52),
    ],
    entry: { lift: 0.05, x: 0.48 },
    floorStart: 0.14,
    diffuserStart: 3.55,
    hasSplitter: true,
    bodyDrag: 0.3,
    bodyLift: 0.22,
    wing: { at: v(3.95, 0.94), chord: 0.28, flapChord: 0.15, span: 1.7 },
    details: [
      { kind: 'glass', points: [v(1.68, 0.79), v(1.95, 0.92), v(2.22, 1.0), v(2.45, 1.02), v(2.5, 0.79)] },
      { kind: 'glass', points: [v(2.56, 0.79), v(2.51, 1.02), v(2.75, 1.0), v(2.98, 0.94), v(2.92, 0.81)] },
      { kind: 'line', points: [v(2.54, 0.77), v(2.58, 0.42), v(2.42, 0.24)] },
      { kind: 'line', points: [v(0.45, 0.46), v(1.4, 0.54), v(3.0, 0.58), v(4.3, 0.57)] },
      { kind: 'panel', points: [v(1.34, 0.34), v(2.9, 0.34), v(2.86, 0.16), v(1.38, 0.16)] },
      { kind: 'light', points: [v(0.14, 0.38), v(0.46, 0.5), v(0.42, 0.42), v(0.18, 0.34)] },
      { kind: 'light', points: [v(4.35, 0.62), v(4.05, 0.66), v(4.07, 0.61), v(4.35, 0.57)] },
    ],
  },
  truck: {
    length: 5.68,
    width: 2.03,
    refArea: 3,
    axles: [0.95, 4.6],
    wheelR: [0.43, 0.43],
    floor: 0.3,
    top: [v(0.06, 0.5), v(0.0, 0.86), v(0.06, 0.96), v(2.5, 1.68), v(5.62, 1.26), v(5.68, 1.2), v(5.6, 0.55)],
    faceted: true,
    entry: { lift: 0.08, x: 0.4 },
    floorStart: 0.14,
    diffuserStart: 4.9,
    hasSplitter: false,
    bodyDrag: 0.3,
    bodyLift: 0.2,
    wing: null,
    details: [
      { kind: 'glass', points: [v(1.14, 1.22), v(2.46, 1.61), v(2.5, 1.18), v(1.6, 1.1)] },
      { kind: 'glass', points: [v(2.56, 1.61), v(3.5, 1.48), v(3.42, 1.2), v(2.58, 1.18)] },
      { kind: 'line', points: [v(0.1, 0.92), v(1.5, 1.08), v(5.62, 1.18)] },
      { kind: 'line', points: [v(2.53, 1.17), v(2.56, 0.45)] },
      { kind: 'line', points: [v(1.52, 1.07), v(1.6, 0.45)] },
      { kind: 'line', points: [v(3.46, 1.19), v(3.66, 1.44)] },
      { kind: 'line', points: [v(3.46, 1.19), v(3.6, 0.45)] },
      { kind: 'light', points: [v(0.03, 0.93), v(0.5, 1.06), v(0.5, 1.03), v(0.03, 0.89)] },
      { kind: 'light', points: [v(5.66, 1.17), v(5.3, 1.17), v(5.3, 1.13), v(5.66, 1.13)] },
    ],
  },
};

/** Wing sections are thick enough to stay solid on the coarsest grid. */
const MAIN_SECTION: Naca4 = { m: 0.06, p: 0.4, t: 0.13 };
const FLAP_SECTION: Naca4 = { m: 0.04, p: 0.4, t: 0.16 };

export interface WingElements {
  main: Vec[];
  flap: Vec[];
  mainAngle: number;
  flapAngle: number;
}

/** Two-element rear wing. The slider pitches both elements; DRS lays the flap flat and opens the slot. */
export function rearWing(spec: RearWing, angle: number, drs: boolean): WingElements {
  const mainAngle = 1 + 0.3 * angle;
  const flapAngle = drs ? 0 : 6 + 0.85 * angle;
  const main = placeWing(MAIN_SECTION, spec.at, spec.chord, mainAngle);
  const trailing = rotate(v(spec.at.x + spec.chord, spec.at.y), spec.at, mainAngle * DEG);
  const flapAt = v(trailing.x - 0.01, trailing.y + (drs ? 0.085 : 0.045));
  return {
    main,
    flap: placeWing(FLAP_SECTION, flapAt, spec.flapChord, flapAngle),
    mainAngle,
    flapAngle,
  };
}

/** Closed body section: upper spline, tail, diffuser, floor and floor entry. */
function bodyPolygon(c: CarSpec, diffuser: number): Vec[] {
  const top = c.faceted ? c.top : spline(c.top, 6);
  const tail = top[top.length - 1];
  const exitX = tail.x - 0.04;
  // The ramp cannot cut through the tail panel.
  const exitY = Math.min(c.floor + (exitX - c.diffuserStart) * Math.tan(diffuser * DEG), tail.y - 0.06);
  const ramp = spline(
    [
      v(c.diffuserStart - 0.3, c.floor),
      v(c.diffuserStart, c.floor + 0.004),
      v((c.diffuserStart + exitX) / 2, c.floor + (exitY - c.floor) * 0.46),
      v(exitX, exitY),
    ],
    5,
  );
  const entry = spline(
    [
      v(c.floorStart, c.floor + c.entry.lift + 0.02),
      v((c.floorStart + c.entry.x) / 2, c.floor + c.entry.lift * 0.4),
      v(c.entry.x, c.floor),
    ],
    4,
  );
  return [...top, ...ramp.reverse(), ...entry.reverse()];
}

/**
 * The fan car's body is split by a duct that climbs from the floor to the tail. What is left below
 * the duct is a separate undertray with the diffuser on its underside.
 */
const DUCT = {
  roof: [v(4.28, 0.5), v(3.75, 0.47), v(3.35, 0.36), v(3.05, 0.16), v(2.92, 0.07)],
  tray: [v(4.28, 0.36), v(3.8, 0.33), v(3.5, 0.24), v(3.24, 0.07)],
  fan: { at: v(4.08, 0.415), r: 0.11, speed: 0.95, angle: 8 },
  /** Front and rear seal of the evacuated part of the floor. */
  skirts: [0.5, 3.26],
  skirtWidth: 0.05,
  /** With the skirts down no air leaks in from the sides, so the slice's suction acts on the whole floor. */
  sealedLift: 0.45,
};

function ductedBody(c: CarSpec, diffuser: number): { body: Vec[]; tray: Vec[] } {
  const entry = spline([v(c.floorStart, c.floor + c.entry.lift + 0.02), v(0.3, c.floor + c.entry.lift * 0.4), v(c.entry.x, c.floor)], 4);
  const exit = DUCT.tray[0];
  const exitY = Math.min(c.floor + (exit.x - c.diffuserStart) * Math.tan(diffuser * DEG), exit.y - 0.05);
  return {
    body: [...spline(c.top, 6), ...spline(DUCT.roof, 5), ...entry.reverse()],
    tray: [...spline(DUCT.tray, 5), v(c.diffuserStart, c.floor), v(exit.x, exitY)],
  };
}

function buildCar(id: keyof typeof CARS, a: AeroParams): Model {
  const c = CARS[id];
  const sealed = id === 'fancar' && a.skirts;
  const wingPart = (poly: Vec[], name: PartName, span: number): Part => ({
    name,
    poly,
    span,
    reliefDrag: 0.55,
    reliefLift: 0.55,
  });
  const body = (poly: Vec[], name: PartName): Part => ({
    name, poly, span: c.width, reliefDrag: c.bodyDrag, reliefLift: sealed ? DUCT.sealedLift : c.bodyLift,
  });
  const parts: Part[] = [];
  if (id === 'fancar') {
    const ducted = ductedBody(c, a.diffuser);
    parts.push(body(ducted.body, 'Body'), body(ducted.tray, 'Undertray'));
  } else {
    parts.push(body(bodyPolygon(c, a.diffuser), 'Body'));
  }
  const details = c.details.map((d) => ({ kind: d.kind, points: d.points.map((p) => ({ ...p })) }));

  if (c.hasSplitter) {
    const nose = -a.splitter / 1000;
    parts.push({
      name: 'Splitter',
      poly: [v(nose, c.floor + 0.012), v(nose + 0.02, c.floor), v(0.42, c.floor), v(0.42, c.floor + 0.05), v(nose, c.floor + 0.04)],
      span: c.width * 0.95,
      reliefDrag: 0.4,
      reliefLift: 0.4,
    });
  }
  if (id === 'gt3') {
    parts.push({
      name: 'Dive plane',
      poly: [v(-0.06, 0.4), v(0.14, 0.43), v(0.36, 0.53), v(0.36, 0.57), v(0.12, 0.47), v(-0.06, 0.43)],
      span: 0.5,
      reliefDrag: 0.5,
      reliefLift: 0.5,
    });
  }
  if (id === 'formula') {
    const spec = { ...MAIN_SECTION, t: 0.12 };
    parts.push(
      wingPart(placeWing(spec, v(0.0, 0.145), 0.32, 4), 'Front wing', 1.5),
      wingPart(placeWing(FLAP_SECTION, v(0.31, 0.205), 0.2, 17), 'Front wing', 1.5),
      wingPart(placeWing(FLAP_SECTION, v(0.48, 0.295), 0.17, 29), 'Front wing', 1.3),
      wingPart(placeWing(FLAP_SECTION, v(4.98, 0.47), 0.24, 12), 'Beam wing', 0.9),
    );
    details.push({ kind: 'endplate', points: [v(-0.03, 0.11), v(0.68, 0.11), v(0.68, 0.41), v(0.4, 0.36), v(-0.03, 0.18)] });
  }
  if (c.wing) {
    const wing = rearWing(c.wing, a.wingAngle, a.drs);
    parts.push(
      wingPart(wing.main, 'Rear wing', c.wing.span),
      wingPart(wing.flap, 'Rear wing', c.wing.span),
    );
    const { at, chord, flapChord } = c.wing;
    const plateEnd = at.x + chord + flapChord + 0.02;
    details.push({
      kind: 'endplate',
      points: [v(at.x - 0.04, at.y - 0.12), v(plateEnd, at.y - 0.12), v(plateEnd, at.y + 0.24), v(at.x + 0.12, at.y + 0.2), v(at.x - 0.04, at.y + 0.07)],
    });
    if (id === 'formula') {
      details.push({ kind: 'mount', points: [v(4.82, 0.45), v(4.98, 0.7), v(5.02, at.y - 0.02)] });
    } else {
      // Swan neck: up from the deck and over onto the upper surface, leaving the suction side clean.
      const deck = at.y > 1.2 ? 0.95 : 0.66;
      details.push({
        kind: 'mount',
        points: spline([v(at.x - 0.08, deck), v(at.x - 0.07, at.y - 0.02), v(at.x + 0.02, at.y + 0.1), v(at.x + 0.14, at.y + 0.05)], 6),
      });
    }
  }

  const [front, rear] = c.axles;
  const pivot = v((front + rear) / 2, c.floor);
  const lift = a.rideHeight / 1000;
  // Nose up is clockwise here because the car faces left.
  const sprung = (p: Vec): Vec => {
    const q = rotate(p, pivot, -a.pitch * DEG);
    return v(q.x + CAR_X, q.y + lift);
  };
  for (const part of parts) part.poly = part.poly.map(sprung);
  const lowest = Math.min(...parts.map((p) => bounds(p.poly).minY));
  const raise = Math.max(0, MIN_CLEARANCE - lowest);
  if (raise > 0) for (const part of parts) part.poly = part.poly.map((p) => v(p.x, p.y + raise));
  for (const d of details) {
    d.points =
      d.kind === 'helmet'
        ? [{ ...sprung(d.points[0]), y: sprung(d.points[0]).y + raise }, d.points[1]]
        : d.points.map(sprung).map((p) => v(p.x, p.y + raise));
  }

  let fan: Fan | null = null;
  if (id === 'fancar') {
    const hub = sprung(DUCT.fan.at);
    const jet = (DUCT.fan.angle - a.pitch) * DEG;
    fan = { x: hub.x, y: hub.y + raise, r: DUCT.fan.r, vx: DUCT.fan.speed * Math.cos(jet), vy: DUCT.fan.speed * Math.sin(jet) };
  }
  if (sealed) {
    // Active skirts follow the belt whatever the ride height and pitch.
    const skirts = DUCT.skirts.map((x): Part => {
      const head = sprung(v(x, c.floor + 0.03));
      const top = head.y + raise;
      return {
        name: 'Skirts',
        poly: [v(head.x, MIN_CLEARANCE), v(head.x + DUCT.skirtWidth, MIN_CLEARANCE), v(head.x + DUCT.skirtWidth, top), v(head.x, top)],
        span: c.width,
        reliefDrag: c.bodyDrag,
        reliefLift: DUCT.sealedLift,
      };
    });
    parts.splice(2, 0, ...skirts);
  }
  let painted: number | null = null;
  if (id === 'truck') {
    painted = parts.length;
    parts.push({ name: 'Add-on', poly: [], span: 1.8, reliefDrag: c.bodyDrag, reliefLift: c.bodyLift });
  }

  return {
    profile: id,
    parts,
    wheels: [
      { x: front + CAR_X, y: c.wheelR[0], r: c.wheelR[0] },
      { x: rear + CAR_X, y: c.wheelR[1], r: c.wheelR[1] },
    ],
    fan,
    painted,
    details,
    refArea: c.refArea,
    axles: [front + CAR_X, rear + CAR_X],
    floorStrike: raise > 1e-9,
    label: '',
  };
}

export const AIRFOIL_CHORD = 1.6;

export function buildModel(id: ProfileId, a: AeroParams): Model {
  if (id === 'airfoil') {
    return {
      profile: id,
      parts: [
        {
          name: 'Airfoil',
          poly: placeAirfoil(a.naca, v(3.0, 1.75), AIRFOIL_CHORD, a.aoa),
          span: 1,
          reliefDrag: 1,
          reliefLift: 1,
        },
      ],
      wheels: [],
      fan: null,
      painted: null,
      details: [],
      refArea: AIRFOIL_CHORD,
      axles: null,
      floorStrike: false,
      label: `NACA ${nacaCode(a.naca)}`,
    };
  }
  if (id === 'sculpt') {
    // The polygon is empty: the painted field is the obstacle.
    return {
      profile: id,
      parts: [{ name: 'Sculpture', poly: [], span: 1.8, reliefDrag: 0.4, reliefLift: 0.3 }],
      wheels: [],
      fan: null,
      painted: 0,
      details: [],
      refArea: 2,
      axles: null,
      floorStrike: false,
      label: '',
    };
  }
  return buildCar(id, a);
}
