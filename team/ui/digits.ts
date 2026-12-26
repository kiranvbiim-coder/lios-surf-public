/** Digits of any script as 0 to 9: people type numbers with the keyboard they have (१२, ௧௨). Unicode keeps each script's ten digits together. */
export const digits = (s: string): string => [...s.normalize("NFKC")].filter((c) => /\p{Nd}/u.test(c)).map((c) => { const at = c.codePointAt(0)!; let p = at; while (/\p{Nd}/u.test(String.fromCodePoint(p - 1))) p--; return (at - p) % 10; }).join("");
