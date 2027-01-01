import { SURFACE_LIMIT, type FlowBackend, type WandStroke } from './cfd/backend';
import { compareSetups, signed } from './cfd/compare';
import { CpuBackend } from './cfd/cpuBackend';
import { flowParams, makeGrid, QUALITY, reynolds, stepLength, SUBSTEPS, type Quality } from './cfd/domain';
import { pickFormats, type GL } from './cfd/gl';
import { GpuSolver } from './cfd/gpuSolver';
import { peakEfficiency, polarCsv, PolarSweep, sweepAngles, SWEEP_POINTS, SWEEPS, type PolarResult, type SweepRange } from './cfd/polar';
import { buildSurface, buildTaps, integrateSurface, tapPressure, type PressureTap, type SurfaceList } from './cfd/surface';
import { ForceAverage, toTelemetry, type Telemetry } from './cfd/telemetry';
import { TRACERS, TRACER_STRIDE } from './cfd/tracers';
import { buildModel, DEFAULT_PARAMS, profileInfo, PROFILES, SETUP_RANGES, type AeroParams, type Model, type Part, type ProfileId, type Range, type SetupKey } from './geometry/profiles';
import { rasterize, type Mask } from './geometry/raster';
import { SculptField } from './geometry/sculpt';
import type { Vec } from './geometry/vec';
import { drawCar, drawGhost, drawPressure, drawWheels } from './render/car';
import { Display, MODES, type ModeId } from './render/display';
import { Tracers } from './render/tracers';
import { View } from './render/view';
import { AIR_RANGES, DEFAULT_AIR, encodeSetup, NACA_RANGES, setupFromHash, setupHash, type Air, type Setup } from './setup';
import { createSlider, need, type Slider, type SliderSpec } from './ui/dom';
import { History } from './ui/history';
import { drawPolar } from './ui/polarPlot';

type Tool = 'paint' | 'erase' | 'smoke';

const FRAME = 1 / 60;
const CPU_ROWS = 96;
const WAND_COLORS: readonly [number, number, number][] = [
  [0.25, 1.0, 0.35],
  [1.0, 0.2, 0.75],
  [1.0, 0.85, 0.15],
  [0.5, 0.4, 1.0],
];

interface Legend {
  from: string;
  to: string;
  gradient: string;
}

const LEGENDS: Record<ModeId, Legend> = {
  smoke: { from: 'Smoke rakes', to: '', gradient: '' },
  velocity: { from: '0', to: '1.7 x wind', gradient: '#440154,#3b528b,#21918c,#5ec962,#fde725' },
  pressure: { from: 'Cp \u22121.8', to: '+1', gradient: '#59f2ff,#054d9e 35%,#13161a 64%,#c72110 82%,#ffb833' },
  vorticity: { from: 'Clockwise', to: 'Anticlockwise', gradient: '#ff1f9e,#06060a,#1ae6ff' },
  schlieren: { from: 'Density gradient', to: '', gradient: '#050505,#808080,#fafafa' },
};

const TRACER_LEGEND: Legend = { from: 'Tracers 0', to: '1.8 x wind', gradient: '#3d59ff,#00ccff,#40ff73,#ffd91a,#ff3814' };

const SLIDERS: Record<SetupKey, { label: string; format(x: number): string }> = {
  wingAngle: { label: 'Rear wing angle', format: degrees },
  rideHeight: { label: 'Ride height', format: (x) => `${signed(x)} mm` },
  pitch: { label: 'Pitch', format: (x) => `${signed(x, 1)}\u00b0 ${x < 0 ? 'nose down' : x > 0 ? 'nose up' : ''}` },
  diffuser: { label: 'Diffuser angle', format: degrees },
  splitter: { label: 'Splitter length', format: (x) => `${x} mm` },
  aoa: { label: 'Angle of attack', format: degrees },
};

/** A shape the visitor paints, with the brush that suits it. */
interface Painting {
  field: SculptField;
  brush: number;
  seed: string;
}

const BRUSH: Range = { min: 0.04, max: 0.4, step: 0.01 };

interface Baseline {
  telemetry: Telemetry;
  parts: Part[];
  profile: ProfileId;
}

export class App {
  private readonly stage = need('#stage', HTMLElement);
  private readonly flowCanvas = need('#flow', HTMLCanvasElement);
  private readonly carCanvas = need('#car', HTMLCanvasElement);
  private readonly marksCanvas = need('#marks', HTMLCanvasElement);
  private readonly carCtx = context2d(this.carCanvas);
  private readonly marksCtx = context2d(this.marksCanvas);
  private readonly gl: GL;
  private readonly view = new View();
  private readonly paintings: Record<'sculpt' | 'truck', Painting> = {
    sculpt: { field: new SculptField(), brush: 0.14, seed: 'Sample shape' },
    truck: { field: new SculptField(), brush: 0.06, seed: 'Sample spoiler' },
  };
  private readonly average = new ForceAverage();
  private readonly history = new History(need('#history', HTMLCanvasElement));
  private display: Display;
  private tracers: Tracers;
  private flow: FlowBackend;

  private profile: ProfileId = 'coupe';
  private aero: AeroParams = { ...DEFAULT_PARAMS, ...PROFILES[0].defaults };
  private readonly air: Air = { ...DEFAULT_AIR };
  private mode: ModeId = 'smoke';
  private tool: Tool = 'paint';
  private showTaps = true;
  private showArrows = false;
  private showTracers = false;
  private paused = false;
  private quality: Quality;
  private autoQuality = true;

