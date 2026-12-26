// Draws the row of sheets into the scene's own picture, over the land. Loaded only when somebody opens it.
import type { Area } from "./pose";
import { ARC, RAISED, type Stand } from "./row";

const POINTS = `#version 300 es
precision highp float;
uniform vec2 R; uniform float TURN, OPEN, UP, MIRROR;
out vec2 at; out vec3 where, n;
const float W = ${ARC.width.toFixed(4)}, H = ${ARC.height.toFixed(4)}, FAR = ${ARC.away.toFixed(4)}, RAD = ${ARC.radius.toFixed(4)}, FOV = ${ARC.fov.toFixed(4)}, RAISE = ${RAISED.toFixed(3)};
void main() {
  // a strip of 16 parts, bent along the arc; a little more than the sheet, for a soft edge
  vec2 q = vec2(float(gl_VertexID >> 1) / 16., float(gl_VertexID & 1)); q = (q - .5) * (1. + 6. / R.y) + .5; at = vec2(q.x, 1. - q.y);
  float r = mix(1.9, RAD, OPEN), t = mix(TURN * 2.1 + 1.6, TURN, OPEN) + (q.x - .5) * W / r * mix(.12, 1., OPEN), own = mix(TURN * 2.1 + 1.6, TURN, OPEN);
  // Closed: leaves of a standing ring, each seen from its edge. Open: the inside of a wide arc.
  vec3 leaf = vec3((1.9 + (q.x - .5) * W) * sin(own), 0., FAR + .6 - (1.9 + (q.x - .5) * W) * cos(own)), arc = vec3(RAD * sin(t), 0., FAR - RAD * (1. - cos(t)));
  vec3 p = mix(leaf, arc, OPEN); n = normalize(mix(vec3(cos(own), 0., sin(own)), vec3(-sin(t), 0., -cos(t)), OPEN));
  float y = (q.y - .5) * H; if (MIRROR > .5) y = -H - y - .10; p.y = y + RAISE + UP * (MIRROR > .5 ? -1. : 1.);
  where = p; gl_Position = vec4(p.x * 2. * FOV * R.y / R.x, p.y * 2. * FOV, 0., p.z);
  if (p.z < .3) gl_Position = vec4(2., 2., 2., 1.);
}`;
const COLOURS = `#version 300 es
precision highp float;
uniform sampler2D PIC; uniform vec2 R; uniform vec3 E; uniform float HAS, CHOSEN, SHOWN, MIRROR, SHEEN;
in vec2 at; in vec3 where, n; out vec4 o;
void main() {
  vec2 px = fwidth(at), e = min(at, 1. - at) / px; float edge = clamp(min(e.x, e.y) + .5, 0., 1.);
  vec3 paper = vec3(.905, .918, .894), c = mix(paper, texture(PIC, at).rgb, HAS);
  // The light stands behind the row and above it: sheets at the side catch it on their inside, the chosen one is lit from the room.
  float face = abs(normalize(n).z), side = smoothstep(.05, 1., 1. - face), lit = mix(.44, .95, CHOSEN) + side * .20; vec3 air = mix(vec3(1.), E / max(E.r, max(E.g, E.b)), .18 * (1. - CHOSEN));
  float sweep = exp(-pow((at.x + (1. - at.y) * .35 - SHEEN) * 3.2, 2.)) * .10;
  c = c * air * lit * mix(1.02, .90, at.y) * (1. - .10 * side) + sweep * CHOSEN + E * (.10 + .30 * side) * (1. - CHOSEN * .7) * (1. - at.y) * .55;
  c += E * smoothstep(5., 0., min(e.x, e.y)) * (1. - at.y) * .35 * (1. - CHOSEN);
  float a = edge * SHOWN; if (MIRROR > .5) { float d = 1. - at.y; a *= .14 * pow(1. - clamp(d * 1.7, 0., 1.), 2.2); }
  o = vec4(c * a, a);
}`;

