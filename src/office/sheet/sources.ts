// Where a number in a valuation sheet comes from (docs/E1-ENGINE-FILLS-DCF.md, "The sheet side"). A sheet that has a tab called "Sources" takes no
// number from the AI without it: it is written there as ordinary cells, so it is seen, saved as .xlsx, shared and read again like anything else.

export const SOURCES = "Sources";
export const COLUMNS = ["Cell", "Kind", "Name", "Address", "As of", "Unit", "Quote", "Reason", "Other source", "Value written", "Proposed instead", "In the sheet now"] as const;
const KINDS = ["filed", "official", "provider", "web", "worked_out", "assumed", "taken_as_zero"] as const;
export type Kind = (typeof KINDS)[number];
export interface From { kind: Kind; name: string; address: string; as_of: string; unit: string; quote: string; reason: string; other: string }

const MOST_QUOTE = 300, MOST_WORDS = 500;
const NUMBER = /^\s*[-+(]?\s*(?:[A-Z]{3}|[$€£¥₹])?\s*[\d.,]+\s*(?:e[-+]?\d+)?\s*%?\s*\)?\s*$/i;
/** Factors that change a unit or nothing at all: beside cell references they make no number of their own. */
const PLAIN = new Set([0, 1, 100, 1_000, 1_000_000, 10_000_000, 1_000_000_000]);

/** "=0.085" and "=1200*1" are numbers, however they are written; so is a formula that mixes cells with a figure of its own. */
export function isNumber(raw: string): boolean {
  if (!raw.startsWith("=")) return NUMBER.test(raw);
  let body = raw.slice(1).replace(/"(?:[^"]|"")*"/g, '""').replace(/'[^']*'!/g, "").replace(/\b[A-Za-z_]\w*!/g, "");
  let refs = 0;
  body = body.replace(/\$?\b[A-Z]{1,3}\$?\d+\b/g, () => { refs++; return "#"; });
  body = body.replace(/[A-Za-z_][\w.]*\s*\(/g, "(");
  const constants = [...body.matchAll(/\d+(?:\.\d+)?(?:e[-+]?\d+)?%?/gi)].map((m) => m[0]);
  if (!refs) return constants.length > 0;
  return constants.some((c) => c.endsWith("%") || !PLAIN.has(Number(c)));
}

/** A stranger's words as one plain line that no spreadsheet takes for a formula. */
export function plainWords(text: string): string {
  const line = text.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MOST_WORDS);
  return /^[=+\-@]/.test(line) ? ` ${line}` : line;
}

const SCALES: [RegExp, number][] = [[/^\s*(?:trillion|tn)\b/i, 1e12], [/^\s*(?:billion|bn|b)\b/i, 1e9], [/^\s*(?:million|mn|m)\b/i, 1e6], [/^\s*crores?\b/i, 1e7], [/^\s*(?:lakhs?|lacs?)\b/i, 1e5], [/^\s*(?:thousand|k)\b/i, 1e3]];
/** The scale a table's heading names ("in millions"), which `reason` has to give where none stands by the number. */
const HEADING: [RegExp, number][] = [[/\bin (?:[A-Z]{3} )?billions?\b/i, 1e9], [/\bin (?:[A-Z]{3} |[$₹€£] ?)?millions?\b/i, 1e6], [/\bin (?:[A-Z]{3} |[$₹€£] ?)?crores?\b/i, 1e7], [/\bin (?:[A-Z]{3} |[$₹€£] ?)?lakhs?\b/i, 1e5], [/\bin (?:[A-Z]{3} |[$₹€£] ?)?thousands?\b/i, 1e3], [/\bin (?:units|full|[A-Z]{3} units)\b/i, 1]];

/**
 * Does the number the cell gets stand in the quote, with its sign, at the scale its unit names? A percentage needs its sign (or "per cent", "bps", or a
 * heading in percent) beside it; a bare year is no amount; an amount with no scale word beside it takes the scale of the heading `reason` names.
 */
