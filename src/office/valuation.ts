// "Value it with the AI" (E1): the screen asks, the window that holds the chats does it (App.tsx offers itself here).

/** The skill value-a-company sends so many helpers out at the start, and one checker at the end. */
export const VALUATION_HELPERS = 3;
/** A run stops after so many requests to the person's AI, the helpers' among them, or earlier at their own limits: 60 for the chat that
 *  writes, 20 for each helper and 20 for the checker (the skill holds each to 15 look-ups). The host allows 200 at the most. */
export const VALUATION_REQUESTS = 60 + VALUATION_HELPERS * 20 + 20;
/** Said before the press. */
export const VALUATION_COST = `Value it with the AI uses your own AI account: it sends out ${VALUATION_HELPERS} helpers and a checker, and asks your AI at most ${VALUATION_REQUESTS} times in all. Your own usage limit stops it earlier, and you can stop it at any time.`;
/** `name`: the company, for the chat's title; `sheet`: the open sheet's screen id; `words`: the first message; `cells`: which lines of the finance add-on
 *  each cell takes (office/sheet/sources.ts, KEYS). Answers null when it has begun, else why not. */
export type StartValuation = (name: string, sheet: string, words: string, cells: Record<string, readonly string[]>) => Promise<string | null>;

let start: StartValuation | null = null;
export const offerValuation = (next: StartValuation): void => { start = next; };
export const valueWithAi: StartValuation = (name, sheet, words, cells) => (start ? start(name, sheet, words, cells) : Promise.resolve("The AI is not ready yet."));
