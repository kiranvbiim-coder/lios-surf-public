/** Which numbers of which sheets a document or a presentation uses, and which of them are no longer what the sheet says. No React, no host.
 *  A file is known by the key the host gives it, never by its name; a number by the words that label it (the row's and the column's), never by its address. */

/** `at` is for showing: "Sheet1!B4". */
export interface Cell { at: string; row: string; column: string; value: string }
export interface Sheet { title: string; /** Keys of the folders the file lies in. */ folders: string[]; cells: Cell[] }
export interface Link { /** The file keys of the document or presentation, and of the sheet. */ target: string; sheet: string; /** The sheet's name, for saying. */ title: string; cell: Pick<Cell, "at" | "row" | "column">; /** As it stands in the target. */ written: string; /** The newer value the person said no to: not offered again. */ kept?: string }
export interface Links { /** The labelled numbers of each sheet file as they were when it was last open. */ sheets: Record<string, Sheet>; links: Link[] }
/** `now` is null when the number can no longer be found for sure. */
export interface Changed { link: Link; now: string | null }

/** As many numbers of one sheet file as are remembered. */
export const MOST_CELLS = 500;
export const NONE: Links = { sheets: {}, links: [] };

/** "1,200" and "1 200" are the same number; "1,5" and "15" are not: a comma counts for nothing only before three digits. */
export const same = (a: string, b: string | undefined) => plain(a) === plain(b ?? "");
const plain = (number: string) => number.replace(/\s/g, "").replace(/,(?=\d{3}(\D|$))/g, "");
/** A cell is remembered when what it shows is a number, with whatever signs stand around it. */
const isNumber = (shown: string): boolean => /\d/.test(shown) && !/[A-Za-z]/.test(shown) && shown.length <= 40;
/** A label is words, or a year standing over or beside the numbers. */
const isLabel = (shown: string): boolean => shown !== "" && (!isNumber(shown) || /^(19|20)\d\d$/.test(shown));

/** One filled cell as the grid shows it. */
export interface Seen { sheet: string; row: number; col: number; ref: string; shown: string }
const sheetOf = (at: string) => at.slice(0, at.lastIndexOf("!"));
const place = (cell: Pick<Cell, "at" | "row" | "column">) => JSON.stringify([sheetOf(cell.at), cell.row, cell.column]);

/** The numbers that can be followed: those whose labels (nearest to the left, nearest above) name them and nothing else. */
export function labelled(seen: readonly Seen[]): Cell[] {
  const sorted = [...seen].sort((a, b) => a.row - b.row || a.col - b.col), left = new Map<string, string>(), above = new Map<string, string>(), cells: Cell[] = [];
  for (const { sheet, row, col, ref, shown } of sorted) {
    const across = `${sheet}\n${row}`, down = `${sheet}\n${col}`;
    if (isLabel(shown)) { left.set(across, shown); above.set(down, shown); }
    else if (isNumber(shown)) cells.push({ at: `${sheet}!${ref}`, row: left.get(across) ?? "", column: above.get(down) ?? "", value: shown });
  }
  const often = new Map<string, number>();
  for (const cell of cells) often.set(place(cell), (often.get(place(cell)) ?? 0) + 1);
  return cells.filter((cell) => (cell.row !== "" || cell.column !== "") && often.get(place(cell)) === 1).slice(0, MOST_CELLS);
}

export function changedFor(all: Links, target: string): Changed[] {
  return all.links.flatMap((link) => {
    const sheet = link.target === target ? all.sheets[link.sheet] : undefined;
    if (!sheet) return [];
    const now = sheet.cells.find((cell) => place(cell) === place(link.cell))?.value ?? null;
    return now !== null && (same(now, link.written) || (link.kept !== undefined && same(now, link.kept))) ? [] : [{ link, now }];
  });
}

const sameLink = (a: Link, b: Link) => a.target === b.target && a.sheet === b.sheet && place(a.cell) === place(b.cell);
/** One link for a number of a sheet in a target: a second one for the same number takes the first one's place. */
export const withLink = (all: Links, link: Link): Links => ({ ...all, links: [...all.links.filter((l) => !sameLink(l, link)), link] });
export const withoutLink = (all: Links, link: Link): Links => ({ ...all, links: all.links.filter((l) => !sameLink(l, link)) });

/** What the AI of a chat may see: the sheets that lie in its folder, and those this document already uses. */
export const visibleSheets = (all: Links, folder: string | null, target: string | undefined): [string, Sheet][] =>
  Object.entries(all.sheets).filter(([key, sheet]) => (folder !== null && sheet.folders.includes(folder)) || all.links.some((l) => l.target === target && l.sheet === key));