export function quoteHolds(quote: string, value: number, unit: string, percent = unit === "ratio", reason = ""): boolean {
  const inMillions = unit.startsWith("million ");
  const close = (x: number) => Math.abs(x - value) <= Math.max(Math.abs(value) * 0.0005, 1e-9);
  // A figure of 0 can be said by denying the thing; which words may stand around the denial is the gate's to check.
  if (value === 0 && !/(?<![\d.,])0(?![\d.,])/.test(quote)) return /\b(?:no|not|nil|none|without)\b/i.test(quote);
  return [...quote.matchAll(/\d+(?:,\d+)*(?:\.\d+)?/g)].some((found) => {
    const plain = Number(found[0].replaceAll(",", "")), after = quote.slice(found.index + found[0].length), before = quote.slice(0, found.index);
    const money = /(?:[$₹€£¥]|\b(?:USD|INR|EUR|GBP|Rs\.?))\s*$/.test(before);
    const minus = /(?:[-−–]|\((?=\s*(?:[$₹€£¥]\s*)?$))\s*(?:[$₹€£¥]\s*)?$/.test(before.replace(/(\d)\s*[-–]\s*$/, "$1 to "));
    const said = minus ? -plain : plain;
    const scale = SCALES.find(([word]) => word.test(after))?.[1];
    if (percent) {
      if (/^\s*\)?\s*(?:%|per ?cent)/i.test(after)) return close(said / 100);
      if (/^\s*(?:bps|basis points)\b/i.test(after)) return close(said / 10_000);
      return /\(%\)|\bin (?:%|per ?cent)/i.test(quote) && close(said / 100);
    }
    if (Number.isInteger(plain) && plain >= 1900 && plain <= 2100 && !scale && !money) return false;
    if (!inMillions) return close(said);
    const by = scale ?? HEADING.find(([word]) => word.test(reason))?.[1];
    return by !== undefined && close(said * by / 1e6);
  });
}

/** Cells of the DCF tab that hold a percentage (written as a fraction). */
export const isPercent = (address: string): boolean => /^(B1[12]|B6(6|8|9)|B70|B74|D2[3-9])$/.test(address);

/** What a formula of the AI's may call in a valuation sheet: sums over the sheet's own cells, nothing that fetches, turns words into numbers or makes one up. */
const ALLOWED = new Set(["SUM", "IF", "AND", "OR", "MIN", "MAX", "AVERAGE", "MEDIAN", "ROUND", "ABS", "NPV", "COUNT", "POWER"]);
const STRICT = /^-?\d+(\.\d+)?([eE]-?\d+)?$/;