export interface Sheets { draw(stands: Stand[], open: number, light: [number, number, number], area: Area, scale: number): void; /** Keep this picture for a sheet; null forgets it. */ hold(index: number, picture: TexImageSource | null): void; has(index: number): number; keepOnly(wanted: number[]): void; free(): void }

export function sheets(g: WebGL2RenderingContext): Sheets {
  const p = g.createProgram(), shaders = ([[g.VERTEX_SHADER, POINTS], [g.FRAGMENT_SHADER, COLOURS]] as const).map(([kind, text]) => { const s = g.createShader(kind)!; g.shaderSource(s, text); g.compileShader(s); g.attachShader(p, s); return s; });
  g.linkProgram(p);
  if (!g.getProgramParameter(p, g.LINK_STATUS) && !g.isContextLost()) throw new Error(`the sheets could not be built: ${shaders.map((s) => g.getShaderInfoLog(s)).join(" ")}`);
  const U = Object.fromEntries(["R", "E", "TURN", "OPEN", "UP", "MIRROR", "HAS", "CHOSEN", "SHOWN", "SHEEN", "PIC"].map((n) => [n, g.getUniformLocation(p, n)])), none = g.createVertexArray();
  const pictures = new Map<number, { texture: WebGLTexture; width: number }>(), fine = g.getExtension("EXT_texture_filter_anisotropic");
  const forget = (i: number) => { const had = pictures.get(i); if (had) { g.deleteTexture(had.texture); pictures.delete(i); } };
  return {
    has: (i) => pictures.get(i)?.width ?? 0,
    hold(i, picture) {
      forget(i); if (!picture) return;
      const texture = g.createTexture(); g.bindTexture(g.TEXTURE_2D, texture); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, picture); g.generateMipmap(g.TEXTURE_2D);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); for (const w of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, w, g.CLAMP_TO_EDGE);
      if (fine) g.texParameterf(g.TEXTURE_2D, fine.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      pictures.set(i, { texture, width: (picture as { width: number }).width });
    },
    keepOnly(wanted) { for (const i of [...pictures.keys()]) if (!wanted.includes(i)) forget(i); },
    draw(stands, open, light, area, scale) {
      const w = Math.round(area.w * scale), h = Math.round(area.h * scale), x = Math.round(area.x * scale), y = g.canvas.height - Math.round(area.y * scale) - h;
      g.viewport(x, y, w, h); g.scissor(x, y, w, h); g.enable(g.SCISSOR_TEST);
      g.useProgram(p); g.bindVertexArray(none); g.disable(g.DEPTH_TEST); g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.activeTexture(g.TEXTURE0);
      g.uniform2f(U.R, w, h); g.uniform3f(U.E, ...light); g.uniform1i(U.PIC, 0); g.uniform1f(U.OPEN, open);
      for (const mirror of [1, 0]) {
        g.uniform1f(U.MIRROR, mirror);
        for (const s of stands) {
          const has = pictures.get(s.index), k = s.chosen * s.chosen * (3 - 2 * s.chosen);
          g.bindTexture(g.TEXTURE_2D, has?.texture ?? null);
          g.uniform1f(U.TURN, s.turn); g.uniform1f(U.UP, k * .05 * open); g.uniform1f(U.HAS, has ? 1 : 0); g.uniform1f(U.CHOSEN, k * open + (1 - open) * .45); g.uniform1f(U.SHEEN, .5 - s.turn * 4);
          g.uniform1f(U.SHOWN, Math.min(1, Math.max(0, (.5 + 5.2 - Math.abs(s.turn) / ARC.step) * 1.2)) * Math.min(1, open * 3 + .0));
          g.drawArrays(g.TRIANGLE_STRIP, 0, 34);
        }
      }
      g.disable(g.SCISSOR_TEST);
    },
    free() { for (const i of [...pictures.keys()]) forget(i); for (const s of shaders) g.deleteShader(s); g.deleteProgram(p); g.deleteVertexArray(none); },
  };
}
