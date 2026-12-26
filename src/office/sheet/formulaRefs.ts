/** Formula lexer and reference rewriting, taken from the old app (client/src/lib/modelIntegrity.ts): references follow inserted and deleted rows and columns. */
import { quiet } from "../../failed";
import { columnIndex as colLettersToIndex, columnLetters as colIndexToLetters } from "./liveSheet";

// ─── Formula lexer (sheet-qualified, external and error-literal aware) ─────

interface RefPart { col: number; row: number; colAbs: boolean; rowAbs: boolean }
interface SheetPrefix { sheet: string; external: string | null }
type FToken =
  | { t: "ref"; text: string; prefix: SheetPrefix | null; a: RefPart; b: RefPart | null }
  | { t: "line"; text: string; prefix: SheetPrefix | null; axis: "col" | "row"; from: number; to: number; fromAbs: boolean; toAbs: boolean }
  | { t: "err"; text: string; code: string }
  | { t: "num"; text: string; value: number }
  | { t: "str"; text: string; value: string }
  | { t: "func"; text: string; name: string }
  | { t: "ident"; text: string }
  | { t: "punct"; text: string }
  | { t: "space"; text: string };

class FormulaLexError extends Error {}

const ERROR_LITERAL = /^#(?:REF!|DIV\/0!|N\/A|NAME\?|VALUE!|NUM!|NULL!|SPILL!|CALC!)/i;
const REF_PART = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})/;
const WHOLE_COLUMN = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_(.!])/;
const WHOLE_ROW = /^(\$?)(\d{1,7}):(\$?)(\d{1,7})(?![0-9.])/;

function readPrefix(body: string, i: number): { prefix: SheetPrefix; end: number } | null {
  if (body[i] === "'") {
    let j = i + 1;
    while (j < body.length) {
      if (body[j] === "'") { if (body[j + 1] === "'") { j += 2; continue; } break; }
      j++;
    }
    if (body[j] !== "'" || body[j + 1] !== "!") return null;
    const inner = body.slice(i + 1, j).replace(/''/g, "'");
    const external = /\[([^\]]+)\]/.exec(inner);
    return { prefix: external ? { sheet: inner.slice(inner.indexOf("]") + 1), external: external[1] } : { sheet: inner, external: null }, end: j + 2 };
  }
  if (body[i] === "[") {
    const m = /^\[([^\]]+)\]([^!'"(),+\-*/^&=<>\s]+)!/.exec(body.slice(i));
    return m ? { prefix: { sheet: m[2], external: m[1] }, end: i + m[0].length } : null;
  }
  const m = /^([A-Za-z_][A-Za-z0-9_.]*)!/.exec(body.slice(i));
  return m ? { prefix: { sheet: m[1], external: null }, end: i + m[0].length } : null;
}

function refPart(m: RegExpExecArray): RefPart {
  return { colAbs: m[1] === "$", col: colLettersToIndex(m[2]), rowAbs: m[3] === "$", row: parseInt(m[4], 10) - 1 };
}

