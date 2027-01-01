import advect from './advect.frag.glsl?raw';
import arrowsFrag from './arrows.frag.glsl?raw';
import arrowsVert from './arrows.vert.glsl?raw';
import boundary from './boundary.glsl?raw';
import catmullRom from './catmullRom.glsl?raw';
import curl from './curl.frag.glsl?raw';
import display from './display.frag.glsl?raw';
import divergence from './divergence.frag.glsl?raw';
import forces from './forces.frag.glsl?raw';
import fullscreen from './fullscreen.vert.glsl?raw';
import gather from './gather.frag.glsl?raw';
import gradient from './gradient.frag.glsl?raw';
import mask from './mask.frag.glsl?raw';
import pressure from './pressure.frag.glsl?raw';
import smoke from './smoke.frag.glsl?raw';
import coarse from './coarse.frag.glsl?raw';
import links from './links.frag.glsl?raw';
import prolong from './prolong.frag.glsl?raw';
import restrict from './restrict.frag.glsl?raw';
import staggered from './staggered.glsl?raw';
import tracersFrag from './tracers.frag.glsl?raw';
import tracersVert from './tracers.vert.glsl?raw';
import tracerStep from './tracerStep.vert.glsl?raw';

const HEADER = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n';
const join = (...chunks: string[]) => HEADER + chunks.join('\n');

export const shaders = {
  fullscreen: join(fullscreen),
  mask: join(mask),
  advect: join(staggered, catmullRom, advect),
  curl: join(staggered, curl),
  forces: join(staggered, boundary, forces),
  divergence: join(staggered, divergence),
  pressure: join(pressure),
  restrict: join(restrict),
  prolong: join(prolong),
  links: join(links),
  coarse: join(coarse),
  gradient: join(staggered, boundary, gradient),
  smoke: join(staggered, catmullRom, smoke),
  gather: join(staggered, gather),
  display: join(staggered, display),
  arrowsVert: join(staggered, arrowsVert),
  arrowsFrag: join(arrowsFrag),
  tracerStep: join(staggered, tracerStep),
  tracersVert: join(staggered, tracersVert),
  tracersFrag: join(tracersFrag),
  /** For passes that only write transform feedback. */
  none: join('void main() {}'),
};
