import { TUNNEL } from '../cfd/domain';
import type { Vec } from '../geometry/vec';

/** Belt thickness shown below y = 0. */
const BELT_DEPTH = 0.2;
/** Cars must always fit, with some wake. */
const MIN_WIDTH = 6.9;
const FOCUS_X = 1.15;

/** Maps tunnel metres to canvas pixels. Fills the canvas and crops empty tunnel rather than the car. */
export class View {
  x = 0;
  y = -BELT_DEPTH;
  width: number = TUNNEL.width;
  height: number = TUNNEL.height;
  /** Canvas pixels per metre. */
  scale = 100;
  canvasWidth = 1;
  canvasHeight = 1;

  resize(canvasWidth: number, canvasHeight: number): void {
    this.canvasWidth = canvasWidth;
    this.canvasHeight = canvasHeight;
    const aspect = canvasWidth / canvasHeight;
    const tall = TUNNEL.height + BELT_DEPTH;
    this.width = Math.min(TUNNEL.width, Math.max(MIN_WIDTH, tall * aspect));
    this.height = this.width / aspect;
    this.scale = canvasWidth / this.width;
    this.x = Math.min(FOCUS_X, TUNNEL.width - this.width);
  }

  toCanvas(p: Vec): Vec {
    return { x: (p.x - this.x) * this.scale, y: this.canvasHeight - (p.y - this.y) * this.scale };
  }

  /** From fractions of the canvas, origin top left. */
  toWorld(fx: number, fy: number): Vec {
    return { x: this.x + fx * this.width, y: this.y + (1 - fy) * this.height };
  }
}
