// one ring: tilt to the front, tilt to the side, spin, radius, presence, half opening, wave
export const S: Record<string, { r: number[][]; core: string; bright: number; head: number }> = {
  rest: { r: [[0, 0, 0, 1, 1, 0, 0], [0, 0, 0, 1, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0]], core: "g", bright: .8, head: 0 },
  listen: { r: [[.12, 0, 0, .78, 1, 0, .05], [.12, 0, 0, 1, 1, 0, .07], [.12, 0, 0, 1.2, 1, 0, .09]], core: "g", bright: 1, head: 0 },
  think: { r: [[.9, .5, 0, 1.12, 1, 0, 0], [-.7, .9, 0, 1, 1, 0, 0], [.3, -1.0, 0, .88, 1, 0, 0]], core: "g", bright: 1, head: 0 },
  write: { r: [[.42, -.42, 0, 1.1, 1, 0, 0], [.42, -.42, 0, 1.1, 0, 0, 0], [.42, -.42, 0, 1.1, 0, 0, 0]], core: "g", bright: 1, head: 1 },
  ask: { r: [[1.57, 0, -.9, 1.1, 1, .55, 0], [1.57, 0, -.9, 1.1, 0, .55, 0], [1.57, 0, -.9, 1.1, 0, .55, 0]], core: "a", bright: 1, head: 0 },
  done: { r: [[1.57, 0, -.9, 1.1, 1, 0, 0], [1.57, 0, -.9, 1.1, 0, 0, 0], [1.57, 0, -.9, 1.1, 0, 0, 0]], core: "g", bright: 1.15, head: 0 },
};
/** world to ring: undo side tilt, front tilt, spin */
export function turn([a, b, s]: number[]): number[] {
  const mul = (A: number[], B: number[]) => [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]));
  const x = (t: number) => [1, 0, 0, 0, Math.cos(t), Math.sin(t), 0, -Math.sin(t), Math.cos(t)];
  const z = (t: number) => [Math.cos(t), Math.sin(t), 0, -Math.sin(t), Math.cos(t), 0, 0, 0, 1];
  const y = (t: number) => [Math.cos(t), 0, -Math.sin(t), 0, 1, 0, Math.sin(t), 0, Math.cos(t)];
  const m = mul(y(s), mul(x(a), z(b))); // rows
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]; // columns for GL
}
const one = (a: number, b: number, s: number, gap = 0, wave = 0) => [[a, b, s, 1, 1, gap, wave], [0, 0, 0, 1, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0]];
export const S3: typeof S = {
  rest: { r: one(1.38, 0, -.9), core: "g", bright: .8, head: 0 }, listen: { r: one(1.38, 0, -.9, 0, .08), core: "g", bright: 1, head: 0 }, think: { r: one(.8, .55, 0), core: "g", bright: 1, head: 0 },
  write: { r: one(.45, -.4, 0), core: "g", bright: 1, head: 1 }, ask: { r: one(1.38, 0, -.9, .6), core: "a", bright: 1, head: 0 }, done: { r: one(1.5, 0, -.9), core: "g", bright: 1.2, head: 0 },
};
