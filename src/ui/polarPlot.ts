import type { PolarPoint } from '../cfd/polar';
import { fitCanvas } from './dom';

/** Round values that cover lo..hi in about `count` steps. */
export function axisTicks(lo: number, hi: number, count: number): number[] {
  const raw = (hi - lo) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = magnitude * ([1, 2, 5, 10].find((m) => m * magnitude >= raw) ?? 10);
  const out: number[] = [];
  for (let n = Math.ceil(lo / step - 1e-9); n * step <= hi + step * 1e-9; n++) out.push(Number((n * step).toFixed(6)));
  return out;
}

/** Widened so that a flat curve is not blown up into noise. */
function span(values: number[], least: number): [number, number] {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = Math.max((hi - lo) * 0.14, (least - (hi - lo)) / 2);
  return [lo - pad, hi + pad];
}

const FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

/** Drag polar: CD across, CL up (downforce for cars), one dot per angle. */
export function drawPolar(canvas: HTMLCanvasElement, o: { points: readonly PolarPoint[]; partial: PolarPoint | null; peak: PolarPoint | null; airfoil: boolean }): void {
  const fitted = fitCanvas(canvas);
  if (!fitted) return;
  const { ctx, w, h, ratio } = fitted;
  const all = o.partial ? [...o.points, o.partial] : o.points;
  if (!all.length) return;
  const cl = (p: PolarPoint) => (o.airfoil ? p.telemetry.cl : -p.telemetry.cl);
  const [x0, x1] = span(all.map((p) => p.telemetry.cd), 0.06);
  const [y0, y1] = span(all.map(cl), 0.2);
  const left = 46 * ratio;
  const right = w - 14 * ratio;
  const top = 12 * ratio;
  const bottom = h - 32 * ratio;
  const px = (p: PolarPoint) => left + ((p.telemetry.cd - x0) / (x1 - x0)) * (right - left);
  const py = (p: PolarPoint) => bottom - ((cl(p) - y0) / (y1 - y0)) * (bottom - top);

  ctx.font = `500 ${12 * ratio}px ${FONT}`;
  ctx.lineWidth = ratio;
  ctx.strokeStyle = '#272c31';
  ctx.fillStyle = '#98a2ab';
  const label = (value: number) => String(value).replace('-', '\u2212');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.beginPath();
  for (const t of axisTicks(x0, x1, 7)) {
    const x = left + ((t - x0) / (x1 - x0)) * (right - left);
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.fillText(label(t), x, bottom + 4 * ratio);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const t of axisTicks(y0, y1, 4)) {
    const y = bottom - ((t - y0) / (y1 - y0)) * (bottom - top);
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.fillText(label(t), left - 6 * ratio, y);
  }
  ctx.stroke();
  ctx.fillStyle = '#e9edf0';
  ctx.textBaseline = 'bottom';
  ctx.fillText('CD', right, h - 1 * ratio);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(o.airfoil ? 'CL' : '\u2212CL', 2 * ratio, 2 * ratio);

  ctx.strokeStyle = '#52d3ff';
  ctx.lineWidth = 2 * ratio;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  o.points.forEach((p, i) => (i ? ctx.lineTo(px(p), py(p)) : ctx.moveTo(px(p), py(p))));
  ctx.stroke();

  const dot = (p: PolarPoint, r: number) => {
    ctx.beginPath();
    ctx.arc(px(p), py(p), r * ratio, 0, Math.PI * 2);
  };
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const p of o.points) {
    ctx.fillStyle = '#52d3ff';
    dot(p, 3.5);
    ctx.fill();
    ctx.fillStyle = '#c9d0d6';
    ctx.fillText(`${label(p.angle)}\u00b0`, px(p) + 7 * ratio, py(p) + 8 * ratio);
  }
  if (o.partial) {
    ctx.strokeStyle = '#e9edf0';
    ctx.lineWidth = 1.5 * ratio;
    dot(o.partial, 4);
    ctx.stroke();
  }
  if (o.peak) {
    ctx.strokeStyle = ctx.fillStyle = '#ffc24b';
    ctx.lineWidth = 2 * ratio;
    dot(o.peak, 8);
    ctx.stroke();
    ctx.font = `600 ${13 * ratio}px ${FONT}`;
    ctx.textAlign = px(o.peak) > (left + right) / 2 ? 'right' : 'left';
    ctx.textBaseline = 'middle';
    const side = ctx.textAlign === 'right' ? -1 : 1;
    ctx.fillText(`Peak L/D ${label(Number(o.peak.telemetry.efficiency.toFixed(2)))}`, px(o.peak) + side * 13 * ratio, py(o.peak) - 9 * ratio);
  }
}
