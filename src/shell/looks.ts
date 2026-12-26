// How it looks, as a short list the search and the engine both use: each choice can be set and set back (docs/E2-ONE-DOOR.md, the harmless settings).
import { newLook } from "../newlook/look";
import * as theme from "../theme";

export interface Look { key: string; name: string; get: () => string; set: (value: string) => void; /** value → what the person reads and other words for it */ choices: readonly (readonly [value: string, label: string, words: string])[] }
const onOff = (on: string, off: string) => [["on", "On", on], ["off", "Off", off]] as const;
export const LOOKS: readonly Look[] = [
  { key: "text", name: "Text size", get: theme.getTextSize, set: (v) => theme.setTextSize(v as theme.TextSize), choices: [["small", "Small", "smaller letters, make the letters smaller, smaller text, small font"], ["normal", "Normal", "normal letters, normal text, letters as before"], ["large", "Large", "bigger letters, larger letters, make the letters bigger, bigger text, larger font"]] },
  { key: "letters", name: "Letters", get: theme.getLetters, set: (v) => theme.setLetters(v as theme.Letters), choices: [...(newLook() ? [["look", "Surf", "the letter of this look"] as [string, string, string]] : []), ["terminal", "Typewriter", "typewriter font, monospace"], ["plain", "Plain", "plain font, system font"], ["book", "Book", "book letters, serif font"]] },
  { key: "words", name: "Colours of words", get: theme.getWords, set: (v) => theme.setWords(v as theme.Words), choices: [["mix", "Mix", "colors mixed"], ["ember", "Ember", "warm colors, apricot"], ["mint", "Mint", "green words"], ["violet", "Violet", "violet words"]] },
  { key: "density", name: "Space between lines", get: theme.getDensity, set: (v) => theme.setDensity(v as theme.Density), choices: [["calm", "Calm", "more space between lines, airy"], ["balanced", "Balanced", "less space between lines"], ["compact", "Compact", "tight rows, dense"]] },
  { key: "motion", name: "Movement", get: theme.getMotion, set: (v) => theme.setMotion(v as Parameters<typeof theme.setMotion>[0]), choices: [["full", "Full", "animations on"], ["calm", "Calm", "less movement, less animation"], ["off", "Off", "no movement, stop animations"]] },
  { key: "contrast", name: "More contrast", get: () => (theme.getMoreContrast() ? "on" : "off"), set: (v) => theme.setMoreContrast(v === "on"), choices: onOff("higher contrast, easier to read", "less contrast") },
  { key: "solid", name: "Nothing see-through", get: () => (theme.getSolid() ? "on" : "off"), set: (v) => theme.setSolid(v === "on"), choices: onOff("no glass, solid ground", "glass, see through") },
];
export const lookLabel = (look: Look, value: string): string => look.choices.find(([v]) => v === value)?.[1] ?? value;