  private model!: Model;
  private mask!: Mask;
  private list!: SurfaceList;
  private taps: PressureTap[] = [];
  private tapCp = new Float32Array();
  private telemetry: Telemetry | null = null;
  private baseline: Baseline | null = null;
  private sweep: { run: PolarSweep; key: SweepRange['key']; restore: number } | null = null;
  /** The running or last sweep. */
  private polar: PolarResult | null = null;
  private hashTimer = 0;
  private geometryDirty = true;
  private carDirty = true;
  private sculptDirty = false;

  private stroke: { at: Vec; last: Vec; color: readonly [number, number, number] } | null = null;
  private strokes = 0;
  private sliders: Slider[] = [];
  private airSliders: Slider[] = [];
  private lastFrame = 0;
  private debt = 0;
  private belt = 0;
  private steps = 0;
  /** `steps` at the last force reading. */
  private measuredAt = 0;
  private frameTimes: number[] = [];
  private nextReadout = 0;
  private nextHistory = 0;

  constructor() {
    const query = new URLSearchParams(location.search);
    const gl = this.flowCanvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser has no WebGL2, which the tunnel needs to draw the air.');
    this.gl = gl;
    const asked = query.get('grid');
    this.quality = matchMedia('(pointer: coarse)').matches ? 'medium' : 'high';
    if (asked && asked in QUALITY) {
      this.quality = asked as Quality;
      this.autoQuality = false;
    }
    this.paintings.sculpt.field.seed();
    this.display = new Display(gl, this.sculpt);
    this.tracers = new Tracers(gl);
    this.flow = this.createBackend();
    this.buildControls();
    this.bindStage();
    this.flowCanvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    this.flowCanvas.addEventListener('webglcontextrestored', () => {
      this.display = new Display(this.gl, this.sculpt);
      this.tracers = new Tracers(this.gl);
      this.flow = this.createBackend();
      this.geometryDirty = true;
      if (this.sweep) this.startSweep();
    });
  }

  start(): void {
    const shared = setupFromHash(location.hash);
    if (shared) this.applySetup(shared);
    else this.loadProfile('coupe');
    addEventListener('hashchange', () => {
      const setup = setupFromHash(location.hash);
      if (setup) this.applySetup(setup);
    });
    requestAnimationFrame((t) => {
      this.lastFrame = t;
      this.frame(t);
    });
  }

  /** State for the browser tests, including how far the GPU mask is from the CPU one. */
  inspect() {
    const gpu = this.flow.readMask();
    let solidCells = 0;
    let maskMismatch = 0;
    gpu.forEach((id, k) => {
      if (id) solidCells++;
      if (id !== this.mask.solid[k]) maskMismatch++;
    });
    return {
      profile: this.profile,
      mode: this.mode,
      backend: this.flow.label,
      grid: [this.flow.grid.width, this.flow.grid.height],
      steps: this.steps,
      settledFor: this.average.settledFor,
      fps: this.fps(),
      solidCells,
      maskMismatch,
      telemetry: this.telemetry,
      sweeping: this.sweep !== null,
      polar: this.polar && structuredClone(this.polar),
      setup: encodeSetup(this.setup),
      glError: this.gl.getError(),
    };
  }

  /** What the last tracer step did, for the browser tests. */
  inspectTracers() {
    const { before, after } = this.tracers.read();
    const { width, height, h } = this.flow.grid;
    let outside = 0;
    let inSolid = 0;
    let moved = 0;
    let distance = 0;
    for (let n = 0; n < TRACERS.count; n++) {
      const [x, y, age] = after.subarray(n * TRACER_STRIDE);
      const i = Math.floor(x / h);
      const j = Math.floor(y / h);
      if (!(i >= 0 && j >= 0 && i < width && j < height)) outside++;
      else if (this.mask.solid[j * width + i]) inSolid++;
      if (age <= before[n * TRACER_STRIDE + 2]) continue;
      moved++;
      distance += Math.hypot(x - before[n * TRACER_STRIDE], y - before[n * TRACER_STRIDE + 1]);
    }
    return { count: TRACERS.count, outside, inSolid, moved, meanStep: distance / moved, freeStep: stepLength(this.air.wind) };
  }

  /** The field on show: the truck has its own, so neither painting disturbs the other. */
  private get sculpt(): SculptField {
    return (this.painting ?? this.paintings.sculpt).field;
  }

  private get painting(): Painting | null {
    return this.profile === 'sculpt' || this.profile === 'truck' ? this.paintings[this.profile] : null;
  }

  private get setup(): Setup {
    const aero = this.sweep ? { ...this.aero, [this.sweep.key]: this.sweep.restore } : this.aero;
    return { profile: this.profile, aero, air: this.air, mode: this.mode, tracers: this.showTracers };
  }

  private createBackend(): FlowBackend {
    const query = new URLSearchParams(location.search);
    const formats = query.get('backend') === 'cpu' ? null : pickFormats(this.gl, query.get('precision') === 'half');
    if (!formats) return new CpuBackend(this.gl, makeGrid(CPU_ROWS));
    return new GpuSolver(this.gl, makeGrid(QUALITY[this.quality]), formats, this.sculpt);
  }

