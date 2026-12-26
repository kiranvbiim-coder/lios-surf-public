// Two ways to take a failed call, and no third: the person is told, or the reason why nobody needs to be told stands next to it (scripts/design/lint.ts refuses an empty one).
/** Something the person pressed did not happen: the chat says so. */
export const tell = (what: string) => (e: unknown): void => { window.dispatchEvent(new CustomEvent("lios-failed", { detail: `${what} ${String(e).replace(/^Error: /, "")}`.trim() })); };
/** The same in these words alone, where the host's own would only stand in the way. */
export const tellPlainly = (what: string) => (): void => { window.dispatchEvent(new CustomEvent("lios-failed", { detail: what })); };
/** Nobody pressed anything and the screen stays right without the answer. */
export const quiet = (why: string) => (e: unknown): void => { console.warn(why, e); };
/** What stands in place of an answer that did not come, and why that is right. `orElse`: the value goes on in the same line of work; `instead`: it is put where the answer would have gone. */
export const orElse = <T>(value: T, why: string) => (e: unknown): T => { quiet(why)(e); return value; };
export const instead = <T>(put: (value: T) => void, value: T, why: string) => (e: unknown): void => { quiet(why)(e); put(value); };
