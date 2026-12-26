/** Colours as numbers: OKLCH to sRGB, WCAG 2 contrast, APCA-W3 0.0.98G-4g, and one colour over another. No packages: the formulas are published. */
export type Rgb = [number, number, number];

/** oklch(L C H) as gamma-coded sRGB, not clipped: a channel under 0 or over 1 cannot be shown. */
export function oklch(L: number, C: number, H: number): Rgb {
  const h = (H * Math.PI) / 180, a = C * Math.cos(h), b = C * Math.sin(h);
  const [l, m, s] = [L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3);
  const linear = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return linear.map((v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)) as Rgb;
}
/** A colour as OKLab: distances in it are about what the eye sees. */
export function oklab(c: Rgb): [L: number, a: number, b: number] {
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
export const apart = (a: Rgb, b: Rgb): number => { const [x, y] = [oklab(a), oklab(b)]; return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
/** How somebody without the red (protan) or the green (deutan) cones sees it: Machado, Oliveira, Fernandes 2009, in full strength. */
const EYES = { protan: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998], deutan: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881] };
export function seenBy(eye: keyof typeof EYES, c: Rgb): Rgb {
  const v = c.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)), m = EYES[eye];
  return [0, 3, 6].map((i) => m[i] * v[0] + m[i + 1] * v[1] + m[i + 2] * v[2]).map((x) => Math.min(1, Math.max(0, x))).map((x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)) as Rgb;
}
/** Half a step of 8 bits: what rounding alone can do. */
export const inGamut = (c: Rgb): boolean => c.every((v) => v >= -0.5 / 255 && v <= 1 + 0.5 / 255);
export const fromHex = (hex: string): Rgb => { const h = hex.slice(1), full = h.length === 3 ? [...h].map((c) => c + c).join("") : h; return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255) as Rgb; };
export const toHex = (c: Rgb): string => `#${c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
export const over = (top: Rgb, alpha: number, under: Rgb): Rgb => top.map((v, i) => v * alpha + under[i] * (1 - alpha)) as Rgb;

const luminance = (c: Rgb): number => { const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export function wcag(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Lc: over 0 for dark text on light, under 0 for light text on dark. */
export function apca(text: Rgb, back: Rgb): number {
  const y = (c: Rgb) => { const v = 0.2126729 * c[0] ** 2.4 + 0.7151522 * c[1] ** 2.4 + 0.072175 * c[2] ** 2.4; return v > 0.022 ? v : v + (0.022 - v) ** 1.414; };
  const t = y(text), b = y(back);
  if (Math.abs(b - t) < 0.0005) return 0;
  const c = b > t ? (b ** 0.56 - t ** 0.57) * 1.14 : (b ** 0.65 - t ** 0.62) * 1.14;
  return Math.abs(c) < 0.1 ? 0 : (c > 0 ? c - 0.027 : c + 0.027) * 100;
}
