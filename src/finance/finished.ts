// F3: whether a valuation workbook is finished, said by a program and not by the AI (finance plan, rule 4). It proves the sheet hangs together, not
// that its numbers are true: that is the second reader's work. Checks of parts the workbook does not have yet (balance sheet forecast, segments,
// peers, bounds with their source) come with those parts.

/** What the check asks of an open workbook: what a cell holds, and what it shows. */
export interface Book { held: (tab: string, cell: string) => string; shown: (tab: string, cell: string) => string }
export interface Finished {
  /** Why it is not finished, each in a sentence; empty: finished. */
  missing: string[];
  /** Numbers typed with no source recorded beside them: the person's own, listed and left alone. */
  own: string[];
}

const YEARS = ["D", "E", "F", "G", "H", "I", "J", "K", "L", "M"];
const number = (text: string) => Number(text.replace(/[,%\s]/g, "")) / (text.includes("%") ? 100 : 1);
const typed = (raw: string) => raw !== "" && !raw.startsWith("=");

/** The inputs a value is made of, by the name a person reads. Rows 23 to 29 are asked in their first year: the rest follow it. */
/** The share price is not among them: a value does not need it (where the discount rate does, the rate is what is named empty). */
const INPUTS: [string, string][] = [["B5", "shares"], ["B6", "revenue"], ["B8", "preferred shares"], ["B9", "minority interest"], ["B11", "cost of capital"], ["B12", "long-run growth"],
  ["D23", "revenue growth"], ["D24", "operating margin before depreciation"], ["D25", "depreciation"], ["D26", "tax rate"], ["D27", "spending on equipment"], ["D28", "working capital"],
  ["B60", "debt"], ["B61", "lease debt"], ["B62", "cash"], ["B63", "short-term investments"]];
/** What the run or the person may type, and so what a source is asked for. */
const CHOICES = ["B4", "B5", "B6", "B8", "B9", "B10", "B60", "B61", "B62", "B63", "B11", "B12", "B17", "D17", "B18", "D18", "D23", "D24", "D25", "D26", "D27", "D28", "D29", "B66", "B67", "B68", "B69", "B70", "B74"];
/** Cells that are the calculation itself: typed over, the value no longer follows its inputs. */
const FORMULAS = ["B19", "B20", "B41", "B42", "B43", "B44", "B45", "B46", "B47", "B83", "C83", "D83", ...[30, 31, 32, 33, 34, 38, 39, 40].flatMap((row) => YEARS.map((c) => `${c}${row}`))];

export function finished(book: Book): Finished {
  const held = (ref: string) => book.held("DCF", ref), shown = (ref: string) => book.shown("DCF", ref);
  const missing: string[] = [], own: string[] = [];
  const empty = INPUTS.filter(([ref]) => shown(ref) === "").map(([, what]) => what);
  if (held("A29") && shown("D29") === "") empty.push("lease payments");
  if (empty.length) missing.push(`Still empty: ${empty.join(", ")}.`);
  if (shown("B41")) missing.push(shown("B41"));
  const broken = [...FORMULAS, ...INPUTS.map(([ref]) => ref)].filter((ref) => shown(ref).startsWith("#"));
  if (broken.length) missing.push(`Cells showing an error: ${broken.join(", ")}.`);
  const over = FORMULAS.filter((ref) => !held(ref).startsWith("="));
  if (over.length) missing.push(`A number stands where the calculation was: ${over.join(", ")}. Undo there, so the value follows the inputs again.`);

  const cases = ["B17", "D17", "B18", "D18"].every((ref) => shown(ref) !== "");
  if (!cases) missing.push("The weak and strong cases are not filled (rows 17 and 18).");
  const [weak, middle, strong] = ["B83", "C83", "D83"].map(shown);
  if (cases && weak && weak === middle && middle === strong) missing.push(`The weak, middle and strong cases give the same value, ${middle}: the changes in rows 17 and 18 are all 0, or they no longer reach the calculation.`);
  if (cases && weak && middle && strong && !(number(weak) <= number(middle) && number(middle) <= number(strong))) missing.push(`The weak case must not be worth more than the middle one, nor the middle more than the strong one: ${weak}, ${middle}, ${strong}.`);

  // From the business to the owners: the steps must add up.
  if (shown("B45") && !shown("B41")) {
    const [business, debt, preferred, minority, other, owners] = ["B45", "B7", "B8", "B9", "B10", "B46"].map((ref) => number(shown(ref) || "0"));
    if (Math.abs(business! - debt! - preferred! - minority! + other! - owners!) > 1) missing.push("The steps from the business value to the owners' value do not add up (rows 45 to 46).");
  }

  // The run cannot write a number without its source (the sheet refuses it); one with none was typed by the person.
  const sourced = new Set<string>();
  for (let row = 2; row <= 200; row++) if (book.shown("Sources", `L${row}`) === "in the sheet") sourced.add(book.held("Sources", `A${row}`));
  // What code laid in says where it is from beside it: a filing's figure by its date, a driver as last year's carried on.
  const laid = (ref: string) => (/^D2\d$/.test(ref) ? shown(`B${ref.slice(1)}`).startsWith("Last year's") : /·/.test(shown(`C${ref.slice(1)}`)));
  for (const ref of CHOICES) if (typed(held(ref)) && !sourced.has(ref) && !laid(ref)) own.push(ref);
  return { missing, own };
}
