// A board taken out of the app: a web page, a sheet, a picture, or paper. Everything that came from a file is written as words only, never as a part of the page.
import * as XLSX from "xlsx";
import { printPage, placeFile, writeFile } from "../office/host";
import { written, type Shown } from "./compute";
import type { Board } from "./spec";

export const escaped = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const unitOf = (board: Board, at: number) => { const p = board.parts[at]!; return p.type === "number" || p.type === "chart" ? p.unit : undefined; };
const numberText = (board: Board, at: number, shown: Shown, hide: boolean): string =>
  shown.type !== "number" ? "" : hide ? "•••" : written(shown.value, unitOf(board, at), board.currency);
const cellText = (cell: string | number | null): string => (cell === null ? "" : typeof cell === "number" ? written(cell, "plain") : cell);

const seriesNames = (board: Board, at: number): string[] => { const p = board.parts[at]!; return (p.type === "chart" && p.names) || ["First", "Second"]; };
const namesOf = (board: Board, at: number, s: Extract<Shown, { type: "chart" }>): string => (s.points.some((p) => p.also !== undefined) ? `<tr><th></th>${seriesNames(board, at).map((n) => `<th>${escaped(n)}</th>`).join("")}</tr>` : "");

/** One file, no script, nothing fetched. */
export function page(board: Board, shown: Shown[], readAt: string, hide: boolean): string {
  const parts = board.parts.map((part, i) => {
    const s = shown[i]!;
    let body = "";
    if (s.type === "number") body = `<p class="big">${escaped(numberText(board, i, s, hide))}</p>`;
    else if (s.type === "chart") body = `<table>${namesOf(board, i, s)}${s.points.map((p) => `<tr><td>${escaped(p.label)}</td>${[p.value, ...(p.also === undefined ? [] : [p.also])].map((v) => `<td class="n">${escaped(hide ? "•••" : written(v, unitOf(board, i), board.currency))}</td>`).join("")}</tr>`).join("")}</table>`;
    else if (s.type === "table") body = `<table><tr>${s.columns.map((c) => `<th>${escaped(c)}</th>`).join("")}</tr>${s.rows.map((r) => `<tr>${r.map((c) => `<td>${escaped(cellText(c))}</td>`).join("")}</tr>`).join("")}</table>`;
    else if (s.type === "note") body = `<p>${escaped(s.text)}</p>`;
    else body = `<p>${escaped(s.type === "broken" ? s.why : `The column ${s.column} can be read two ways.`)}</p>`;
    const from = "from" in s ? `<p class="from">${escaped([s.from.sheet, s.from.rule, ...(s.from.warn ?? []), ...s.from.notes].join(" · "))}</p>` : "";
    return `<section><h2>${escaped(part.title)}</h2>${body}${from}</section>`;
  }).join("");
  return `<!doctype html><meta charset="utf-8"><title>${escaped(board.title)}</title><style>body{font:14px system-ui,sans-serif;margin:24px;color:#111}section{break-inside:avoid;border:1px solid #ddd;border-radius:12px;padding:12px 16px;margin:0 0 12px}h2{font-size:13px;margin:0 0 8px}.big{font-size:28px;font-weight:700;margin:0}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #eee;padding:4px 8px;text-align:left}.n{text-align:right}.from{color:#666;font-size:11px}</style><h1>${escaped(board.title)}</h1><p class="from">${escaped(readAt)}</p>${parts}`;
}

