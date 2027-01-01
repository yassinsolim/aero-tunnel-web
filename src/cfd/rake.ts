/** Smoke rake geometry in metres, shared by the GPU dye shader and the CPU solver. */
export const RAKE = { first: 0.09, spacing: 0.15, rows: 22, radius: 0.019, length: 0.06 } as const;

export const RAKE_COLORS: readonly (readonly [number, number, number])[] = [
  [0.95, 0.97, 1.0],
  [0.1, 0.78, 1.0],
  [0.95, 0.97, 1.0],
  [1.0, 0.56, 0.1],
];

export function rakeColor(y: number): readonly [number, number, number] | null {
  const row = Math.round((y - RAKE.first) / RAKE.spacing);
  if (row < 0 || row >= RAKE.rows) return null;
  return Math.abs(y - RAKE.first - row * RAKE.spacing) < RAKE.radius ? RAKE_COLORS[row % 4] : null;
}

/** Share of smoke left after one solver step. */
export const SMOKE_DECAY = 0.9988;
