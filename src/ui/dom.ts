/** Typed lookup of an element the page cannot work without. */
export function need<T extends Element>(selector: string, type: new () => T): T {
  const el = document.querySelector(selector);
  if (!(el instanceof type)) throw new Error(`Missing ${selector}`);
  return el;
}

/** Matches a canvas to its size on the page and clears it; null while it is hidden. */
export function fitCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number; ratio: number } | null {
  const ratio = Math.min(devicePixelRatio, 2);
  const w = Math.round(canvas.clientWidth * ratio);
  const h = Math.round(canvas.clientHeight * ratio);
  const ctx = canvas.getContext('2d');
  if (!w || !h || !ctx) return null;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h, ratio };
}

export interface SliderSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  format(value: number): string;
  get(): number;
  set(value: number): void;
}

export interface Slider {
  element: HTMLElement;
  refresh(): void;
}

export function createSlider(spec: SliderSpec): Slider {
  const element = document.createElement('label');
  element.className = 'slider';
  const name = document.createElement('span');
  name.textContent = spec.label;
  const output = document.createElement('output');
  const input = document.createElement('input');
  input.type = 'range';
  input.min = String(spec.min);
  input.max = String(spec.max);
  input.step = String(spec.step);
  input.dataset.control = spec.key;
  element.append(name, output, input);
  const show = () => {
    const value = spec.get();
    output.textContent = spec.format(value);
    input.setAttribute('aria-valuetext', output.textContent);
    input.style.setProperty('--fill', `${(100 * (value - spec.min)) / (spec.max - spec.min)}%`);
  };
  const refresh = () => {
    input.value = String(spec.get());
    show();
  };
  input.addEventListener('input', () => {
    spec.set(input.valueAsNumber);
    refresh();
  });
  refresh();
  return { element, refresh };
}