/** A picture of the board, drawn line by line: the same words, nothing of the window around them. */
export function picture(board: Board, shown: Shown[], readAt: string, hide: boolean): { svg: string; width: number; height: number } {
  const width = 900, lines: string[] = [];
  let y = 40;
  const text = (x: number, words: string, size = 14, weight = 400, anchor = "start") => lines.push(`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${escaped(words.slice(0, 80))}</text>`);
  text(32, board.title, 26, 800); y += 20; text(32, readAt, 12); y += 20;
  board.parts.forEach((part, i) => {
    const s = shown[i]!;
    y += 22; text(32, part.title, 14, 700); y += 8;
    if (s.type === "number") { y += 28; text(32, numberText(board, i, s, hide), 30, 800); }
    else if (s.type === "chart") {
      const most = Math.max(1, ...s.points.map((p) => Math.abs(p.value)));
      const second = s.points.some((p) => p.also !== undefined);
      if (second) { y += 20; text(200, seriesNames(board, i).join(" / "), 12, 700); }
      for (const p of s.points) {
        y += 20; text(32, p.label, 12);
        lines.push(`<rect x="200" y="${y - 11}" width="${Math.max(1, (Math.abs(p.value) / most) * 500)}" height="12" rx="4" fill="#1a2ffb"/>`);
        text(868, [p.value, ...(p.also === undefined ? [] : [p.also])].map((v) => (hide ? "•••" : written(v, unitOf(board, i), board.currency))).join(" / "), 12, 400, "end");
      }
    } else if (s.type === "table") {
      const step = 836 / Math.max(1, s.columns.length);
      y += 20; s.columns.forEach((c, at) => text(32 + at * step, c, 12, 700));
      for (const row of s.rows) { y += 18; row.forEach((c, at) => text(32 + at * step, cellText(c).slice(0, Math.floor(step / 7)), 12)); }
    } else { y += 20; text(32, s.type === "note" ? s.text : s.type === "broken" ? s.why : `The column ${s.column} can be read two ways.`, 13); }
    y += 10;
  });
  const height = y + 24;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="system-ui, sans-serif" fill="#0a0c1c"><rect width="100%" height="100%" fill="#ffffff"/>${lines.join("")}</svg>`, width, height };
}

async function png(svg: string, width: number, height: number): Promise<Uint8Array> {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width: width * 2, height: height * 2 }), draw = canvas.getContext("2d")!;
  draw.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("The picture could not be made.");
  return new Uint8Array(await blob.arrayBuffer());
}

export function sheetBytes(board: Board, shown: Shown[], hide: boolean): Uint8Array {
  const book = XLSX.utils.book_new(), names = new Set<string>();
  const add = (title: string, rows: (string | number | null)[][]) => {
    let name = title.replace(/[\\/?*[\]:]/g, " ").slice(0, 28).trim() || "Part";
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `${name.slice(0, 26)} ${n}`;
    names.add(name.toLowerCase());
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  };
  const numbers: (string | number | null)[][] = [["Number", "Value", "From"]];
  board.parts.forEach((part, i) => {
    const s = shown[i]!;
    if (s.type === "number") numbers.push([part.title, hide ? "•••" : s.value, `${s.from.sheet}: ${s.from.rule}`]);
  });
  if (numbers.length > 1) add("Numbers", numbers);
  board.parts.forEach((part, i) => {
    const s = shown[i]!;
    if (s.type === "chart") add(part.title, [["", ...(s.points.some((p) => p.also !== undefined) ? seriesNames(board, i) : [part.title])], ...s.points.map((p) => [p.label, ...[p.value, ...(p.also === undefined ? [] : [p.also])].map((v) => (hide ? "•••" : v))])]);
    if (s.type === "table") add(part.title, [s.columns, ...s.rows]);
  });
  if (!book.SheetNames.length) add("Board", [[board.title]]);
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

export type Way = "picture" | "pdf" | "sheet" | "web";
/** Null: the person left the dialog. Else what happened, in words. */
export async function saveOut(way: Way, board: Board, shown: Shown[], readAt: string, hide: boolean): Promise<string | null> {
  if (way === "pdf") { await printPage(board.title, page(board, shown, readAt, hide)); return "Choose \"Save as PDF\" in the print window."; }
  const [ending, bytes] = way === "web" ? ["html", async () => new TextEncoder().encode(page(board, shown, readAt, hide))] as const
    : way === "sheet" ? ["xlsx", async () => sheetBytes(board, shown, hide)] as const
    : ["png", async () => { const p = picture(board, shown, readAt, hide); return png(p.svg, p.width, p.height); }] as const;
  const made = await bytes(), file = await placeFile(`${board.title}.${ending}`, [ending]);
  if (!file) return null;
  await writeFile(file.id, made);
  return `Saved as ${file.name}.`;
}
