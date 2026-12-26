// A person's sheet as rows under header names, for boards. Values only: what a formula last gave, never the formula's work; nothing is run. What could make a number
// wrong is noted beside it (total lines, two currencies, numbers or dates that can be read two ways, cells without a value), so that a board can say it.
import * as XLSX from "xlsx";
import { bounded, Unpacks } from "./zip";

export interface Cell {
  /** Null: nothing that can be used is there. */ value: number | string | null;
  /** When the cell is a date: that day, at noon UTC. */ date?: number;
  /** Something is there but gives no value: an error such as #REF!, or a formula whose result the file does not hold. */ bad?: true;
}
export type Decimal = "." | ",";
export type DateOrder = "dmy" | "mdy";
/** The person's answers about one column, kept in the board. */
export interface HowRead { decimal?: Decimal; dates?: DateOrder; /** Lines the person said are totals, as "name|number". */ leave?: string[] }
export interface Column {
  /** The currencies its cells are marked with. */ currencies: string[];
  /** Its numbers can be read two ways, or are written two ways in one column; an example of what was found. */ number?: { problem: "ask" | "mixed"; example: string };
  date?: { problem: "ask" | "mixed"; example: string };
  percent: boolean;
  /** Its numbers say minus with "Dr" or with a sign at the end. */ signed?: Signed[];
}
export type Signed = "dr" | "end";
/** A line that equals the lines above it but has an ordinary name: counted, and asked about. */
export interface Maybe { line: string; value: number; columns: string[]; key: string }
export interface Table {
  name: string; headers: string[]; rows: Cell[][]; columns: Column[];
  /** Lines that add the others up, left out so that nothing is counted twice. */ totals: number;
  /** Of those, the ones taken for a total by their name alone: a line above could not be read. */ unchecked: number;
  /** Names that say "total" on lines that do not add up the ones above: counted. */ counted: string[];
  maybe: Maybe[];
  /** Rows that are hidden or filtered away in the file. They are counted. */ hidden: number;
  /** Headings that stand more than once; the first of them is meant by the name. */ twice: string[];
}

export const MOST_BYTES = 20 * 1024 * 1024;
const MOST_ROWS = 200_000, MOST_COLUMNS = 200, DAY = 86_400_000;
export class SheetUnread extends Error {}

const day = (year: number, month: number, date: number): number | null => {
  const at = Date.UTC(year, month - 1, date, 12), back = new Date(at);
  return back.getUTCFullYear() === year && back.getUTCMonth() === month - 1 && back.getUTCDate() === date ? at : null;
};
const fullYear = (text: string): number => (text.length === 2 ? 2000 + Number(text) : Number(text));