function readReference(body: string, i: number, prefix: SheetPrefix | null): { token: FToken; end: number } | null {
  const rest = body.slice(i);
  const a = REF_PART.exec(rest);
  if (a && !/[A-Za-z0-9_(.!]/.test(rest[a[0].length] ?? "")) {
    let end = i + a[0].length;
    let b: RefPart | null = null;
    if (body[end] === ":") {
      let k = end + 1;
      const repeated = readPrefix(body, k);
      if (repeated && repeated.prefix.sheet.toLowerCase() === prefix?.sheet.toLowerCase()) k = repeated.end;
      const second = REF_PART.exec(body.slice(k));
      if (second && !/[A-Za-z0-9_(.!]/.test(body[k + second[0].length] ?? "")) { b = refPart(second); end = k + second[0].length; }
    }
    return { token: { t: "ref", text: "", prefix, a: refPart(a), b }, end };
  }
  const column = WHOLE_COLUMN.exec(rest);
  if (column) return { token: { t: "line", text: "", prefix, axis: "col", fromAbs: column[1] === "$", from: colLettersToIndex(column[2]), toAbs: column[3] === "$", to: colLettersToIndex(column[4]) }, end: i + column[0].length };
  const row = WHOLE_ROW.exec(rest);
  if (row) return { token: { t: "line", text: "", prefix, axis: "row", fromAbs: row[1] === "$", from: parseInt(row[2], 10) - 1, toAbs: row[3] === "$", to: parseInt(row[4], 10) - 1 }, end: i + row[0].length };
  return null;
}

/** Lexes a formula body (without the leading "="). Throws FormulaLexError on text the LiOS engine cannot represent. */
function lexFormula(body: string): FToken[] {
  const out: FToken[] = [];
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    const rest = body.slice(i);
    if (/\s/.test(ch)) { const m = /^\s+/.exec(rest)!; out.push({ t: "space", text: m[0] }); i += m[0].length; continue; }
    if (ch === '"') {
      let j = i + 1; let value = "";
      while (j < body.length) {
        if (body[j] === '"') { if (body[j + 1] === '"') { value += '"'; j += 2; continue; } break; }
        value += body[j]; j++;
      }
      if (j >= body.length) throw new FormulaLexError("Text in the formula is missing its closing quote.");
      out.push({ t: "str", text: body.slice(i, j + 1), value }); i = j + 1; continue;
    }
    if (ch === "#") {
      const m = ERROR_LITERAL.exec(rest);
      if (!m) throw new FormulaLexError(`Unreadable error value "${rest.slice(0, 12)}".`);
      out.push({ t: "err", text: m[0], code: m[0].toUpperCase() }); i += m[0].length; continue;
    }
    const prefix = readPrefix(body, i);
    if (prefix) {
      const reference = readReference(body, prefix.end, prefix.prefix);
      if (reference) { out.push({ ...reference.token, text: body.slice(i, reference.end) } as FToken); i = reference.end; continue; }
      const error = ERROR_LITERAL.exec(body.slice(prefix.end));
      if (error) { out.push({ t: "err", text: body.slice(i, prefix.end + error[0].length), code: error[0].toUpperCase() }); i = prefix.end + error[0].length; continue; }
      throw new FormulaLexError(`The reference after "${prefix.prefix.sheet}!" is not readable.`);
    }
    const reference = readReference(body, i, null);
    if (reference) { out.push({ ...reference.token, text: body.slice(i, reference.end) } as FToken); i = reference.end; continue; }
    if (/[0-9.]/.test(ch)) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
      if (!m) { out.push({ t: "punct", text: ch }); i++; continue; }
      out.push({ t: "num", text: m[0], value: Number(m[0]) }); i += m[0].length; continue;
    }
    if (/[A-Za-z_\\]/.test(ch)) {
      const m = /^[A-Za-z_\\][A-Za-z0-9_.\\]*/.exec(rest)!;
      const after = /^\s*\(/.test(body.slice(i + m[0].length));
      out.push(after ? { t: "func", text: m[0], name: m[0].toUpperCase() } : { t: "ident", text: m[0] });
      i += m[0].length; continue;
    }
    if (ch === "{" || ch === ";") throw new FormulaLexError("Array constants are not supported by the LiOS calculation engine.");
    out.push({ t: "punct", text: ch }); i++;
  }
  return out;
}

function partText(part: RefPart): string {
  return `${part.colAbs ? "$" : ""}${colIndexToLetters(part.col)}${part.rowAbs ? "$" : ""}${part.row + 1}`;
}
function quoteSheet(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !REF_PART.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}
function prefixText(prefix: SheetPrefix | null): string {
  if (!prefix) return "";
  return prefix.external ? `'[${prefix.external}]${prefix.sheet}'!` : `${quoteSheet(prefix.sheet)}!`;
}

/**
 * LW-O1: rewrites every cell/range/whole-line reference of a formula through `resolve` (stable row/column identities:
 * an inserted row moves the references below it, a deleted one becomes #REF!). `resolve` gets the reference's sheet
 * name (null = the formula's own sheet), the axis, the 0-based index and which end of a range it is, and returns the new
 * index or null when that row/column no longer exists. A range keeps its surviving part; a fully deleted one is #REF!.
 * Text that the LiOS lexer cannot read is returned unchanged.
 */
export function remapFormulaRefs(raw: string, resolve: (sheet: string | null, axis: "row" | "col", index: number, edge: "single" | "start" | "end") => number | null): string {
  if (!raw.trim().startsWith("=")) return raw;
  let tokens: FToken[];
  try { tokens = lexFormula(raw.trim().slice(1)); } catch (cause) { quiet("a formula this reader cannot read stays exactly as written")(cause); return raw; }
  let changed = false;
  const out = tokens.map((token) => {
    if (token.t !== "ref" && token.t !== "line") return token.text;
    if (token.prefix?.external) return token.text;
    const sheet = token.prefix?.sheet ?? null;
    if (token.t === "line") {
      const range = token.from !== token.to;
      const from = resolve(sheet, token.axis, token.from, range ? "start" : "single");
      const to = resolve(sheet, token.axis, token.to, range ? "end" : "single");
      if (from === token.from && to === token.to) return token.text;
      changed = true;
      if (from === null || to === null || from > to) return "#REF!";
      const part = (index: number, abs: boolean) => `${abs ? "$" : ""}${token.axis === "col" ? colIndexToLetters(index) : String(index + 1)}`;
      return `${prefixText(token.prefix)}${part(from, token.fromAbs)}:${part(to, token.toAbs)}`;
    }
    const map = (part: RefPart, edge: "single" | "start" | "end"): RefPart | null => {
      const col = resolve(sheet, "col", part.col, edge);
      const row = resolve(sheet, "row", part.row, edge);
      return col === null || row === null ? null : { ...part, col, row };
    };
    const a = map(token.a, token.b ? "start" : "single");
    const b = token.b ? map(token.b, "end") : null;
    if (a && a.col === token.a.col && a.row === token.a.row && (!token.b || (b && b.col === token.b.col && b.row === token.b.row))) return token.text;
    changed = true;
    if (!a || (token.b && (!b || b.col < a.col || b.row < a.row))) return "#REF!";
    return `${prefixText(token.prefix)}${partText(a)}${b ? `:${partText(b)}` : ""}`;
  });
  return changed ? `=${out.join("")}` : raw;
}

