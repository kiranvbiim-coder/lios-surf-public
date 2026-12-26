// The place itself: a land of fine lines, a sky, and a bead of black glass before a light. A picture is a function of its numbers (pose.ts); nothing here runs by itself.
import type { Pose, View } from "./pose";

const HEAD = `#version 300 es
precision highp float;
uniform vec2 R, S; uniform float BR, BA, I, F, RV, T, P, CV, CR, PX; uniform vec3 E, C; uniform vec4 CB;
const float FOV = 1.15, GRAIN = .045;
float h1(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 near0(vec2 i) { return i - 256. * floor((i + 128.) / 256.); }
float n2(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * f * (f * (f * 6. - 15.) + 10.); return mix(mix(h1(near0(i)), h1(near0(i + vec2(1, 0))), f.x), mix(h1(near0(i + vec2(0, 1))), h1(near0(i + vec2(1, 1))), f.x), f.y); }
float H(vec2 p) {
  float v = 0., a = 1.; vec2 q = p * .108 + vec2(3.7, 1.3); q.x += .6 * sin(p.y * .05);
  for (int i = 0; i < 4; i++) { v += a * n2(q); q = mat2(.8, .6, -.6, .8) * q * 2.03; a *= .40; }
  float valley = smoothstep(1., 19., abs(p.x - 1.6 + 3. * sin(p.y * .045)));
  return (v - .74) * 4.6 * mix(.24, 1.5, valley);
}
// Nearly white, with a breath of the light's own colour: where it is strongest.
vec3 pale(float k) { return mix(vec3(1.), E / max(E.r, max(E.g, E.b)), k); }
vec3 sky(vec2 u) {
  float sd = length(u - S), hy = u.y - P * 1.18, up = clamp((hy + .10) * 1.15, 0., 1.);
  vec3 a = mix(vec3(.014, .021, .023) + E * .024, vec3(.010, .013, .018), smoothstep(0., .75, up));
  float e = max(sd - BR * .86, 0.); vec3 hot = mix(E, pale(.27), .78);
  a += E * (exp(-sd * 5.4) * .30 + exp(-sd * 2.1) * .105) * I + hot * exp(-e * 26.) * .55 * I * BA;
  a += mix(E, pale(.25) * .62, .25) * exp(-abs(hy) * 11.) * .11 * I * exp(-abs(u.x - S.x) * 1.15);
  float cl = n2(vec2(u.x * 2.1 + C.x * .02 + T * .004, hy * 13.)) * n2(vec2(u.x * 5.3 - T * .003, hy * 31.) + 7.);
  return a + mix(E, pale(.2) * .7, .35) * cl * .13 * I * smoothstep(.02, .16, hy) * smoothstep(.62, .2, hy) * exp(-abs(u.x - S.x) * .9);
}
`;
// Only where colours are found. A line and a grain have the size of a pixel of the page, however fine the picture is, so that a fine picture and a quick one look the same.
const PIXEL = `vec2 place() { return (gl_FragCoord.xy - .5 * R) / R.y; }
// How far the frame of the work lies over this place: there the picture is one quiet colour.
float under() { vec2 q = abs(gl_FragCoord.xy - CB.xy) - CB.zw + CR; return CV * (1. - smoothstep(-1.5, .5, length(max(q, 0.)) + min(max(q.x, q.y), 0.) - CR)); }
vec3 still() { return E * .012 * I; }
// Dark at the corners, grain, and a little noise below one step of the screen, so that the sky has no bands.
vec3 finish(vec3 c, float a) {
  vec2 v = gl_FragCoord.xy / R - .5, g = floor(gl_FragCoord.xy / PX), m = mod(gl_FragCoord.xy, 1024.); float s = fract(T) * 91., r = h1(g * .37 + s) - .5, t = h1(m * .71 + s + 17.) - h1(m * .53 + s + 5.);
  return c * (1. - clamp(dot(v, v) * .7875 + max(0., -r) * GRAIN, 0., 1.)) + (max(0., r) * GRAIN + t / 255.) * a;
}
`;
const FULL = `void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 1., 1.); }`;
const SKY = `out vec4 o; void main() { float k = under(); vec3 c = still(); if (k < .999) c = mix(sky(place()) * mix(.25, 1., RV), c, k); o = vec4(finish(c, 1.), 1.); }`;
// The points stand closer together near the eye; height and slope are found here, once for each point.
const NX = 300, NZ = 420;
const LAND_POINTS = `out vec3 w, n; out float dd;
void main() {
  float z = .5 * pow(170., float(gl_VertexID / ${NX}) / ${NZ - 1}.), x = (float(gl_VertexID % ${NX}) / ${NX - 1}. * 2. - 1.) * (3. + z * max(1.05, .66 * R.x / R.y));
  vec2 p = vec2(C.x + x, C.z + z); float y = H(p), e = .03 + .006 * z;
  w = vec3(p.x, y, p.y); dd = z; n = vec3(H(p - vec2(e, 0)) - H(p + vec2(e, 0)), 2. * e, H(p - vec2(0, e)) - H(p + vec2(0, e)));
  vec3 v = vec3(x, y - C.y, z); float cy = cos(P), sy = sin(P); vec3 q = vec3(v.x, v.y * cy + v.z * sy, -v.y * sy + v.z * cy);
  gl_Position = vec4(q.x * 2. * FOV * R.y / R.x, q.y * 2. * FOV, (120.3 * q.z - 72.) / 119.7, q.z);
}`;
const LAND = `in vec3 w, n; in float dd; out vec4 o;
void main() {
  float hide = under(), k = w.z * 2.2, fw = fwidth(k) * PX; vec3 c = still();
  if (hide < .999) {
    vec2 u = place(); vec3 N = normalize(n), rd = normalize(w - C), sun = normalize(vec3(S.x * 1.2 + .02, .13, 1.)), l = normalize(vec3(S.x * 30. - (w.x - C.x) * .4, 5., 34.));
    float dif = clamp(dot(N, l), 0., 1.), rim = pow(clamp(1. + dot(N, rd), 0., 1.), 3.), sp = pow(clamp(dot(reflect(rd, N), sun), 0., 1.), 22.);
    vec3 b = vec3(.011, .014, .018) + vec3(.022, .028, .032) * dif + mix(E, pale(.25) * .9, .18) * sp * .46 * I + vec3(.7, .85, .82) * rim * .05;
    float line = (1. - smoothstep(0., 1.15 * fw + .010, abs(fract(k - .5) - .5))) * (1. - smoothstep(.40, 1.1, fw));
    // Close to the eye the lines stand far apart: others come in between, softly, the nearer the land.
    float k4 = k * 4., f4 = fw * 4., fine = (1. - smoothstep(0., 1.15 * f4 + .012, abs(fract(k4 - .5) - .5))) * (1. - smoothstep(.10, .42, f4)) * smoothstep(17., 6., dd);
    float close = smoothstep(18., 5., dd), near = exp(-pow(abs(u.x - S.x) * 1.35 * min(1., 1.6 * R.y / R.x), 2.)); vec3 lc = mix(vec3(.17, .20, .215) * (1. + close * .7), mix(E, pale(.25) * .95, .25) * 1.15 * I, near * max(smoothstep(4., 32., dd), close * .38));
    float ph = fract((w.z - C.z) * .021 + T * .17 + n2(vec2(floor(k) * .37, 1.)) * .35), run = exp(-pow((ph - .5) * 9., 2.)), along = exp(-pow(fract(w.x * .03 + floor(k) * .173 - T * .12) * 3.4 - .6, 2.) * 5.);
    b += lc * (line + fine * .55) * (.20 + .72 * dif * near + .24 * rim) + E * line * F * (run * .55 + along * .95) * exp(-dd * .018);
    b += E * I * close * near * (.010 + .050 * dif);
    b = mix(b, sky(u), 1. - exp(-pow(dd * .0215, 2.))) * smoothstep(0., 1., RV * 1.6 - dd * .012);
    c = mix(b, c, hide);
  }
  o = vec4(finish(c, 1.), 1.);
}`;
const BEAD = `out vec4 o;
void main() {
  vec2 b = (place() - S) / BR; float bl = length(b), gy = clamp((-b.y + .10) * 1.1, 0., 1.), k = 2.1 / (gy * gy + .035) + b.x * b.x * 3., fk = fwidth(k) * PX, hide = under();
  if (bl > 1.03 || hide > .999) { o = vec4(0); return; }
  float z = sqrt(max(0., 1. - bl * bl)), fr = pow(1. - z, 3.2); vec3 hot = pale(E.r > E.b * 3. ? .38 : .21), c = mix(vec3(.010, .014, .016), vec3(.003, .005, .006), z);
  // the lines of the land, bent in the lower half
  float l = (1. - smoothstep(0., .10 + .5 * fk, abs(fract(k * .55) - .5))) * (1. - smoothstep(.3, 1., fk * .55)); c += E * l * gy * .30 * I * (1. - bl * .35) * exp(-abs(b.x) * 1.1);
  // the light behind it: a thin edge all round, strongest below, and a glow gathered at the foot
  float edge = smoothstep(.80, .995, bl), low = smoothstep(.75, -1., b.y + .25 * b.x); c += hot * pow(edge, 2.6) * (.22 + 1.35 * low) * I + E * pow(edge, 1.1) * low * .55 * I;
  c += E * exp(-pow(length((b - vec2(-.04, -.80)) * vec2(1., 1.9)), 2.) * 5.) * .75 * I;
  // one soft window of light from above
  c += vec3(.80, .93, .90) * exp(-pow(length((b - vec2(-.30, .56)) * vec2(1.25, 2.7)), 2.) * 7.) * .20 + vec3(.6, .75, .72) * pow(fr, 1.4) * smoothstep(.1, 1., b.y) * .22;
  float a = (1. - smoothstep(1. - 1.6 / (BR * R.y), 1., bl)) * BA * (1. - hide); o = vec4(finish(c, 1.) * a, a);
}`;

