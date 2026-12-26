// "Value it with the AI" (E1): the sheet opens with the filed figures, and a new chat beside it fills what it still needs. The host marks that chat
// (office/valuation.ts); the words are only what the model is asked.
import { KEYS } from "../office/sheet/sources";
import { valueWithAi } from "../office/valuation";
import { hearScreens, screens } from "../screens/contract";

/** The sheet screens standing now: taken before a sheet is opened, so that the new one is told from an older one of the same title. */
export const standingSheets = (): Set<string> => new Set(screens().filter((s) => s.id.startsWith("sheet:")).map((s) => s.id));

/** The id of the sheet screen of that title that did not stand `before`, once it does; null when it has not within `within` ms. */
export function sheetScreenId(title: string, before: Set<string>, within = 30_000): Promise<string | null> {
  const found = () => screens().findLast((s) => s.id.startsWith("sheet:") && !before.has(s.id) && s.title === title)?.id ?? null;
  // `Promise.withResolvers` is not in this project's TypeScript lib (tsconfig), so the executor form.
  return new Promise((done) => {
    let stop = () => {};
    const finish = (id: string | null) => { clearTimeout(timer); stop(); done(id); };
    const timer = setTimeout(() => finish(null), within);
    stop = hearScreens(() => { const id = found(); if (id) finish(id); });
    const now = found();
    if (now) finish(now);
  });
}

const wordsFor = (company: string, ticker: string, screen: string): string => `[LiOS: a valuation run]
Sheet: ${screen}
Use the skill value-a-company. Value ${company} (${ticker}) in the open sheet. Read the sheet, then fill what it still says is needed and check what it takes as 0: filings and the add-on's data tools first, then my own provider, then the web (read the page itself). Every number with its source; what you cannot find stays needed, with where you looked. Before you say it is finished, run the sheet's check_valuation; while it lists anything it is not finished: say what it lists. At the end: the value, what it hangs on most, and what is weakest.`;

/** Answers null when the run has begun, else why not. */
export async function startValuation(company: string, ticker: string, title: string, before: Set<string>): Promise<string | null> {
  const screen = await sheetScreenId(title, before);
  return screen ? valueWithAi(company, screen, wordsFor(company, ticker, screen), KEYS) : "The sheet did not open, so the AI was not started.";
}
