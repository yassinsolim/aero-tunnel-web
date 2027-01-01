import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths work both at a domain root and under /aero-tunnel-web/ on Pages.
  base: './',
  build: { target: 'es2022' },
  test: { include: ['src/__tests__/**/*.test.ts'], testTimeout: 60_000 },
});
