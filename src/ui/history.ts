export interface HistoryPoint {
  downforce: number;
  drag: number;
}

const CAPACITY = 300;

/** Rolling traces of downforce and drag in newtons. Both share one axis, so their gap is real. */
export class History {
  private points: HistoryPoint[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {}

  clear(): void {
    this.points = [];
  }

  push(p: HistoryPoint): void {
    this.points.push(p);
    if (this.points.length > CAPACITY) this.points.shift();
  }

  draw(baseline: HistoryPoint | null): void {
    const ratio = Math.min(devicePixelRatio, 2);
    const w = Math.round(this.canvas.clientWidth * ratio);
    const h = Math.round(this.canvas.clientHeight * ratio);
    if (!w || !h) return;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const all = baseline ? [...this.points, baseline] : this.points;
    let lo = 0;
    let hi = 100;
    for (const p of all) {
      lo = Math.min(lo, p.downforce, p.drag);
      hi = Math.max(hi, p.downforce, p.drag);
    }
    const pad = (hi - lo) * 0.08;
    const y = (value: number) => h - ((value - lo + pad) / (hi - lo + 2 * pad)) * h;
    const line = (value: number, color: string, dash: number[]) => {
      ctx.setLineDash(dash);
      ctx.strokeStyle = color;
      ctx.lineWidth = ratio;
      ctx.beginPath();
      ctx.moveTo(0, y(value));
      ctx.lineTo(w, y(value));
      ctx.stroke();
      ctx.setLineDash([]);
    };
    line(0, '#3a4148', []);
    if (baseline) {
      line(baseline.downforce, 'rgba(82,211,255,0.55)', [4 * ratio, 4 * ratio]);
      line(baseline.drag, 'rgba(255,138,61,0.55)', [4 * ratio, 4 * ratio]);
    }
    for (const [key, color] of [['drag', '#ff8a3d'], ['downforce', '#52d3ff']] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.75 * ratio;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      this.points.forEach((p, i) => {
        const x = w - ((this.points.length - 1 - i) / (CAPACITY - 1)) * w;
        if (i) ctx.lineTo(x, y(p[key]));
        else ctx.moveTo(x, y(p[key]));
      });
      ctx.stroke();
    }
  }
}