  private setQuality(q: Quality): void {
    this.quality = q;
    this.flow.dispose();
    this.flow = this.createBackend();
    this.average.disturb(true);
    this.geometryDirty = true;
    this.frameTimes = [];
    // Coefficients shift a little with the cell size, so one curve must not mix grids.
    if (this.sweep) this.startSweep();
  }

  // ---------------------------------------------------------------- setup

  private selectProfile(id: ProfileId): void {
    this.loadProfile(id);
    this.syncHash();
  }

  private loadProfile(id: ProfileId, aero: AeroParams = { ...DEFAULT_PARAMS, ...profileInfo(id).defaults }): void {
    this.stopSweep();
    this.profile = id;
    this.aero = aero;
    this.average.disturb(true);
    this.telemetry = null;
    this.history.clear();
    if (this.baseline && this.baseline.profile !== id) this.clearBaseline();
    this.flow.reset();
    this.geometryDirty = true;
    this.sculptDirty = true;
    this.updateControls();
  }

  private applySetup(s: Setup): void {
    clearTimeout(this.hashTimer);
    Object.assign(this.air, s.air);
    this.airSliders.forEach((slider) => slider.refresh());
    this.loadProfile(s.profile, s.aero);
    this.showTracers = s.tracers;
    this.showMode(s.mode);
  }

  /** Keeps the address shareable. Delayed, because browsers limit how often it may change. */
  private syncHash(delay = 300): void {
    clearTimeout(this.hashTimer);
    const write = () => history.replaceState(null, '', setupHash(this.setup));
    if (delay) this.hashTimer = window.setTimeout(write, delay);
    else write();
  }

  private async copyLink(): Promise<void> {
    this.syncHash(0);
    const painted = this.painting && !this.painting.field.isEmpty;
    let note = painted ? 'Copied, without the painting' : 'Link copied';
    try {
      await navigator.clipboard.writeText(location.href);
    } catch {
      note = 'Copy it from the address bar';
    }
    text('#copy-link', note);
    setTimeout(() => text('#copy-link', 'Copy setup link'), 2500);
  }

  private rebuild(): void {
    this.geometryDirty = false;
    this.model = buildModel(this.profile, this.aero);
    this.mask = rasterize(this.model, this.flow.grid, this.sculpt);
    this.list = buildSurface(this.mask, SURFACE_LIMIT);
    this.flow.setObstacle(this.model, this.mask, this.list, this.sculpt);
    this.taps = buildTaps(this.model, this.list, this.flow.grid.h);
    if (this.tapCp.length !== this.taps.length) this.tapCp = new Float32Array(this.taps.length);
    if (this.sculptDirty) this.display.showSculpt(this.sculpt);
    this.sculptDirty = false;
    this.carDirty = true;
    need('#chip-floor', HTMLElement).hidden = !this.model.floorStrike;
  }

  private changed(): void {
    this.stopSweep();
    this.geometryDirty = true;
    this.average.disturb();
    this.syncHash();
  }

  private airChanged(): void {
    this.stopSweep();
    this.average.disturb();
    this.syncHash();
  }

  private sculptChanged(): void {
    this.sculptDirty = true;
    this.changed();
  }

