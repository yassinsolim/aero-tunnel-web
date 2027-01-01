import type { Mask } from '../geometry/raster';
import type { Model } from '../geometry/profiles';
import type { SculptField } from '../geometry/sculpt';
import type { FlowParams, Grid } from './domain';
import type { SurfaceList } from './surface';

export interface WandStroke {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  radius: number;
  color: readonly [number, number, number];
}

/** What the renderer and the telemetry need, whichever processor solves the flow. */
export interface FlowBackend {
  readonly grid: Grid;
  readonly label: string;
  readonly velocity: WebGLTexture;
  readonly pressure: WebGLTexture;
  readonly curl: WebGLTexture;
  readonly smoke: WebGLTexture;
  readonly mask: WebGLTexture;
  setObstacle(model: Model, mask: Mask, list: SurfaceList, sculpt: SculptField): void;
  reset(): void;
  step(params: FlowParams, wand: WandStroke | null): void;
  /** Starts a readback of the surface samples unless one is in flight. */
  requestSurface(): void;
  /** Samples of the last finished request for the current obstacle, or null. */
  takeSurface(): Float32Array | null;
  /** Solid cells as the solver sees them (R > 0), for verification. */
  readMask(): Uint8Array;
  dispose(): void;
}

export const SURFACE_WIDTH = 128;
export const SURFACE_ROWS = 64;
export const SURFACE_LIMIT = SURFACE_WIDTH * SURFACE_ROWS;
