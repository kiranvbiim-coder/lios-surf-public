// The person's own price file (CSV): dates and closing prices. LiOS has no price source of its own, so nothing here is ever filled in or carried forward:
// a line it cannot read is named, a missing close stays a gap.

export interface Day { date: string; close: number | null }

const MOST_ROWS = 20_000;
/** Longer without a price than any exchange's holidays: the line is not drawn across it. */
const GAP_DAYS = 10;

function cells(line: string): string[] {
  const out: string[] = [];
  let word = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted && c === '"' && line[i + 1] === '"') { word += '"'; i++; }
    else if (c === '"') quoted = !quoted;
    else if (c === "," && !quoted) { out.push(word.trim()); word = ""; }
    else word += c;
  }
  out.push(word.trim());
  return out;
}

const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(Date.parse(s)).toISOString().startsWith(s);
/** 1234.5 or "1,234.50"; never a guess at what a comma as the decimal sign meant. */
const price = (s: string) => (/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(s) && Number(s.replaceAll(",", "")) > 0 ? Number(s.replaceAll(",", "")) : null);

/** Oldest first. Throws a sentence for the person that names the line. */
export function readPrices(text: string): Day[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  const head = cells(lines[0] ?? "").map((h) => h.toLowerCase());
  const titled = !isDay(cells(lines[0] ?? "")[0] ?? "");
  const dateAt = titled ? head.indexOf("date") : 0;
  const closeAt = titled ? (head.includes("close") ? head.indexOf("close") : head.indexOf("adj close")) : 1;
  if (dateAt < 0 || closeAt < 0) throw new Error("Line 1: the file needs a column called Date and one called Close (or no titles: date, then close).");
  const days = new Map<string, number | null>();
  for (let i = titled ? 1 : 0; i < lines.length; i++) {
    if (!lines[i]!.trim()) continue;
    const row = cells(lines[i]!), date = row[dateAt] ?? "", said = row[closeAt] ?? "";
    if (!isDay(date)) throw new Error(`Line ${i + 1}: “${date}” is not a date like 2026-12-24.`);
    const close = said === "" || said.toLowerCase() === "null" ? null : price(said);
    if (close === null && said !== "" && said.toLowerCase() !== "null") throw new Error(`Line ${i + 1}: “${said}” is not a price.`);
    if (days.has(date) && days.get(date) !== close) throw new Error(`Line ${i + 1}: a second, different price for ${date}.`);
    days.set(date, close);
    if (days.size > MOST_ROWS) throw new Error(`The file has more than ${MOST_ROWS} days.`);
  }
  const out = [...days].map(([date, close]) => ({ date, close })).sort((a, b) => a.date.localeCompare(b.date));
  if (!out.some((d) => d.close !== null)) throw new Error("The file has no price in it.");
  return out;
}

/** The days in unbroken runs: a missing close, or a long stretch without a day, ends a run. */
export function runs(days: Day[]): { date: string; close: number }[][] {
  const out: { date: string; close: number }[][] = [];
  let run: { date: string; close: number }[] = [], last = 0;
  for (const { date, close } of days) {
    const at = Date.parse(date);
    if (run.length && (close === null || at - last > GAP_DAYS * 86_400_000)) { out.push(run); run = []; }
    if (close !== null) { run.push({ date, close }); last = at; }
  }
  if (run.length) out.push(run);
  return out;
}

const two = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** What the line shows, in words: for whoever cannot see it, and for the AI. */
export function inWords(days: Day[]): string {
  const priced = days.filter((d): d is { date: string; close: number } => d.close !== null);
  const first = priced[0]!, last = priced[priced.length - 1]!;
  const closes = priced.map((d) => d.close), missing = days.length - priced.length;
  return `Closing prices from your file, ${first.date} to ${last.date}: ${two(first.close)} first, ${two(last.close)} last, lowest ${two(Math.min(...closes))}, highest ${two(Math.max(...closes))}.${missing ? ` ${missing} ${missing === 1 ? "day has" : "days have"} no price.` : ""}`;
}
