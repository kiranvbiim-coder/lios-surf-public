/** What the person or the computer asks of the one look: more contrast, nothing see-through, how close rows stand, how much moves. Written on <html> as attributes; tokens.css reads them.
 *  Without a choice the attribute still says what holds now, and it changes with the computer. The light itself (`data-state`) is the shell's. */
import type { Motion } from "./motion";
import { newLook } from "./newlook/look";
export type Density = "calm" | "balanced" | "compact";
const KEYS = { contrast: "lios-contrast", transparency: "lios-transparency", density: "lios-density", motion: "lios-motion", text: "lios-text", letters: "lios-letters", words: "lios-words" };
const asks = (query: string): boolean => window.matchMedia(query).matches;
const keep = (key: string, value: string | null) => { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); applyLook(); };

export const getDensity = (): Density => { const v = localStorage.getItem(KEYS.density); return v === "balanced" || v === "compact" ? v : "calm"; };
export const setDensity = (density: Density): void => keep(KEYS.density, density === "calm" ? null : density);
/** How large the words are. */
export type TextSize = "small" | "normal" | "large";
export const getTextSize = (): TextSize => { const v = localStorage.getItem(KEYS.text); return v === "small" || v === "large" ? v : "normal"; };
export const setTextSize = (size: TextSize): void => keep(KEYS.text, size === "normal" ? null : size);
/** Which letters: the terminal's, the computer's own, or book letters for what is read. */
export type Letters = "look" | "terminal" | "plain" | "book";
export const getLetters = (): Letters => { const v = localStorage.getItem(KEYS.letters); return v === "plain" || v === "book" || v === "terminal" ? v : newLook() ? "look" : "terminal"; };
export const setLetters = (letters: Letters): void => keep(KEYS.letters, letters === "look" ? null : letters);
/** The colours of words. */
export type Words = "mix" | "ember" | "mint" | "violet";
export const getWords = (): Words => { const v = localStorage.getItem(KEYS.words); return v === "ember" || v === "mint" || v === "violet" ? v : "mix"; };
export const setWords = (words: Words): void => keep(KEYS.words, words === "mix" ? null : words);
/** The person's own choice; what holds with the computer's wish in it is `motionNow` (motion.ts). */
export const getMotion = (): Motion => { const v = localStorage.getItem(KEYS.motion); return v === "calm" || v === "off" ? v : "full"; };
export const setMotion = (motion: Motion): void => keep(KEYS.motion, motion === "full" ? null : motion);
/** More contrast, and nothing see-through: on when the person or the computer asks for it. */
export const getMoreContrast = (): boolean => localStorage.getItem(KEYS.contrast) === "more";
export const setMoreContrast = (on: boolean): void => keep(KEYS.contrast, on ? "more" : null);
export const getSolid = (): boolean => localStorage.getItem(KEYS.transparency) === "reduced";
export const setSolid = (on: boolean): void => keep(KEYS.transparency, on ? "reduced" : null);

/** The computer saves its battery: calm, unless the person chose no movement at all. Told by the host, since a page cannot know it. */
let saving = false;
export function saveBattery(on: boolean): void { if (on !== saving) { saving = on; applyLook(); } }

function applyLook(): void {
  const say = (name: string, value: string | null) => { if (value) document.documentElement.setAttribute(name, value); else document.documentElement.removeAttribute(name); };
  say("data-contrast", getMoreContrast() || asks("(prefers-contrast: more)") ? "more" : null);
  say("data-transparency", getSolid() || asks("(prefers-reduced-transparency: reduce)") ? "reduced" : null);
  const density = getDensity();
  say("data-density", density === "calm" ? null : density);
  const text = getTextSize();
  say("data-text", text === "normal" ? null : text);
  const letters = getLetters(), words = getWords();
  say("data-letters", letters === "look" || (letters === "terminal" && !newLook()) ? null : letters);
  say("data-look", newLook() ? "new" : null);
  say("data-words", words === "mix" ? null : words);
  const motion = getMotion();
  say("data-motion", motion !== "full" ? motion : saving ? "calm" : null);
}

/** From the start on, and again whenever the computer changes its mind. */
export function startLook(): void {
  localStorage.removeItem("lios-appearance"); // the choice of light or dark, up to version 0.1
  applyLook();
  for (const query of ["(prefers-contrast: more)", "(prefers-reduced-transparency: reduce)"]) window.matchMedia(query).addEventListener("change", applyLook);
}
