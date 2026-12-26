/** A model that holds too little cannot answer here; the host refuses it too (LEAST_CONTEXT in crates/lios-engine). */
export const LEAST_CONTEXT = 60_000;
export const tooSmall = (window: number | null | undefined): boolean => !!window && window < LEAST_CONTEXT;
/** About three words to four tokens, rounded to the thousand. */
export const tooSmallWords = (window: number): string => `Too small for LiOS-Surf: it holds about ${(Math.max(1, Math.round((window * 0.75) / 1000)) * 1000).toLocaleString("en-US")} words at once`;
