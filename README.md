# AERO TUNNEL

A 2D automotive wind tunnel that runs in the browser. A Navier-Stokes solver on the GPU (WebGL2) blows air over a car, a
NACA airfoil or anything you paint, and the pressure on the surface becomes live downforce, drag and L/D.

**Live: https://yassinsolim.github.io/aero-tunnel-web/**

![GT3 profile in the smoke view](docs/gt3-smoke.png)

| Pressure | Wake curl |
| --- | --- |
| ![Pressure view](docs/gt3-pressure.png) | ![Airfoil in stall](docs/airfoil-stall.png) |

## What you can do

- **Six profiles:** road coupe, GT3, open-wheel formula car, hypercar prototype, a 4-digit NACA airfoil and a freehand
  sculpt brush. All are original shapes drawn in code.
- **Setup:** rear wing angle, DRS, ride height, pitch, diffuser angle and splitter length. The airfoil has angle of
  attack, camber, camber position and thickness.
- **Five views:** laser smoke, velocity, pressure coefficient, wake curl and schlieren, with optional pressure and
  velocity arrows.
- **Smoke wand:** drag in the tunnel to draw smoke.
- **A/B:** pin a setup and see the downforce, drag and L/D difference as you change the car.
- **Export** the current view as a PNG.

Keys: `1` to `5` views, `D` DRS, `B` pin, `Space` pause.

## How it works

Each frame runs two solver steps on a staggered grid (768 x 288 by default):

1. Advect velocity and smoke (semi-Lagrangian, midpoint backtrace, cubic filter).
2. Add vorticity confinement, viscosity and the drag of the spinning wheels.
3. Solve for pressure: a coarse grid removes the large-scale error, then Chebyshev-accelerated Jacobi sweeps the rest.
4. Subtract the pressure gradient and apply the walls: no slip on the car, a belt moving at wind speed.

A shader collects pressure and velocity next to every surface cell. They are read back without stalling the GPU and
integrated into forces. The readouts are running averages, because the wake never stops moving.

Without float render targets the solver uses half floats, and without those a smaller grid on the CPU. That CPU solver is
also the reference that the unit tests run.

## How far to trust the numbers

Use them to compare setups, not to predict a real car.

- It is a **2D slice**. Real air also goes around the sides, so each part's force is scaled by a fixed factor chosen to
  land near typical published coefficients. Those factors are estimates, not measurements.
- The Reynolds number is about 40,000 at 200 km/h. A real car is near 16 million.
- There is no turbulence model. Wakes are larger and less steady than in 3D, so wait for "Steady average" and expect
  repeat readings to differ by several percent.
- Wheels are porous discs; otherwise they would block the whole underfloor in 2D.
- The formula car's rear wing sits higher than a real one, clear of the airbox wake that a 2D slice stretches across it.

## Run it

```sh
npm ci
npm run dev
```

| Command | Does |
| --- | --- |
| `npm test` | Unit tests: NACA sections, profiles, rasterizer, CPU solver, telemetry |
| `npm run build` | Type check and build to `dist/` |
| `npm run test:e2e` | Chromium against `dist/`, software rendering; set `GPU=1` to use the graphics card |

URL options: `?grid=low|medium|high|ultra`, `?precision=half`, `?backend=cpu`.

## License

MIT
