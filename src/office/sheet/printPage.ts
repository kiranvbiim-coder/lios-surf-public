/** A sheet as a page for printing: the cells as they are shown (a formula as its result), one table per sheet. Charts, pictures and colours are not drawn. */
const text = (value: string) => value.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));
export function sheetPageHtml(title: string, sheets: { name: string; rows: string[][] }[]): string {
  const tables = sheets.filter((s) => s.rows.length).map((s) => `<h2>${text(s.name)}</h2><table>${s.rows.map((row) => `<tr>${row.map((cell) => `<td>${text(cell)}</td>`).join("")}</tr>`).join("")}</table>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${text(title)}</title><style>body{margin:24px;background:white;color:black;font:10pt system-ui}h2{font-size:12pt;break-after:avoid}table{border-collapse:collapse;margin-bottom:18px}td{border:1px solid silver;padding:2px 6px;white-space:pre-wrap;vertical-align:top}tr{break-inside:avoid}</style></head><body>${tables || "<p>The sheet is empty.</p>"}</body></html>`;
}
