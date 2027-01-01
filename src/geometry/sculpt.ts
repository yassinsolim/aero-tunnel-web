import { TUNNEL } from '../cfd/domain';
import { spline, v, type Vec } from './vec';

/** Painted obstacle: a soft 8-bit field over the whole tunnel, solid above one half. */
export class SculptField {
  readonly width = 384;
  readonly height = 144;
  readonly data = new Uint8Array(this.width * this.height);

  private get scale(): number {
    return this.width / TUNNEL.width;
  }

  /** Paint or erase a round-ended stroke; coordinates and radius in metres. */
  stroke(from: Vec, to: Vec, radius: number, erase = false): void {
    const s = this.scale;
    const ax = from.x * s;
    const ay = from.y * s;
    const dx = to.x * s - ax;
    const dy = to.y * s - ay;
    const r = radius * s;
    const lengthSq = dx * dx + dy * dy;
    const x0 = Math.max(0, Math.floor(Math.min(ax, ax + dx) - r - 1));
    const x1 = Math.min(this.width - 1, Math.ceil(Math.max(ax, ax + dx) + r + 1));
    const y0 = Math.max(0, Math.floor(Math.min(ay, ay + dy) - r - 1));
    const y1 = Math.min(this.height - 1, Math.ceil(Math.max(ay, ay + dy) + r + 1));
    for (let j = y0; j <= y1; j++) {
      for (let i = x0; i <= x1; i++) {
        const px = i + 0.5 - ax;
        const py = j + 0.5 - ay;
        const t = lengthSq > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy) / lengthSq)) : 0;
        const d = Math.hypot(px - dx * t, py - dy * t);
        const cover = Math.round(255 * Math.min(1, Math.max(0, r - d + 0.5)));
        const k = j * this.width + i;
        this.data[k] = erase ? Math.min(this.data[k], 255 - cover) : Math.max(this.data[k], cover);
      }
    }
  }

  clear(): void {
    this.data.fill(0);
  }

  /** Binomial blur, then a steeper edge: rounds corners and drops specks without growing the shape. */
  smooth(passes = 3): void {
    const { width: w, height: h, data } = this;
    const tmp = new Float32Array(data.length);
    const field = Float32Array.from(data);
    const at = (a: Float32Array, i: number, j: number) =>
      a[Math.min(h - 1, Math.max(0, j)) * w + Math.min(w - 1, Math.max(0, i))];
    for (let n = 0; n < passes; n++) {
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) tmp[j * w + i] = (at(field, i - 1, j) + 2 * field[j * w + i] + at(field, i + 1, j)) / 4;
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) field[j * w + i] = (at(tmp, i, j - 1) + 2 * tmp[j * w + i] + at(tmp, i, j + 1)) / 4;
    }
    for (let k = 0; k < data.length; k++) data[k] = Math.round(Math.min(255, Math.max(0, (field[k] - 127.5) * 1.8 + 127.5)));
  }

  /** Bilinear sample in metres, 0..255, matching how the GPU filters the same texture. */
  sample(x: number, y: number): number {
    const { width: w, height: h, data } = this;
    const fx = Math.min(w - 1, Math.max(0, x * this.scale - 0.5));
    const fy = Math.min(h - 1, Math.max(0, y * this.scale - 0.5));
    const i = Math.min(w - 2, Math.floor(fx));
    const j = Math.min(h - 2, Math.floor(fy));
    const a = fx - i;
    const b = fy - j;
    const k = j * w + i;
    return (data[k] * (1 - a) + data[k + 1] * a) * (1 - b) + (data[k + w] * (1 - a) + data[k + w + 1] * a) * b;
  }

  get isEmpty(): boolean {
    return this.data.every((d) => d < 128);
  }

  /** A starting point worth editing: a low wedge with a tail fin. */
  seed(): void {
    this.clear();
    const ridge = spline([v(2.3, 0.3), v(2.9, 0.42), v(3.5, 0.66), v(4.1, 0.72), v(4.7, 0.58), v(5.3, 0.4)], 10);
    for (let i = 1; i < ridge.length; i++) this.stroke(ridge[i - 1], ridge[i], 0.17);
    this.stroke(v(2.4, 0.26), v(5.3, 0.3), 0.12);
    this.stroke(v(5.0, 1.0), v(5.4, 1.12), 0.05);
  }

  /** A raised lip on the truck's tailgate, to compare with the bare bed. */
  seedSpoiler(): void {
    this.clear();
    this.stroke(v(6.95, 1.36), v(7.42, 1.52), 0.045);
    this.stroke(v(7.3, 1.28), v(7.34, 1.48), 0.045);
  }
}
