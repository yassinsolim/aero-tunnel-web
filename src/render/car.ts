import type { Fan, Model, Part, ProfileId } from '../geometry/profiles';
import { bounds, type Vec } from '../geometry/vec';
import type { View } from './view';

type Ctx = CanvasRenderingContext2D;

/** Paint from sky side to sill: highlight, colour, shade. */
const PAINT: Partial<Record<ProfileId, readonly [string, string, string]>> = {
  coupe: ['#eef2f4', '#8d979f', '#2b3136'],
  gt3: ['#ffc08a', '#e0560f', '#4a1a05'],
  formula: ['#f2f6fa', '#3a6ea8', '#0d1e36'],
  prototype: ['#e9f0dc', '#6f8a3c', '#1b2611'],
  airfoil: ['#e6eaed', '#7d868d', '#272c30'],
};

let weave: HTMLCanvasElement | null = null;
function carbon(ctx: Ctx): CanvasPattern | string {
  if (!weave) {
    weave = document.createElement('canvas');
    weave.width = weave.height = 8;
    const w = weave.getContext('2d');
    if (!w) return '#15181b';
    w.fillStyle = '#14171a';
    w.fillRect(0, 0, 8, 8);
    w.fillStyle = '#20252a';
    w.fillRect(0, 0, 4, 4);
    w.fillRect(4, 4, 4, 4);
  }
  return ctx.createPattern(weave, 'repeat') ?? '#15181b';
}

function trace(ctx: Ctx, view: View, points: readonly Vec[], close = true): void {
  ctx.beginPath();
  points.forEach((p, i) => {
    const q = view.toCanvas(p);
    if (i) ctx.lineTo(q.x, q.y);
    else ctx.moveTo(q.x, q.y);
  });
  if (close) ctx.closePath();
}

function paintBody(ctx: Ctx, view: View, model: Model, part: Part): void {
  const b = bounds(part.poly);
  const px = view.scale;
  const top = view.toCanvas({ x: 0, y: b.maxY }).y;
  const bottom = view.toCanvas({ x: 0, y: b.minY }).y;
  const [light, mid, dark] = PAINT[model.profile] ?? ['#ccc', '#888', '#333'];
  const g = ctx.createLinearGradient(0, top, 0, bottom);
  g.addColorStop(0, light);
  g.addColorStop(0.22, mid);
  g.addColorStop(0.5, mid);
  g.addColorStop(0.56, light);
  g.addColorStop(0.62, mid);
  g.addColorStop(1, dark);

  ctx.save();
  trace(ctx, view, part.poly);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.clip();
  if (model.profile !== 'airfoil') {
    const sill = view.toCanvas({ x: 0, y: b.minY + 0.15 }).y;
    ctx.fillStyle = carbon(ctx);
    ctx.fillRect(0, sill, view.canvasWidth, view.canvasHeight);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(0, sill, view.canvasWidth, Math.max(1, 0.006 * px));
    for (const w of model.wheels) {
      const c = view.toCanvas(w);
      ctx.beginPath();
      ctx.arc(c.x, c.y, w.r * 1.13 * px, 0, Math.PI * 2);
      ctx.fillStyle = '#07080a';
      ctx.fill();
    }
  }
  // Rim light along the upper skin, from a clipped stroke shifted down.
  ctx.translate(0, 0.008 * px);
  trace(ctx, view, part.poly);
  ctx.lineWidth = 0.018 * px;
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.stroke();
  ctx.restore();
  trace(ctx, view, part.poly);
  ctx.lineWidth = Math.max(1, 0.007 * px);
  ctx.strokeStyle = 'rgba(4,5,7,0.9)';
  ctx.stroke();
}

function paintWing(ctx: Ctx, view: View, part: Part): void {
  trace(ctx, view, part.poly);
  ctx.fillStyle = carbon(ctx);
  ctx.fill();
  ctx.lineWidth = Math.max(1, 0.008 * view.scale);
  ctx.strokeStyle = part.name === 'Splitter' ? '#5d666e' : '#d9dfe3';
  ctx.stroke();
}

