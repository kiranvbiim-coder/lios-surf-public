/** The light families as steps of OKLCH: one hue and one strength each, the same lightness for the same job. src/tokens.css holds the results; check-apca.ts compares. */
export interface Family { /** Lightness, strength and hue of the light itself. */ light: [L: number, C: number, H: number] }
export const FAMILIES: Record<string, Family> = {
  violet: { light: [0.8, 0.105, 312] },
  indigo: { light: [0.79, 0.095, 282] },
  // No clay: beside amber it cannot be told apart surely.
  rose: { light: [0.8, 0.07, 0] },
  bone: { light: [0.85, 0.013, 85] },
};
export const STEPS = ({ light: [L, C, H] }: Family): [name: string, L: number, C: number, H: number][] => [
  ["light", L, C, H], ["light-hover", Math.min(0.94, L + 0.055), C * 0.8, H], ["on-light", 0.17, Math.min(0.03, C * 0.4), H], ["light-core", 0.985, Math.min(0.008, C * 0.1), H],
];
/** How far two lights must lie apart in OKLab (0.02 is just seen side by side): from amber most, it is the one light that asks for something. */
export const APART = { ask: 0.1, danger: 0.055, fault: 0.055 };