/** The two ways of writing 03/04/2026 cannot be told apart from one cell: the whole column says which it is, else the person. */
const SLASH = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/;
/** A time of day behind a date; boards count days. */
const TIME = /(?<=\d)(?:[ T]+|,\s*)\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[ap]\.?m\.?)?\s*(?:Z|[+-]\d{2}:?\d{2})?$/i;
const FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** "Dec", "Sept." and "December" are a month; "Marathon" is not. */
const monthOf = (word: string): number => FULL.findIndex((m) => m.startsWith(word.toLowerCase())) + 1;
function orderOf(texts: string[]): { order: DateOrder; problem?: "ask" | "mixed"; example: string } {
  let dmy = false, mdy = false, either = "";
  for (const text of texts) {
    const found = SLASH.exec(text.replace(/^'/, "").replace(TIME, ""));
    if (!found) continue;
    if (Number(found[1]) > 12) dmy = true;
    else if (Number(found[2]) > 12) mdy = true;
    else if (found[1] !== found[2]) either ||= text;
  }
  if (dmy && mdy) return { order: "dmy", problem: "mixed", example: either };
  if (mdy) return { order: "mdy", example: "" };
  return { order: "dmy", ...(!dmy && either ? { problem: "ask" as const } : {}), example: either };
}

function written(whole: string, order: DateOrder): number | null {
  const text = whole.replace(/^'/, "").replace(TIME, "");
  let found = /^(\d{4})([/.-])(\d{1,2})\2(\d{1,2})$/.exec(text);
  if (found) return day(Number(found[1]), Number(found[3]), Number(found[4]));
  found = SLASH.exec(text);
  if (found) return order === "dmy" ? day(fullYear(found[3]), Number(found[2]), Number(found[1])) : day(fullYear(found[3]), Number(found[1]), Number(found[2]));
  found = /^(\d{1,2})(?:st|nd|rd|th)?[ -]([A-Za-z]{3,9})\.?[ ,-]+(\d{4}|\d{2})$/i.exec(text);
  if (found) { const month = monthOf(found[2]); return month ? day(fullYear(found[3]), month, Number(found[1])) : null; }
  found = /^([A-Za-z]{3,9})\.?[ -](\d{1,2})(?:st|nd|rd|th)?[ ,-]+(\d{4}|\d{2})$/i.exec(text);
  if (found) { const month = monthOf(found[1]); return month ? day(fullYear(found[3]), month, Number(found[2])) : null; }
  return null;
}

const MARKS: [RegExp, string][] = [[/₹|\bRs\.?(?=\s|\d)|\bINR\b/i, "₹"], [/\$|\bUSD\b/i, "$"], [/€|\bEUR\b/i, "€"], [/£|\bGBP\b/i, "£"], [/¥|\bJPY\b/i, "¥"]];
export const currencyOf = (text: string): string | null => MARKS.find(([mark]) => mark.test(text))?.[1] ?? null;

/** The digits of a written amount, without currency, sign and percent; null when it is not one. */
function bare(text: string): { digits: string; below: boolean; percent: boolean; signed?: Signed } | null {
  // "500/-" means rupees only, not minus. A leading apostrophe is how a sheet keeps digits as typed; no-break and thin spaces group thousands.
  let t = text.trim().replace(/^'/, "").replace(/(?<=\d)[\u00a0\u2007\u2009\u202f](?=\d{3}(?!\d))/g, "").replace(/(?:₹|\$|€|£|¥|\b(?:Rs\.?|INR|USD|EUR|GBP|JPY)(?=\s|\d|$))/gi, "").replace(/\s*\/-\s*$/, "").trim().replace(/^'/, "");
  // Bank statements: "1,200.00 Dr" goes out, "Cr" comes in; some programs put the minus at the end.
  let signed: Signed | undefined, out = false;
  const side = /(?<=[\d)\s])(dr|cr)\.?$/i.exec(t);
  if (side) { signed = "dr"; out = side[1]!.toLowerCase() === "dr"; t = t.slice(0, side.index).trim(); }
  else if (/\d\s*[-−]$/.test(t)) { signed = "end"; out = true; t = t.slice(0, -1).trim(); }
  const percent = t.endsWith("%");
  if (percent) t = t.slice(0, -1).trim();
  let below = /^\(.*\)$/.test(t);
  if (below) t = t.slice(1, -1).trim();
  const sign = /^[+\-−]/.exec(t);
  if (sign) { below ||= sign[0] !== "+"; t = t.slice(1).trim(); }
  return /^(?:\d[\d.,]*|[.,]\d+)$/.test(t) && !/[.,]$/.test(t) ? { digits: t, below: below || out, percent, ...(signed ? { signed } : {}) } : null;
}
const grouped = (digits: string, group: string, decimal: string): boolean =>
  new RegExp(`^(?:\\d+|\\d{1,3}(?:\\${group}\\d{2})*\\${group}\\d{3}|\\d{1,3}(?:\\${group}\\d{3})+)?(?:\\${decimal}\\d+)?$`).test(digits);
/** What one written amount shows about the column: which sign is the decimal one, or that it could be either. */
function says(digits: string): Decimal | "either" | null {
  const point = grouped(digits, ",", "."), comma = grouped(digits, ".", ",");
  if (point && comma) return /^\d{1,3}[.,]\d{3}$/.test(digits) ? "either" : null; // a plain whole number says nothing
  return point ? "." : comma ? "," : null;
}

export function amount(text: string, decimal: Decimal = "."): number | null {
  const found = bare(text);
  if (!found) return null;
  const group = decimal === "." ? "," : ".";
  if (!grouped(found.digits, group, decimal)) return null;
  const n = Number(found.digits.replaceAll(group, "").replace(decimal, "."));
  return Number.isFinite(n) ? (found.below ? -n : n) : null;
}

function decimalOf(texts: string[]): { decimal: Decimal; problem?: "ask" | "mixed"; example: string } {
  let point = false, comma = false, either = "", marked = false;
  for (const text of texts) {
    const found = bare(text);
    if (!found) continue;
    const said = says(found.digits);
    if (said === ".") point = true;
    else if (said === ",") comma = true;
    else if (said === "either") either ||= text;
    // Rupees, dollars and pounds are written with the point as the decimal sign.
    if (["₹", "$", "£"].includes(currencyOf(text) ?? "")) marked = true;
  }
  if (point && comma) return { decimal: ".", problem: "mixed", example: either };
  if (comma) return { decimal: ",", example: "" };
  return { decimal: ".", ...(!point && !marked && either ? { problem: "ask" as const } : {}), example: either };
}

export function readTables(name: string, bytes: Uint8Array, how: Record<string, HowRead> = {}): Table[] {
  if (bytes.length > MOST_BYTES) throw new SheetUnread("The file is larger than 20 MB.");
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    try { bytes = bounded(bytes); } catch (cause) { throw cause instanceof Unpacks ? new SheetUnread(cause.message, { cause }) : cause; }
  }
  const plain = /\.(csv|tsv|txt|html)$/i.test(name);
  let book: XLSX.WorkBook;
  try {
    book = plain
      ? XLSX.read(new TextDecoder("utf-8").decode(bytes), { type: "string", raw: true })
      : XLSX.read(bytes, { type: "array", cellNF: true, cellDates: false, cellFormula: true, cellStyles: true, sheetStubs: true, cellHTML: false });
  } catch (cause) { throw new SheetUnread(/\.html$/i.test(name) ? "No table was found on that page." : "The file could not be read. It has to be an Excel, OpenDocument or CSV file.", { cause }); }
  const from1904 = book.Workbook?.WBProps?.date1904 === true;
  return book.SheetNames.slice(0, 50).map((sheet) => table(sheet, book.Sheets[sheet]!, from1904, how)).filter((t): t is Table => t !== null);
}

/** Words a total line begins with (or ends with). Such a name alone drops nothing: the number has to add up as well. */
const WORD = /^(?:(?:grand|sub|net|gross|page)[ -]?)?(?:totals?|sum|balance)\b|\btotals?\s*:?$/i;
/** A name that is nothing but a total: if it is counted all the same, that is said. */
const JUST_TOTAL = /^(?:(?:grand|sub|net|gross|page)[ -]?)?(?:totals?|sum|balance)(?:[ -](?:amount|due|value|paid|payable|expenses?|sales|received|outstanding|(?:carried|brought) forward|c\/[fd]|b\/[fd]))?(?:\s*\(.*\))?(?:\s+for\s.+)?\s*:?$/i;
const near = (sum: number, n: number): boolean => Math.abs(sum - n) < 0.005 || (Math.abs(n) >= 100 && Number.isInteger(n) && Math.round(sum) === n);

/** A formula that only adds two or more cells of its own column above it (=B2+B3, =SUM(B2:B5,B7), SUBTOTAL): a total, whatever the line is called. */
function addsAbove(formula: string, r: number, c: number): boolean {
  const f = formula.replace(/^=/, "").replace(/[\s$]/g, "").toUpperCase().replace(/SUBTOTAL\(\d+,/g, "(").replace(/SUM\(/g, "(");
  if (/[A-Z]\(/.test(f) || !/^[A-Z0-9:,+()]+$/.test(f)) return false;
  let cells = 0;
  for (const term of f.replace(/[()]/g, "").split(/[,+]/)) {
    const found = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(term);
    if (!found) return false;
    const [, from, first, to = from, last = first] = found;
    if (XLSX.utils.decode_col(from!) !== c || XLSX.utils.decode_col(to!) !== c || Number(last) > r || Number(first) > Number(last)) return false;
    cells += Number(last) - Number(first) + 1;
  }
  return cells >= 2;
}

/** What some lines of a column come to, and how many of its cells there gave no number. */
interface Sums { sum: number; n: number; unread: number }
const add = (to: Sums, cell: Cell): void => {
  if (typeof cell.value === "number" && cell.date === undefined) { to.sum += cell.value; to.n++; }
  else if (cell.bad || (typeof cell.value === "string" && cell.date === undefined)) to.unread++;
};

/** A year as a heading: "2025", "FY 2025-26". */
const YEAR = /^(?:FY[ -]?)?(?:19|20)\d\d(?:[-/]\d{2})?$/i;

function table(name: string, ws: XLSX.WorkSheet, from1904: boolean, how: Record<string, HowRead>): Table | null {
  if (!ws["!ref"]) return null;
  const range = XLSX.utils.decode_range(ws["!ref"]);
  if (range.e.r - range.s.r > MOST_ROWS) throw new SheetUnread(`The sheet "${name}" has more than ${MOST_ROWS} rows.`);
  const last = Math.min(range.e.c, range.s.c + MOST_COLUMNS - 1);
  const at = (r: number, c: number) => ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
  const textOf = (cell: XLSX.CellObject | undefined): string => (cell?.v === undefined || cell.v === null || cell.t === "e" ? "" : String(cell.v).trim());
  // The header row is the one with the most words among the first twenty (the earliest of them): a title and a blank line may stand above it.
  // Years are headings too, in a row that holds nothing but them and at most one word ("Item | 2025 | 2026").
  let head = -1, most = 0;
  for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 20); r++) {
    let words = 0, years = 0, other = 0;
    for (let c = range.s.c; c <= last; c++) {
      const cell = at(r, c), text = textOf(cell);
      if (!text) continue;
      if (YEAR.test(text)) years++; else if (cell?.t === "s" && !bare(text) && written(text, "dmy") === null) words++; else other++;
    }
    const named = !other && words <= 1 ? words + years : words;
    if (named > most && named >= Math.min(2, last - range.s.c + 1)) { most = named; head = r; }
  }
  if (head < 0) return null;
  const headers: string[] = [], places: number[] = [], twice: string[] = [];
  for (let c = range.s.c; c <= last; c++) {
    const title = textOf(at(head, c));
    if (!title) continue;
    let unique = title;
    for (let n = 2; headers.includes(unique); n++) unique = `${title} ${n}`;
    if (unique !== title && !twice.includes(title)) twice.push(title);
    headers.push(unique); places.push(c);
  }
  // A cell merged downwards names all of its rows; only words are carried down, a number never counts twice.
  const carried = new Map<string, XLSX.CellObject>();
  for (const merge of ws["!merges"] ?? []) {
    const first = at(merge.s.r, merge.s.c);
    if (first?.t === "s") for (let r = merge.s.r + 1; r <= merge.e.r; r++) carried.set(XLSX.utils.encode_cell({ r, c: merge.s.c }), first);
  }
  const get = (r: number, c: number) => carried.get(XLSX.utils.encode_cell({ r, c })) ?? at(r, c);

  const read = places.map((c, i) => {
    const texts: string[] = [];
    for (let r = head + 1; r <= range.e.r; r++) { const cell = get(r, c); if (cell?.t === "s" && textOf(cell)) texts.push(textOf(cell)); }
    const answered = how[headers[i]!], numbers = decimalOf(texts), dates = orderOf(texts);
    return { numbers, dates, decimal: answered?.decimal ?? numbers.decimal, order: answered?.dates ?? dates.order, answered };
  });
  const columns: Column[] = read.map((r) => ({
    currencies: [], percent: false,
    ...(r.numbers.problem && !r.answered?.decimal ? { number: { problem: r.numbers.problem, example: r.numbers.example } } : {}),
    ...(r.dates.problem && !r.answered?.dates ? { date: { problem: r.dates.problem, example: r.dates.example } } : {}),
  }));
  const mark = (column: Column, currency: string | null) => { if (currency && !column.currencies.includes(currency)) column.currencies.push(currency); };

  const rows: Cell[][] = [];
  let totals = 0, hidden = 0, unchecked = 0;
  const counted: string[] = [], maybe: Maybe[] = [];
  // What stands above, per column: all counted lines, and those since the last total.
  const none = () => places.map(() => ({ sum: 0, n: 0, unread: 0 }));
  const all = none();
  let since = none();
  const hiddenRows = ws["!rows"] ?? [];
  const lines: { r: number; row: Cell[]; adds: boolean; words: string[]; numbers: { i: number; n: number }[]; named: boolean; below?: Sums[] }[] = [];
  for (let r = head + 1; r <= range.e.r; r++) {
    let adds = false;
    const row = places.map((c, i): Cell => {
      const cell = get(r, c);
      if (typeof cell?.f === "string" && addsAbove(cell.f, r, c)) adds = true;
      if (!cell) return { value: null };
      if (cell.t === "e") return { value: null, bad: true };
      if (cell.v === undefined || cell.v === null) return cell.f ? { value: null, bad: true } : { value: null };
      if (cell.t === "n") {
        const n = cell.v as number, format = typeof cell.z === "string" ? cell.z : "";
        if (format && XLSX.SSF.is_date(format) && n > 0) {
          // Day 25569 of the 1900 calendar is 1 January 1970.
          const date = (Math.floor(n) + (from1904 ? 1462 : 0) - 25569) * DAY + DAY / 2;
          return { value: new Date(date).toISOString().slice(0, 10), date };
        }
        mark(columns[i]!, currencyOf(format.replace(/\[\$-[^\]]*\]/g, "").replace(/\[\$([^\]-]*)[^\]]*\]/g, "$1")));
        if (format.includes("%")) { columns[i]!.percent = true; return { value: Math.round(n * 1e8) / 1e6 }; }
        return { value: n };
      }
      const text = textOf(cell);
      if (!text) return { value: null };
      if (/^#(?:REF!|N\/A|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!)$/i.test(text)) return { value: null, bad: true };
      const date = written(text, read[i]!.order);
      if (date !== null) return { value: text, date };
      const number = amount(text, read[i]!.decimal);
      if (number === null) return { value: text };
      mark(columns[i]!, currencyOf(text));
      const signed = bare(text)!.signed, column = columns[i]!;
      if (signed && !column.signed?.includes(signed)) (column.signed ??= []).push(signed);
      if (text.endsWith("%")) columns[i]!.percent = true;
      return { value: number };
    });
    if (!row.some((cell) => cell.value !== null || cell.bad)) continue;
    const words = row.flatMap((cell) => (typeof cell.value === "string" && cell.date === undefined ? [cell.value] : []));
    const numbers = row.flatMap((cell, i) => (typeof cell.value === "number" && cell.date === undefined ? [{ i, n: cell.value }] : []));
    lines.push({ r, row, adds, words, numbers, named: words.some((w) => WORD.test(w)) });
  }
  // A total may stand above its lines too: each total-named line also gets what is below it, to the next such line and in all.
  const segment = none(), rest = none();
  for (let k = lines.length - 1; k >= 0; k--) {
    const line = lines[k]!;
    if (line.named) line.below = [...segment.map((s) => ({ ...s })), ...rest.map((s) => ({ ...s }))];
    if (line.named || line.adds) { segment.forEach((s) => { s.sum = 0; s.n = 0; s.unread = 0; }); continue; }
    line.row.forEach((cell, i) => { add(segment[i]!, cell); add(rest[i]!, cell); });
  }
  // Is it a total? A formula says so. Else the number has to add up the lines above (or below), together with a total's name or with no name (and no date) at all.
  for (const { r, row, adds, words, numbers, named, below } of lines) {
    const label = words[0] ?? "";
    const addsUp = (least: number) => ({ i, n }: { i: number; n: number }) => [since[i]!, all[i]!].some((t) => t.n >= least && near(t.sum, n));
    const addsBelow = ({ i, n }: { i: number; n: number }) => [below?.[i], below?.[places.length + i]].some((t) => t !== undefined && t.n >= 2 && near(t.sum, n));
    let total = adds
      || numbers.some(({ i, n }) => read[i]!.answered?.leave?.includes(`${label}|${n}`))
      || (named && (numbers.some(addsUp(1)) || numbers.some(addsBelow) || (!numbers.length && row.filter((cell) => cell.value !== null || cell.bad).length === 1)))
      || (!words.length && row.every((cell) => cell.date === undefined) && numbers.length > 0 && numbers.every(addsUp(2)));
    // A line above could not be read, so the sum cannot be tried: the name decides, and that is said.
    if (!total && named && numbers.some(({ i }) => all[i]!.unread || (!all[i]!.n && below![places.length + i]!.unread))) { total = true; unchecked++; }
    if (total) { totals++; since = none(); continue; }
    if (named && JUST_TOTAL.test(label)) counted.push(label);
    else if (numbers.length && numbers.every(addsUp(2)) && maybe.length < 20) maybe.push({ line: label, value: numbers[0]!.n, columns: numbers.map(({ i }) => headers[i]!), key: `${label}|${numbers[0]!.n}` });
    row.forEach((cell, i) => { add(all[i]!, cell); add(since[i]!, cell); });
    if (hiddenRows[r]?.hidden) hidden++;
    rows.push(row);
  }
  return { name, headers, rows, columns, totals, unchecked, counted, maybe, hidden, twice };
}
