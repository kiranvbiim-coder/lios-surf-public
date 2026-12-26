// The program's word on a valuation workbook (finished.ts), for the person at the sheet and for the AI in the same sentences. No React, no host.
import type { SpreadsheetContent } from "../office/sheet/model";
import { type Book, finished, type Finished } from "./finished";

/** Only a workbook LiOS built is judged: a person's own tab that happens to be called "DCF" is not. Its first cell says so (company.ts). */
const OURS = "· DCF (FCFF";

/** `shows`: what a cell of the open grid displays. Null: not a valuation workbook of ours. */
export function verdict(content: SpreadsheetContent, shows: Book["shown"]): Finished | null {
  const held: Book["held"] = (tab, cell) => String(content.sheets.find((s) => s.name === tab)?.cells[cell]?.raw ?? "");
  return held("DCF", "A1").includes(OURS) ? finished({ held, shown: shows }) : null;
}

export const HONEST = "It checks that the sheet holds together, not that the numbers are true.";
/** What is missing as sentences, each with its full stop. */
export const sentences = (missing: string[]): string => missing.map((m) => (/[.!?]$/.test(m) ? m : `${m}.`)).join(" ");
/** The verdict as one text: what the AI reads is what stands before the person. */
export const verdictWords = ({ missing, own }: Finished): string =>
  [missing.length ? `Not finished: ${sentences(missing)}` : `Nothing is missing. ${HONEST}`, own.length ? `Typed with no source beside it: ${own.join(", ")}.` : ""].filter(Boolean).join(" ");