function paintDetails(ctx: Ctx, view: View, model: Model, front: boolean): void {
  const px = view.scale;
  for (const d of model.details) {
    const inFront = d.kind !== 'mount' && d.kind !== 'endplate' && d.kind !== 'helmet';
    if (inFront !== front) continue;
    if (d.kind === 'helmet') {
      const c = view.toCanvas(d.points[0]);
      const r = d.points[1].x * px;
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#e7b416';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(c.x, c.y, r * 0.98, Math.PI * 0.86, Math.PI * 1.22);
      ctx.lineWidth = r * 0.5;
      ctx.strokeStyle = '#0d1013';
      ctx.stroke();
      continue;
    }
    const open = d.kind === 'line' || d.kind === 'halo' || d.kind === 'mount';
    trace(ctx, view, d.points, !open);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (d.kind === 'glass') {
      const b = bounds(d.points);
      const g = ctx.createLinearGradient(0, view.toCanvas({ x: 0, y: b.maxY }).y, 0, view.toCanvas({ x: 0, y: b.minY }).y);
      g.addColorStop(0, '#5b6a75');
      g.addColorStop(0.35, '#1b242b');
      g.addColorStop(1, '#0a0e12');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.lineWidth = 0.01 * px;
      ctx.strokeStyle = 'rgba(5,7,9,0.9)';
      ctx.stroke();
    } else if (d.kind === 'panel') {
      ctx.fillStyle = carbon(ctx);
      ctx.fill();
    } else if (d.kind === 'light') {
      ctx.fillStyle = bounds(d.points).minX < 3.5 ? '#eaf6ff' : '#ff2b1c';
      ctx.fill();
    } else if (d.kind === 'endplate') {
      ctx.fillStyle = 'rgba(150,165,176,0.16)';
      ctx.fill();
      ctx.lineWidth = Math.max(1, 0.006 * px);
      ctx.strokeStyle = 'rgba(215,224,230,0.55)';
      ctx.stroke();
    } else {
      ctx.lineWidth = (d.kind === 'line' ? 0.007 : d.kind === 'halo' ? 0.045 : 0.035) * px;
      ctx.strokeStyle = d.kind === 'line' ? 'rgba(5,7,9,0.55)' : '#272d33';
      ctx.stroke();
    }
  }
}

/** Everything that only changes with the setup. */
export function drawCar(ctx: Ctx, view: View, model: Model): void {
  ctx.clearRect(0, 0, view.canvasWidth, view.canvasHeight);
  if (model.profile === 'sculpt') return;
  if (model.wheels.length) {
    // Contact shadow on the belt.
    const b = bounds(model.parts[0].poly);
    const c = view.toCanvas({ x: (b.minX + b.maxX) / 2, y: -0.03 });
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, 'rgba(0,0,0,0.75)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.scale((b.maxX - b.minX) * 0.58 * view.scale, 0.09 * view.scale);
    ctx.fillStyle = g;
    ctx.fillRect(-1, -0.33, 2, 1.33);
    ctx.restore();
  }
  paintDetails(ctx, view, model, false);
  const [body, ...rest] = model.parts;
  paintBody(ctx, view, model, body);
  paintDetails(ctx, view, model, true);
  for (const part of rest) paintWing(ctx, view, part);
}