/** Why this may not stand in a valuation sheet, or null. `figure`: the cell takes a number. */
export function mayStand(raw: string, figure: boolean): string | null {
  if (raw === "") return null;
  if (!raw.startsWith("=")) {
    if (STRICT.test(raw)) return null;
    if (figure) return "this cell takes a plain number (1234.5, a percentage as 0.213), a formula or nothing";
    return /\d|[−–]/.test(raw) && !/[A-Za-z]{2}/.test(raw) ? "a number is written plain (1234.5, a percentage as 0.213)" : null;
  }
  if ([...raw.matchAll(/"(?:[^"]|"")*"/g)].some((m) => /\d/.test(m[0]))) return "text inside a formula holds no figures";
  let body = raw.slice(1).replace(/"(?:[^"]|"")*"/g, " ").replace(/\b(?:DCF|Sources)!/g, "").replace(/\$?\b[A-Z]{1,3}\$?\d+\b/g, " ");
  for (const [, name] of body.matchAll(/([A-Za-z_][\w.]*)\s*\(/g)) if (!ALLOWED.has(name!.toUpperCase())) return `${name} is not one of the functions allowed here: ${[...ALLOWED].join(", ")}`;
  body = body.replace(/[A-Za-z_][\w.]*\s*\(/g, "(").replace(/\d+(?:\.\d+)?(?:[eE][-+]?\d+)?%?/g, " ").replace(/\b(?:TRUE|FALSE)\b/gi, " ");
  return /^[\s+\-*\/^&=<>(),:%]*$/.test(body) ? null : "a formula here uses only cells, numbers, the allowed functions and + - * / ^ & = < >";
}

/** The source as it will be written, or a sentence that says why the number is refused. */
export function readFrom(given: unknown, raw: string, expected: string | null, percent = expected === "ratio"): From | string {
  if (!given || typeof given !== "object") return "a number needs `from`: its kind, name and where it stands";
  const g = given as Record<string, unknown>;
  const word = (key: string) => plainWords(typeof g[key] === "string" ? (g[key] as string) : "");
  const from: From = { kind: word("kind") as Kind, name: word("name"), address: word("address"), as_of: word("as_of"), unit: word("unit"), quote: word("quote"), reason: word("reason"), other: word("other") };
  if (!KINDS.includes(from.kind)) return `\`kind\` is one of ${KINDS.join(", ")}`;
  if (from.kind === "taken_as_zero" && Number(raw) !== 0) return "taken_as_zero is for 0 only";
  if (from.kind === "assumed" || from.kind === "worked_out" || from.kind === "taken_as_zero") {
    if (!from.reason) return from.kind === "worked_out" ? "a worked out number needs in `reason` the calculator and the cells it came from" : `${from.kind} needs its \`reason\``;
  } else {
    if (!from.name || !from.address || !from.as_of) return `${from.kind} needs \`name\`, \`address\` and \`as_of\``;
    if (from.kind === "web" && !from.quote) return "a number from the web needs the `quote` it was read from";
    // A figure and a word or two match anything (R2).
    if (from.quote && (from.quote.length < 20 || (from.quote.match(/\p{L}{2,}/gu) ?? []).length < 2)) return "a quote is at least 20 characters with two words: the sentence or row the number was read from";
  }
  if (expected && from.unit !== expected) return `\`unit\` here is "${expected}"${expected === "ratio" ? " (21.3 percent is written 0.213)" : ""}`;
  if (typeof g.quote === "string" && (g.quote as string).length > MOST_QUOTE) return `a quote is at most ${MOST_QUOTE} characters`;
  if (from.quote && !raw.startsWith("=") && !quoteHolds(from.quote, Number(raw), from.unit, percent, from.reason)) return "the number does not stand in the quote with that sign and scale (a percentage needs its %; with no million or billion beside the number, `reason` gives the table's heading, such as \"in millions\")";
  // Read from a denial, not from a figure: counted as assumed until the reviewer has confirmed it.
  if (from.quote && !raw.startsWith("=") && Number(raw) === 0 && !/(?<![\d.,])0(?![\d.,])/.test(from.quote)) return { ...from, kind: "assumed", reason: plainWords(`the report denies it, not yet confirmed. ${from.reason}`) };
  // A calculator nobody has proved against an outside answer: its number is one of the choices the value rests on (J6).
  if (from.kind === "worked_out" && g.checked === false) return { ...from, kind: "assumed", reason: plainWords(`calculation not checked: ${from.reason}`) };
  return from;
}

/** The unit of a cell of the DCF tab, as `buildDcfSheet` lays it out, in the words of the add-on's `valuation_inputs`; a percentage is written as a
 *  fraction and called "ratio". null: the sheet does not fix one. */
export function unitOf(address: string, currency: string): string | null {
  if (address === "B4") return `${currency} per share`;
  if (address === "B5") return "million shares";
  if (/^B(6|7|8|9|10)$/.test(address)) return `million ${currency}`;
  if (isPercent(address) || address === "B67") return "ratio";
  if (/^B(60|61|62|63|71)$/.test(address)) return `million ${currency}`;
  return null;
}

/** Only a tab LiOS made locks a sheet: its whole heading row is this one. A person's own tab of that name is theirs and is never written into. */
export const isSourcesHead = (heads: string[]): boolean => COLUMNS.every((label, i) => heads[i] === label);

/** What the "Sources" tab's Kind says. Until code has compared a claim with the add-on's or a calculator's answer, it says it has not. */
export const writtenKind = (kind: Kind): string => (kind === "filed" || kind === "official" || kind === "provider" || kind === "worked_out" ? `${kind}, not verified` : kind);

/** The formula that says whether what the run wrote still stands in its cell. */
export function standing(tab: string, cell: string, written: string): string {
  if (written === "") return "proposal, not taken";
  const at = `${tab}!${cell}`;
  const value = written.startsWith("=") ? `(${written.slice(1).replace(/(?<![\w!])\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?/g, `${tab}!$&`)})` : written;
  return `=IF(${at}&""=${value}&"","in the sheet","no longer in the sheet")`;
}

/** Which rows of the add-on's `valuation_inputs` may stand in a cell of the DCF tab, so that revenue cannot go into the debt cell as "filed" (R1). */
export const KEYS: Record<string, string[]> = {
  B4: ["price"], B5: ["shares"], B6: ["revenue"], B7: ["net_debt"], B8: ["preferred"], B9: ["minority_interest"], B10: ["non_operating"], B11: ["wacc"], B12: ["terminal_growth"],
  // B60 is a sum: no single line of the tool stands for it, so it is written worked_out or with the sentence that says the total.
  B60: [], B61: ["finance_leases"], B62: ["cash"], B63: ["short_term_investments"],
  B66: ["riskless_rate"], B67: ["beta"], B68: ["market_premium"], B69: ["country_premium"], B70: ["cost_of_debt"],
  D23: ["revenue_growth"], D24: ["ebitda_margin"], D25: ["depreciation_share"], D26: ["tax_rate"], D27: ["capital_expenditure_share"], D28: ["working_capital_share"], D29: ["lease_payments_share"],
};
