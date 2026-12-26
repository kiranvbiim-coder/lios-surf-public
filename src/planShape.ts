/** As the AI is asked for a plan (before-tool.js): numbered steps. A question after them ("Shall I go ahead?") does not unmake it. */
export const isPlan = (words: string): boolean => /^\s*(?:\*\*|#+\s*)?1[.)]\s+\S/m.test(words);