export interface Painter { ready(): boolean; draw(pose: Pose, time: number, view: View): void; /** Milliseconds until the GPU has finished what was drawn since `from`. Holds up the page: for a sample only. */ took(from: number): number; free(): void }

/** Null when this computer has no WebGL2. The programs are built beside the page: ask `ready()` before the first picture. */
export function painter(canvas: HTMLCanvasElement): Painter | null {
  const g = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: true, powerPreference: "low-power" });
  if (!g) return null;
  const beside = g.getExtension("KHR_parallel_shader_compile"), made: (WebGLProgram | WebGLShader)[] = [];
  const program = (points: string, colours: string) => {
    const p = g.createProgram();
    for (const [kind, text] of [[g.VERTEX_SHADER, points], [g.FRAGMENT_SHADER, colours]] as const) { const s = g.createShader(kind)!; g.shaderSource(s, HEAD + (kind === g.FRAGMENT_SHADER ? PIXEL : "") + text); g.compileShader(s); g.attachShader(p, s); made.push(s); }
    g.linkProgram(p); made.push(p);
    return { p, u: {} as Record<string, WebGLUniformLocation | null> };
  };
  const parts = { land: program(LAND_POINTS, LAND), sky: program(FULL, SKY), bead: program(FULL, BEAD) };
  const index = new Uint32Array((NX - 1) * (NZ - 1) * 6);
  for (let j = 0, k = 0; j < NZ - 1; j++) for (let i = 0; i < NX - 1; i++) { const a = j * NX + i; index[k++] = a; index[k++] = a + 1; index[k++] = a + NX; index[k++] = a + 1; index[k++] = a + NX + 1; index[k++] = a + NX; }
  const land = g.createVertexArray(), none = g.createVertexArray(), points = g.createBuffer();
  g.bindVertexArray(land); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, points); g.bufferData(g.ELEMENT_ARRAY_BUFFER, index, g.STATIC_DRAW);
  let good = false; const one = new Uint8Array(4);
  const all = Object.values(parts);
  return {
    ready() {
      if (good || g.isContextLost()) return good;
      if (beside && all.some(({ p }) => !g.getProgramParameter(p, beside.COMPLETION_STATUS_KHR))) return false;
      for (const { p } of all) if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(`the scene could not be built: ${g.getProgramInfoLog(p) ?? "no word"} ${made.filter((m) => m instanceof WebGLShader).map((s) => g.getShaderInfoLog(s as WebGLShader)).join(" ")}`);
      return good = true;
    },
    draw(q, time, { w, cover }) {
      const W = canvas.width, H = canvas.height, s = W / w;
      g.viewport(0, 0, W, H);
      const use = ({ p, u }: (typeof all)[number]) => {
        g.useProgram(p);
        const at = (n: string) => n in u ? u[n] : (u[n] = g.getUniformLocation(p, n));
        g.uniform2f(at("R"), W, H); g.uniform2f(at("S"), q.sx, q.sy); g.uniform3f(at("E"), q.red, q.green, q.blue); g.uniform3f(at("C"), q.cx, q.cy, q.cz);
        g.uniform4f(at("CB"), cover ? (cover.x + cover.w / 2) * s : 0, cover ? H - (cover.y + cover.h / 2) * s : 0, cover ? cover.w / 2 * s : 0, cover ? cover.h / 2 * s : 0);
        for (const [n, v] of [["BR", q.size], ["BA", q.bead], ["I", q.light], ["F", q.run], ["RV", q.reveal], ["T", time], ["P", q.pitch], ["CV", cover ? q.covered : 0], ["CR", (cover?.r ?? 0) * s], ["PX", s]] as const) g.uniform1f(at(n), v);
      };
      g.disable(g.BLEND); g.enable(g.DEPTH_TEST); g.depthFunc(g.LEQUAL); g.clear(g.DEPTH_BUFFER_BIT | g.COLOR_BUFFER_BIT);
      use(parts.land); g.bindVertexArray(land); g.drawElements(g.TRIANGLES, index.length, g.UNSIGNED_INT, 0);
      // The sky only where no land stands before it.
      g.bindVertexArray(none); use(parts.sky); g.drawArrays(g.TRIANGLES, 0, 3);
      if (q.bead > 0) { g.disable(g.DEPTH_TEST); g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); use(parts.bead); g.drawArrays(g.TRIANGLES, 0, 3); }
    },
    took(from) { g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, one); return performance.now() - from; },
    free() { for (const m of made) if (m instanceof WebGLProgram) g.deleteProgram(m); else g.deleteShader(m); g.deleteBuffer(points); g.deleteVertexArray(land); g.deleteVertexArray(none); },
  };
}
