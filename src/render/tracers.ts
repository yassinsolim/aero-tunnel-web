import type { FlowBackend } from '../cfd/backend';
import { TUNNEL } from '../cfd/domain';
import { Program, type GL } from '../cfd/gl';
import { seedTracers, TRACERS, TRACER_STRIDE } from '../cfd/tracers';
import { shaders } from '../shaders';
import type { View } from './view';

const SEGMENTS = 5;
const STREAK = 0.13;

interface Cloud {
  buffer: WebGLBuffer;
  /** One tracer per vertex, for the step. */
  points: WebGLVertexArrayObject;
  /** One tracer per instance, for drawing. */
  streaks: WebGLVertexArrayObject;
}

/** PIV tracers: moved and drawn on the GPU from whatever velocity texture the solver offers. */
export class Tracers {
  private readonly mover: Program;
  private readonly painter: Program;
  private readonly feedback: WebGLTransformFeedback;
  private now: Cloud;
  private next: Cloud;
  private seed = 0;

  constructor(private readonly gl: GL) {
    this.mover = new Program(gl, shaders.tracerStep, shaders.none, ['vTracer']);
    this.painter = new Program(gl, shaders.tracersVert, shaders.tracersFrag);
    this.feedback = gl.createTransformFeedback();
    const first = seedTracers(Math.random);
    this.now = this.cloud(first);
    this.next = this.cloud(first);
  }

  private cloud(data: Float32Array): Cloud {
    const { gl } = this;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_COPY);
    const layout = (divisor: number) => {
      const array = gl.createVertexArray();
      gl.bindVertexArray(array);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, TRACER_STRIDE, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(0, divisor);
      return array;
    };
    const cloud = { buffer, points: layout(0), streaks: layout(1) };
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return cloud;
  }

  /** One solver step: `travel` metres of free stream in `tick` seconds. */
  step(flow: FlowBackend, travel: number, tick: number): void {
    const { gl } = this;
    // The solver's last target may be the velocity texture, which must not be bound while it is read.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.mover.use()
      .vec2('uSize', flow.grid.width, flow.grid.height).vec2('uTunnel', TUNNEL.width, TUNNEL.height)
      .float('uTravel', travel).float('uTick', tick)
      .float('uNearShare', TRACERS.nearShare).float('uNearHeight', TRACERS.nearHeight)
      .vec2('uLife', TRACERS.life.min, TRACERS.life.spread)
      .int('uSeed', (this.seed = (this.seed + 1) & 0x7fffffff))
      .texture('uVel', 0, flow.velocity).texture('uMask', 1, flow.mask);
    gl.bindVertexArray(this.now.points);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.feedback);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.next.buffer);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, TRACERS.count);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.bindVertexArray(null);
    [this.now, this.next] = [this.next, this.now];
  }

  /** Over whatever the display drew last. */
  draw(flow: FlowBackend, view: View): void {
    const { gl } = this;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.painter.use()
      .vec2('uSize', flow.grid.width, flow.grid.height).vec2('uTunnel', TUNNEL.width, TUNNEL.height)
      .vec4('uView', view.x, view.y, view.width, view.height)
      .float('uWidth', Math.max(0.008, 1.8 / view.scale)).float('uLength', STREAK).int('uSegments', SEGMENTS)
      .texture('uVel', 0, flow.velocity).texture('uMask', 1, flow.mask);
    gl.bindVertexArray(this.now.streaks);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (SEGMENTS + 1), TRACERS.count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
  }

  /** The cloud before and after the last step, for the browser tests. Stalls the GPU. */
  read(): { before: Float32Array; after: Float32Array } {
    const fetch = (c: Cloud) => {
      const out = new Float32Array(TRACERS.count * TRACER_STRIDE);
      this.gl.bindBuffer(this.gl.COPY_READ_BUFFER, c.buffer);
      this.gl.getBufferSubData(this.gl.COPY_READ_BUFFER, 0, out);
      this.gl.bindBuffer(this.gl.COPY_READ_BUFFER, null);
      return out;
    };
    return { before: fetch(this.next), after: fetch(this.now) };
  }
}