  private buildControls(): void {
    const nav = need('#profiles', HTMLElement);
    for (const p of PROFILES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.profile = p.id;
      button.title = p.note;
      button.innerHTML = silhouette(p.id);
      button.append(p.name);
      button.addEventListener('click', () => this.selectProfile(p.id));
      nav.append(button);
    }
    const modes = need('#modes', HTMLElement);
    for (const m of MODES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.mode = m.id;
      button.textContent = innerWidth > 900 ? m.name : m.short;
      button.addEventListener('click', () => this.setMode(m.id));
      modes.append(button);
    }

    const air = need('#air-sliders', HTMLElement);
    const a = this.air;
    const airSlider = (key: keyof Air, label: string, format: (x: number) => string, get = () => a[key], set = (x: number) => { a[key] = x; }) => {
      const slider = createSlider({ key, label, ...AIR_RANGES[key], format, get, set: (x) => { set(x); this.airChanged(); } });
      this.airSliders.push(slider);
      air.append(slider.element);
      return slider;
    };
    const re = () => `Re ${Math.round(reynolds(a.wind, a.viscosity) / 100) / 10}k`;
    airSlider('wind', 'Wind speed', (x) => `${x} km/h`, undefined, (x) => { a.wind = x; viscosity.refresh(); });
    // Logarithmic: the interesting range covers two decades.
    const viscosity = airSlider('viscosity', 'Viscosity', (x) => `${(10 ** x).toFixed(x < 0 ? 2 : 1)}x, ${re()}`, () => Math.log10(a.viscosity), (x) => { a.viscosity = 10 ** x; });
    airSlider('confinement', 'Vorticity confinement', (x) => x.toFixed(2));
    airSlider('iterations', 'Pressure iterations', String);

    need('#drs', HTMLButtonElement).addEventListener('click', () => this.toggleDrs());
    need('#skirts', HTMLButtonElement).addEventListener('click', () => this.toggleSkirts());
    need('#tracers', HTMLButtonElement).addEventListener('click', () => this.toggleTracers());
    need('#copy-link', HTMLButtonElement).addEventListener('click', () => void this.copyLink());
    need('#polar-toggle', HTMLButtonElement).addEventListener('click', () => this.openPolar(need('#polar-body', HTMLElement).hidden !== false));
    need('#polar-run', HTMLButtonElement).addEventListener('click', () => (this.sweep ? this.stopSweep() : this.startSweep()));
    need('#polar-csv', HTMLButtonElement).addEventListener('click', () => this.exportCsv());
    need('#pause', HTMLButtonElement).addEventListener('click', () => this.togglePause());
    need('#reset', HTMLButtonElement).addEventListener('click', () => {
      this.flow.reset();
      this.average.disturb(true);
      this.geometryDirty = true;
      this.sweep?.run.restartPoint();
    });
    need('#export', HTMLButtonElement).addEventListener('click', () => this.exportPng());
    need('#pin', HTMLButtonElement).addEventListener('click', () => this.pinBaseline());
    need('#unpin', HTMLButtonElement).addEventListener('click', () => this.clearBaseline());
    need('#show-taps', HTMLInputElement).addEventListener('change', (e) => (this.showTaps = (e.target as HTMLInputElement).checked));
    need('#show-arrows', HTMLInputElement).addEventListener('change', (e) => (this.showArrows = (e.target as HTMLInputElement).checked));

    const quality = need('#quality', HTMLSelectElement);
    quality.value = this.autoQuality ? 'auto' : this.quality;
    quality.disabled = this.flow instanceof CpuBackend;
    quality.addEventListener('change', () => {
      this.autoQuality = quality.value === 'auto';
      this.setQuality(this.autoQuality ? 'high' : (quality.value as Quality));
    });

    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
      button.addEventListener('click', () => {
        this.tool = button.dataset.tool as Tool;
        this.updateControls();
      });
    }
    const edit = (selector: string, action: () => void) =>
      need(selector, HTMLButtonElement).addEventListener('click', () => {
        action();
        this.sculptChanged();
      });
    edit('#sculpt-smooth', () => this.sculpt.smooth());
    edit('#sculpt-clear', () => this.sculpt.clear());
    edit('#sculpt-seed', () => (this.profile === 'truck' ? this.sculpt.seedSpoiler() : this.sculpt.seed()));

    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const onButton = e.target instanceof HTMLButtonElement || e.target instanceof HTMLSelectElement || (e.target instanceof HTMLInputElement && e.target.type === 'checkbox');
      if (e.key >= '1' && e.key <= '5') this.setMode(MODES[+e.key - 1].id);
      else if (e.key === 'd' && this.hasWing) this.toggleDrs();
      else if (e.key === 'k' && this.profile === 'fancar') this.toggleSkirts();
      else if (e.key === 'p') this.toggleTracers();
      else if (e.key === 'b') this.pinBaseline();
      else if (e.key === ' ' && !onButton) {
        e.preventDefault();
        this.togglePause();
      }
    });
    this.showMode('smoke');
  }

  /** Setup sliders depend on the profile, so they are rebuilt with it. */
  private updateControls(): void {
    const pressed = (selector: string, test: (b: HTMLButtonElement) => boolean) =>
      document.querySelectorAll<HTMLButtonElement>(selector).forEach((b) => b.setAttribute('aria-pressed', String(test(b))));
    pressed('[data-profile]', (b) => b.dataset.profile === this.profile);
    pressed('[data-tool]', (b) => b.dataset.tool === this.tool);

    const { controls } = profileInfo(this.profile);
    const isCar = controls.includes('rideHeight');
    const { painting } = this;
    const lift = this.profile === 'airfoil';
    need('#sculpt-tools', HTMLElement).hidden = !painting;
    if (painting) text('#sculpt-seed', painting.seed);
    need('#drs', HTMLElement).hidden = !this.hasWing;
    need('#skirts', HTMLElement).hidden = this.profile !== 'fancar';
    need('#balance', HTMLElement).hidden = !isCar;
    need('#label-down', HTMLElement).textContent = lift ? 'Lift per m' : 'Downforce';
    text('#parts-unit', lift ? 'N, lift / drag' : 'N, down / drag');
    need('#trace-down', HTMLElement).textContent = lift ? 'Lift' : 'Downforce';
    need('#compare-down', HTMLElement).textContent = lift ? 'Lift kg' : 'Downforce kg';
    need('#label-cl', HTMLElement).innerHTML = lift ? 'C<sub>L</sub>' : '&minus;C<sub>L</sub>';
    this.showSwitches();

    const p = this.aero;
    const specs = controls.map((key): SliderSpec => ({
      key, ...SLIDERS[key], ...SETUP_RANGES[key], get: () => p[key],
      // A sweep puts the slider back when it stops, so it has to stop before the new value is set.
      set: (x) => { this.stopSweep(); p[key] = x; this.changed(); },
    }));
    if (lift) {
      for (const [key, label] of [['m', 'Camber'], ['p', 'Camber position'], ['t', 'Thickness']] as const)
        specs.push({
          key: `naca-${key}`, label, ...NACA_RANGES[key], format: (x) => `${x}%`, get: () => Math.round(p.naca[key] * 100),
          set: (x) => { p.naca = { ...p.naca, [key]: x / 100 }; this.changed(); },
        });
    }
    if (painting) {
      specs.push({
        key: 'brush', label: 'Brush radius', ...BRUSH, format: (x) => `${Math.round(x * 100)} cm`,
        get: () => painting.brush, set: (x) => { painting.brush = x; },
      });
    }
    this.sliders = specs.map(createSlider);
    need('#setup-sliders', HTMLElement).replaceChildren(...this.sliders.map((s) => s.element));
    this.showPolar();
  }

  private get hasWing(): boolean {
    return profileInfo(this.profile).controls.includes('wingAngle');
  }

  private toggleDrs(): void {
    this.aero.drs = !this.aero.drs;
    this.showSwitches();
    this.changed();
  }

  private toggleSkirts(): void {
    this.aero.skirts = !this.aero.skirts;
    this.showSwitches();
    this.changed();
  }

  private showSwitches(): void {
    need('#drs', HTMLElement).setAttribute('aria-pressed', String(this.aero.drs));
    text('#drs-state', this.aero.drs ? 'Open' : 'Closed');
    need('#skirts', HTMLElement).setAttribute('aria-pressed', String(this.aero.skirts));
    text('#skirts-state', this.aero.skirts ? 'Sealed' : 'Raised');
  }

  private toggleTracers(): void {
    this.showTracers = !this.showTracers;
    this.showMode(this.mode);
    this.syncHash();
  }

  private togglePause(): void {
    this.paused = !this.paused;
    const button = need('#pause', HTMLElement);
    button.setAttribute('aria-pressed', String(this.paused));
    button.textContent = this.paused ? 'Resume' : 'Pause';
  }

  private setMode(mode: ModeId): void {
    this.showMode(mode);
    this.syncHash();
  }

  private showMode(mode: ModeId): void {
    this.mode = mode;
    need('#tracers', HTMLElement).setAttribute('aria-pressed', String(this.showTracers));
    document.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    const legend = need('#legend', HTMLElement);
    legend.replaceChildren();
    for (const { from, to, gradient } of this.showTracers ? [LEGENDS[mode], TRACER_LEGEND] : [LEGENDS[mode]]) {
      const entry = document.createElement('span');
      entry.append(from);
      if (gradient) {
        const ramp = document.createElement('i');
        ramp.style.background = `linear-gradient(90deg, ${gradient})`;
        entry.append(ramp, to);
      }
      legend.append(entry);
    }
  }

  // ---------------------------------------------------------------- pointer

  private bindStage(): void {
    const at = (e: PointerEvent): Vec => {
      const r = this.flowCanvas.getBoundingClientRect();
      return this.view.toWorld((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    };
    this.flowCanvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.flowCanvas.setPointerCapture(e.pointerId);
      const p = at(e);
      this.stroke = { at: p, last: p, color: WAND_COLORS[this.strokes++ % WAND_COLORS.length] };
      this.applyBrush(p, p);
    });
    this.flowCanvas.addEventListener('pointermove', (e) => {
      if (!this.stroke) return;
      const p = at(e);
      this.applyBrush(this.stroke.at, p);
      this.stroke.at = p;
    });
    const end = () => (this.stroke = null);
    this.flowCanvas.addEventListener('pointerup', end);
    this.flowCanvas.addEventListener('pointercancel', end);
  }

  /** The painting under the brush, or null when the pointer draws smoke. */
  private get canvas(): Painting | null {
    return this.tool === 'smoke' ? null : this.painting;
  }

  private applyBrush(from: Vec, to: Vec): void {
    const { canvas } = this;
    if (!canvas) return;
    canvas.field.stroke(from, to, canvas.brush, this.tool === 'erase');
    this.sculptChanged();
  }

  private takeWand(): WandStroke | null {
    if (!this.stroke || this.canvas) return null;
    const { at, last, color } = this.stroke;
    this.stroke.last = at;
    return { ax: last.x, ay: last.y, bx: at.x, by: at.y, radius: 0.035, color };
  }

  // ---------------------------------------------------------------- frame

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    if (this.gl.isContextLost()) return;
    const elapsed = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    this.trackSpeed(elapsed);
    this.resize();
    if (this.geometryDirty) this.rebuild();

    // One 60 Hz tick per frame at most: a slow GPU runs in slow motion instead of falling behind.
    this.debt = Math.min(this.debt + elapsed, FRAME * 1.5);
    if (!this.paused && this.debt >= FRAME * 0.9) {
      this.debt = Math.max(0, this.debt - FRAME);
      this.advance();
    }
    this.drawFlow();
    this.drawMarks();

    if (now >= this.nextReadout) {
      this.nextReadout = now + 120;
      this.updateReadout();
      this.drawPolar();
    }
    if (!this.paused && this.telemetry && now >= this.nextHistory) {
      this.nextHistory = now + 100;
      this.history.push(this.tracePoint(this.telemetry));
      this.history.draw(this.baseline ? this.tracePoint(this.baseline.telemetry) : null);
    }
  }

  private drawFlow(): void {
    this.display.render(this.flow, this.view, { mode: this.mode, arrows: this.showArrows, sculpt: this.painting !== null, belt: this.belt });
    if (this.showTracers) this.tracers.draw(this.flow, this.view);
  }

  private advance(): void {
    const params = flowParams(this.flow.grid, this.air);
    const wand = this.takeWand();
    const travel = stepLength(this.air.wind);
    for (let i = 0; i < SUBSTEPS; i++) {
      this.flow.step(params, wand);
      if (this.showTracers) this.tracers.step(this.flow, travel, FRAME / SUBSTEPS);
    }
    this.steps += SUBSTEPS;
    this.belt += SUBSTEPS * travel;

    const samples = this.flow.takeSurface();
    if (samples) {
      // A slow GPU returns samples only every few frames, so count the time that really passed.
      this.measure(samples, params.nu, this.steps - this.measuredAt);
      this.measuredAt = this.steps;
    } else if (!this.list.count) {
      this.average.disturb(true);
      this.measuredAt = this.steps;
    }
    this.flow.requestSurface();
    if (!this.list.count) this.telemetry = toTelemetry({ drag: 0, lift: 0, frontLoad: null, parts: [], separation: 0 }, this.model, this.air.wind);
  }

  private measure(samples: Float32Array, nu: number, steps: number): void {
    const forces = integrateSurface(this.list, samples, this.model, this.mask, nu);
    if (!Number.isFinite(forces.drag + forces.lift)) {
      // A diverged field never recovers by itself.
      this.flow.reset();
      this.average.disturb(true);
      this.sweep?.run.restartPoint();
      return;
    }
    const mean = this.average.push(forces, (steps / SUBSTEPS) * FRAME);
    this.telemetry = mean && toTelemetry(mean, this.model, this.air.wind);
    this.taps.forEach((tap, i) => (this.tapCp[i] += 0.15 * (tapPressure(tap, samples) - this.tapCp[i])));
    if (this.sweep?.run.push(forces, steps * stepLength(this.air.wind))) {
      if (this.sweep.run.angle === null) this.stopSweep();
      else this.setSweepAngle();
      this.showPolar();
    }
  }

  private resize(): void {
    const ratio = Math.min(devicePixelRatio, 2);
    const w = Math.max(1, Math.round(this.stage.clientWidth * ratio));
    const h = Math.max(1, Math.round(this.stage.clientHeight * ratio));
    if (this.flowCanvas.width === w && this.flowCanvas.height === h) return;
    for (const c of [this.flowCanvas, this.carCanvas, this.marksCanvas]) {
      c.width = w;
      c.height = h;
    }
    this.view.resize(w, h);
    this.carDirty = true;
  }

  private drawMarks(): void {
    if (this.carDirty) {
      this.carDirty = false;
      drawCar(this.carCtx, this.view, this.model);
    }
    const ctx = this.marksCtx;
    ctx.clearRect(0, 0, this.view.canvasWidth, this.view.canvasHeight);
    drawWheels(ctx, this.view, this.model, this.belt);
    if (this.baseline) drawGhost(ctx, this.view, this.baseline.parts);
    if (this.showTaps) drawPressure(ctx, this.view, this.taps.map((t, i) => ({ ...t, cp: this.tapCp[i] })));
  }

  // ---------------------------------------------------------------- readouts

  private fps(): number {
    if (!this.frameTimes.length) return 0;
    return this.frameTimes.length / this.frameTimes.reduce((a, b) => a + b, 0);
  }

  private trackSpeed(elapsed: number): void {
    if (elapsed <= 0 || elapsed > 2) return;
    this.frameTimes.push(elapsed);
    if (this.frameTimes.length < 120) return;
    const slow = this.fps() < 45;
    this.frameTimes.splice(0, 60);
    if (!slow || !this.autoQuality || !(this.flow instanceof GpuSolver)) return;
    const order: Quality[] = ['low', 'medium', 'high', 'ultra'];
    const index = order.indexOf(this.quality);
    if (index > 0) this.setQuality(order[index - 1]);
  }

  private tracePoint(t: Telemetry) {
    return { downforce: this.vertical(t) * 9.81, drag: t.dragN };
  }

  /** Kilograms in the direction the profile is meant to push. */
  private vertical(t: Telemetry): number {
    return this.profile === 'airfoil' ? -t.downforceKg : t.downforceKg;
  }

  private updateReadout(): void {
    const { width, height } = this.flow.grid;
    text('#perf', `${Math.round(this.fps())} fps   ${width} x ${height}   ${this.flow.label}`);
    const state = need('#chip-state', HTMLElement);
    state.textContent = this.paused ? 'Paused' : this.average.settledFor < 3 ? 'Settling' : 'Steady average';
    const t = this.telemetry;
    if (!t) {
      for (const id of ['#t-down', '#t-drag', '#t-ld', '#t-cd', '#t-cl', '#t-front', '#t-rear']) text(id, '\u2013');
      return;
    }
    const lift = this.profile === 'airfoil';
    text('#t-down', fixed(this.vertical(t), 0));
    text('#t-drag', fixed(t.dragN, 0));
    text('#t-ld', fixed(t.efficiency, 2));
    text('#t-cd', fixed(t.cd, 3));
    text('#t-cl', fixed(lift ? t.cl : -t.cl, 3));
    const front = t.frontBalance;
    text('#t-front', front === null ? '\u2013' : `${front.toFixed(0)}%`);
    text('#t-rear', front === null ? '\u2013' : `${(100 - Number(front.toFixed(0))).toFixed(0)}%`);
    need('#balance-bar', HTMLElement).style.width = `${Math.min(100, Math.max(0, front ?? 50))}%`;
    this.updateParts(t);
    this.updateStall(t);
    this.updateCompare(t);
  }

  private updateParts(t: Telemetry): void {
    const q = t.cd !== 0 ? t.dragN / (t.cd * this.model.refArea) : 0;
    const totals = new Map<string, { down: number; drag: number }>();
    for (const p of t.parts) {
      const sum = totals.get(p.name) ?? { down: 0, drag: 0 };
      sum.down += (this.profile === 'airfoil' ? p.lift : -p.lift) * q;
      sum.drag += p.drag * q;
      totals.set(p.name, sum);
    }
    need('#parts', HTMLElement).replaceChildren(
      ...[...totals].map(([name, { down, drag }]) => {
        const li = document.createElement('li');
        const cells = [fixed(down, 0), fixed(drag, 0)].map((s) => {
          const span = document.createElement('span');
          span.textContent = s;
          return span;
        });
        li.append(name, ...cells);
        return li;
      }),
    );
  }

  private updateStall(t: Telemetry): void {
    const chip = need('#chip-stall', HTMLElement);
    chip.hidden = this.profile !== 'airfoil';
    if (chip.hidden) return;
    const share = Math.round(t.separation * 100);
    const state = share > 45 ? 'Stalled' : share > 12 ? 'Separating' : 'Attached';
    chip.textContent = `${this.model.label}: ${state}, ${share}% reversed`;
    chip.className = `chip ${share > 45 ? 'bad' : share > 12 ? 'warn' : 'good'}`;
  }

  // ---------------------------------------------------------------- A/B

  private pinBaseline(): void {
    if (!this.telemetry) return;
    this.baseline = { telemetry: structuredClone(this.telemetry), parts: this.model.parts, profile: this.profile };
    need('#pin', HTMLElement).textContent = 'Pin again';
    need('#unpin', HTMLElement).hidden = false;
    need('#compare', HTMLElement).hidden = false;
    need('#compare-empty', HTMLElement).hidden = true;
    this.updateCompare(this.telemetry);
  }

  private clearBaseline(): void {
    this.baseline = null;
    need('#pin', HTMLElement).textContent = 'Pin baseline';
    need('#unpin', HTMLElement).hidden = true;
    need('#compare', HTMLElement).hidden = true;
    need('#compare-empty', HTMLElement).hidden = false;
  }

  private updateCompare(live: Telemetry): void {
    if (!this.baseline) return;
    const a = this.baseline.telemetry;
    const d = compareSetups(a, live);
    const row = (key: string, from: number, to: number, delta: number, digits: number, moreIsBetter: boolean) => {
      text(`#a-${key}`, fixed(from, digits));
      text(`#b-${key}`, fixed(to, digits));
      const cell = need(`#d-${key}`, HTMLElement);
      cell.textContent = signed(delta, digits);
      const flat = Number(Math.abs(delta).toFixed(digits)) === 0;
      cell.className = flat ? '' : delta > 0 === moreIsBetter ? 'better' : 'worse';
    };
    const sign = this.profile === 'airfoil' ? -1 : 1;
    row('down', this.vertical(a), this.vertical(live), sign * d.downforceKg, 0, true);
    row('drag', a.dragN, live.dragN, d.dragN, 0, false);
    row('ld', a.efficiency, live.efficiency, d.efficiency, 2, true);
  }

  // ---------------------------------------------------------------- polar sweep

  private startSweep(): void {
    this.stopSweep();
    const range = SWEEPS.find((s) => profileInfo(this.profile).controls.includes(s.key));
    if (!range) return;
    const { key } = range;
    const run = new PolarSweep(sweepAngles(range.from, range.to, SWEEP_POINTS), (f) => toTelemetry(f, this.model, this.air.wind));
    this.polar = { profile: this.profile, setup: encodeSetup(this.setup), wind: this.air.wind, key, points: run.points };
    this.sweep = { run, key, restore: this.aero[key] };
    this.setSweepAngle();
    if (this.paused) this.togglePause();
    this.openPolar(true);
    this.showPolar();
  }

  private setSweepAngle(): void {
    const { sweep } = this;
    if (!sweep || sweep.run.angle === null) return;
    this.aero[sweep.key] = sweep.run.angle;
    this.geometryDirty = true;
    this.average.disturb();
    this.sliders.forEach((s) => s.refresh());
  }

  /** Ends the sweep, keeps the angles it finished and puts the slider back. */
  private stopSweep(): void {
    const { sweep } = this;
    if (!sweep) return;
    this.sweep = null;
    this.aero[sweep.key] = sweep.restore;
    this.geometryDirty = true;
    this.average.disturb();
    this.sliders.forEach((s) => s.refresh());
    this.showPolar();
  }

  private openPolar(open: boolean): void {
    need('#polar-body', HTMLElement).hidden = !open;
    need('#polar-toggle', HTMLElement).setAttribute('aria-expanded', String(open));
    this.drawPolar();
  }

  /** Buttons, heading and table. The curve itself is redrawn with the readouts. */
  private showPolar(): void {
    const { polar, sweep } = this;
    const range = SWEEPS.find((s) => s.key === polar?.key);
    const runnable = SWEEPS.some((s) => profileInfo(this.profile).controls.includes(s.key));
    const run = need('#polar-run', HTMLButtonElement);
    run.textContent = sweep ? 'Stop sweep' : 'Run polar sweep';
    run.disabled = !runnable;
    run.title = runnable ? '' : 'This profile has no wing to sweep';
    need('#polar-csv', HTMLButtonElement).disabled = !polar?.points.length;
    need('#polar-progress', HTMLElement).hidden = !sweep;
    need('#polar-empty', HTMLElement).hidden = polar !== null;
    need('#polar-result', HTMLElement).hidden = polar === null;
    const peak = polar && peakEfficiency(polar.points);
    text('#polar-title', polar && range ? `${profileInfo(polar.profile).name}, ${range.label.toLowerCase()}, ${polar.wind} km/h` : '');
    text('#polar-peak', peak ? `Peak L/D ${fixed(peak.telemetry.efficiency, 2)} at ${degrees(peak.angle)}` : '');
    if (!polar) return;
    const airfoil = polar.key === 'aoa';
    need('#polar-cl', HTMLElement).innerHTML = airfoil ? 'C<sub>L</sub>' : '&minus;C<sub>L</sub>';
    need('#polar-rows', HTMLElement).replaceChildren(
      ...polar.points.map((p) => {
        const { cd, cl, efficiency } = p.telemetry;
        const row = document.createElement('tr');
        row.className = p === peak ? 'peak' : '';
        row.append(
          ...[degrees(p.angle), fixed(cd, 3), fixed(airfoil ? cl : -cl, 3), fixed(efficiency, 2)].map((value, i) => {
            const cell = document.createElement(i ? 'td' : 'th');
            cell.textContent = value;
            return cell;
          }),
        );
        return row;
      }),
    );
  }

  private drawPolar(): void {
    const { polar, sweep } = this;
    if (sweep) {
      const { run } = sweep;
      text('#polar-progress', `${degrees(run.angle ?? 0)}, ${Math.min(run.points.length + 1, run.angles.length)} of ${run.angles.length}`);
      need('#polar', HTMLElement).style.setProperty('--progress', `${100 * run.progress}%`);
    }
    if (!polar || need('#polar-body', HTMLElement).hidden) return;
    drawPolar(need('#polar-curve', HTMLCanvasElement), {
      points: polar.points, partial: sweep?.run.partial ?? null, peak: peakEfficiency(polar.points), airfoil: polar.key === 'aoa',
    });
  }

  // ---------------------------------------------------------------- export

  private exportCsv(): void {
    const { polar } = this;
    if (!polar?.points.length) return;
    save(new Blob([polarCsv(polar)], { type: 'text/csv' }), `aero-tunnel-${polar.profile}-polar.csv`);
  }

  private exportPng(): void {
    const { canvasWidth: w, canvasHeight: h } = this.view;
    const strip = Math.round(h * 0.085);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h + strip;
    const ctx = context2d(out);
    // The drawing buffer is only readable in the task that drew it.
    this.drawFlow();
    for (const c of [this.flowCanvas, this.carCanvas, this.marksCanvas]) ctx.drawImage(c, 0, 0);
    ctx.fillStyle = '#0c0e10';
    ctx.fillRect(0, h, w, strip);
    const t = this.telemetry;
    const { name } = profileInfo(this.profile);
    const facts = t
      ? [`${this.air.wind} km/h`, `${this.profile === 'airfoil' ? 'Lift' : 'Downforce'} ${fixed(this.vertical(t), 0)} kg`, `Drag ${fixed(t.dragN, 0)} N`, `L/D ${fixed(t.efficiency, 2)}`, `CD ${fixed(t.cd, 3)}`]
      : [];
    ctx.fillStyle = '#e9edf0';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.round(strip * 0.42)}px "Barlow Condensed", sans-serif`;
    ctx.fillText(['AERO TUNNEL', this.model.label || name, ...facts].join('    '), strip * 0.4, h + strip / 2, w - strip * 0.8);
    out.toBlob((blob) => {
      if (blob) save(blob, `aero-tunnel-${this.profile}-${this.mode}.png`);
    }, 'image/png');
  }
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw on a canvas.');
  return ctx;
}

function text(selector: string, value: string): void {
  need(selector, HTMLElement).textContent = value;
}

function save(blob: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

function degrees(x: number): string {
  return `${String(x).replace('-', '\u2212')}\u00b0`;
}

/** Fixed decimals with a real minus sign, and never "-0". */
function fixed(value: number, digits: number): string {
  const s = value.toFixed(digits);
  return Number(s) === 0 ? (0).toFixed(digits) : s.replace('-', '\u2212');
}

/** Small side view for the profile buttons, from the same outlines the solver uses. */
function silhouette(id: ProfileId): string {
  const model = buildModel(id, { ...DEFAULT_PARAMS, ...profileInfo(id).defaults });
  const box = id === 'airfoil' ? [2.3, 1.1, 2.3, 0.9] : id === 'truck' ? [1.6, 0, 6, 1.75] : [1.6, 0, 5.7, 1.6];
  const top = box[1] + box[3];
  const path = (points: readonly Vec[]) => `<path d="M${points.map((p) => `${p.x.toFixed(2)} ${(top - p.y).toFixed(2)}`).join('L')}Z"/>`;
  const shapes =
    id === 'sculpt'
      ? '<path d="M2.2 1.5C2.4 .9 3 1.1 3.6 .7S4.9 .2 5.4 .6 6.9 1 6.7 1.4 3 1.7 2.2 1.5Z"/>'
      : model.parts.map((p) => path(p.poly)).join('') + model.wheels.map((w) => `<circle cx="${w.x}" cy="${top - w.y}" r="${w.r}"/>`).join('');
  return `<svg viewBox="${box[0]} 0 ${box[2]} ${box[3]}" aria-hidden="true">${shapes}</svg>`;
}
