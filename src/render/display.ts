import type { FlowBackend } from '../cfd/backend';
import { TUNNEL } from '../cfd/domain';
import { createTexture, Program, updateTexture, type Format, type GL } from '../cfd/gl';
import type { SculptField } from '../geometry/sculpt';
import { shaders } from '../shaders';
import type { View } from './view';

export const MODES = [
  { id: 'smoke', name: 'Laser Smoke', short: 'Smoke' },
  { id: 'velocity', name: 'Velocity', short: 'Velocity' },
  { id: 'pressure', name: 'Pressure Cp', short: 'Cp' },
  { id: 'vorticity', name: 'Wake Curl', short: 'Curl' },
  { id: 'schlieren', name: 'Schlieren', short: 'Schlieren' },
] as const;
export type ModeId = (typeof MODES)[number]['id'];

const ARROWS = { x: 48, y: 18 };

export class Display {
  private readonly main: Program;
  private readonly arrows: Program;
  private readonly sculptTexture: WebGLTexture;
  private readonly r8: Format;

  constructor(private readonly gl: GL, sculpt: SculptField) {
    this.main = new Program(gl, shaders.fullscreen, shaders.display);
    this.arrows = new Program(gl, shaders.arrowsVert, shaders.arrowsFrag);
    this.r8 = { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE };
    this.sculptTexture = createTexture(gl, sculpt.width, sculpt.height, this.r8, gl.LINEAR, sculpt.data);
  }

  /** Shows another painted field, or the same one after a stroke. */
  showSculpt(sculpt: SculptField): void {
    this.gl.activeTexture(this.gl.TEXTURE0);
    updateTexture(this.gl, this.sculptTexture, sculpt.width, sculpt.height, this.r8, sculpt.data);
  }

  render(flow: FlowBackend, view: View, o: { mode: ModeId; arrows: boolean; sculpt: boolean; belt: number }): void {
    const { gl } = this;
    const { width: w, height: h } = flow.grid;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, view.canvasWidth, view.canvasHeight);
    this.main.use()
      .vec2('uSize', w, h)
      .vec2('uTunnel', TUNNEL.width, TUNNEL.height)
      .vec2('uCanvas', view.canvasWidth, view.canvasHeight)
      .vec4('uView', view.x, view.y, view.width, view.height)
      .int('uMode', MODES.findIndex((m) => m.id === o.mode))
      .float('uBelt', o.belt)
      .float('uCurlScale', 1 / flow.grid.h)
      .int('uShowSculpt', o.sculpt ? 1 : 0)
      .texture('uVel', 0, flow.velocity)
      .texture('uPressure', 1, flow.pressure)
      .texture('uCurl', 2, flow.curl)
      .texture('uSmoke', 3, flow.smoke)
      .texture('uSculpt', 4, this.sculptTexture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!o.arrows) return;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.arrows.use()
      .vec2('uSize', w, h)
      .vec2('uTunnel', TUNNEL.width, TUNNEL.height)
      .vec4('uView', view.x, view.y, view.width, view.height)
      .vec2('uCount', ARROWS.x, ARROWS.y)
      .float('uPhase', (o.belt / 0.9) % 1)
      .texture('uVel', 0, flow.velocity)
      .texture('uMask', 1, flow.mask);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 9, ARROWS.x * ARROWS.y);
    gl.disable(gl.BLEND);
  }

  dispose(): void {
    this.gl.deleteProgram(this.main.handle);
    this.gl.deleteProgram(this.arrows.handle);
    this.gl.deleteTexture(this.sculptTexture);
  }
}