/** Wheels turn with the belt, so they are drawn every frame. */
export function drawWheels(ctx: Ctx, view: View, model: Model, travel: number): void {
  const px = view.scale;
  for (const w of model.wheels) {
    const c = view.toCanvas(w);
    const r = w.r * px;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.fillStyle = '#0c0e10';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = Math.max(1, r * 0.035);
    ctx.strokeStyle = '#363c42';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.52, 0, Math.PI * 2);
    ctx.fillStyle = '#565e65';
    ctx.fill();
    // The car drives left, so its wheels turn anticlockwise.
    ctx.rotate(-travel / w.r);
    ctx.strokeStyle = '#c3cbd1';
    ctx.lineWidth = r * 0.07;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5 + (i % 2 ? 0.12 : -0.12);
      ctx.moveTo(Math.cos(a) * r * 0.1, Math.sin(a) * r * 0.1);
      ctx.lineTo(Math.cos(a) * r * 0.69, Math.sin(a) * r * 0.69);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.71, 0, Math.PI * 2);
    ctx.lineWidth = r * 0.06;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.12, 0, Math.PI * 2);
    ctx.fillStyle = '#e0a51a';
    ctx.fill();
    ctx.restore();
  }
  if (model.fan) drawFan(ctx, view, model.fan, travel);
}

function drawFan(ctx: Ctx, view: View, fan: Fan, travel: number): void {
  const c = view.toCanvas(fan);
  const r = fan.r * view.scale;
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.fillStyle = 'rgba(8,12,15,0.8)';
  ctx.strokeStyle = '#8fe6ff';
  ctx.lineWidth = Math.max(1, r * 0.1);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.rotate(travel * 4);
  ctx.beginPath();
  for (let i = 0; i < 7; i++) {
    const a = (i * Math.PI * 2) / 7;
    ctx.moveTo(Math.cos(a) * r * 0.2, Math.sin(a) * r * 0.2);
    ctx.quadraticCurveTo(Math.cos(a + 0.2) * r * 0.6, Math.sin(a + 0.2) * r * 0.6, Math.cos(a + 0.6) * r * 0.9, Math.sin(a + 0.6) * r * 0.9);
  }
  ctx.stroke();
  ctx.restore();
}

/** Outline of the pinned setup. */
export function drawGhost(ctx: Ctx, view: View, parts: readonly Part[]): void {
  ctx.save();
  ctx.setLineDash([0.05 * view.scale, 0.035 * view.scale]);
  ctx.lineWidth = Math.max(1, 0.009 * view.scale);
  ctx.strokeStyle = '#ffc24b';
  for (const p of parts) {
    if (p.poly.length < 3) continue;
    trace(ctx, view, p.poly);
    ctx.stroke();
  }
  ctx.restore();
}

/** Surface pressure arrows: suction pulls away from the skin in blue, pressure pushes in, in red. */
export function drawPressure(ctx: Ctx, view: View, taps: readonly { x: number; y: number; nx: number; ny: number; cp: number }[]): void {
  const px = view.scale;
  ctx.lineCap = 'butt';
  for (const t of taps) {
    const length = Math.min(0.55, Math.abs(t.cp) * 0.17);
    if (length < 0.02) continue;
    const a = view.toCanvas({ x: t.x + t.nx * 0.012, y: t.y + t.ny * 0.012 });
    const b = view.toCanvas({ x: t.x + t.nx * (0.012 + length), y: t.y + t.ny * (0.012 + length) });
    const [tip, tail] = t.cp > 0 ? [a, b] : [b, a];
    const dx = tip.x - tail.x;
    const dy = tip.y - tail.y;
    const d = Math.hypot(dx, dy) || 1;
    const head = Math.min(0.05 * px, d * 0.6);
    const ux = dx / d;
    const uy = dy / d;
    ctx.strokeStyle = ctx.fillStyle = t.cp > 0 ? '#ff6a3d' : '#52d3ff';
    ctx.lineWidth = Math.max(1, 0.009 * px);
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    ctx.lineTo(tip.x - ux * head, tip.y - uy * head);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(tip.x - ux * head - uy * head * 0.45, tip.y - uy * head + ux * head * 0.45);
    ctx.lineTo(tip.x - ux * head + uy * head * 0.45, tip.y - uy * head - ux * head * 0.45);
    ctx.fill();
  }
}
