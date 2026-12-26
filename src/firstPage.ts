/** The first page of a file or the cover of a thing, drawn small, as it is printed: paper, dark ink. Only what is really in it; nothing is made up. */
export type Page =
  | { kind: "text"; name: string; text: string }
  | { kind: "picture"; src: string }
  /** Neither the window nor the computer can show it: its name and its kind. */
  | { kind: "name"; name: string; says: string }
  | { kind: "cover"; name: string; says?: string; lines: string[] };

export type Line = { text: string; role: "title" | "head" | "text" | "item" | "code" } | { cells: string[]; first: boolean };
const plain = (t: string) => t.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]{1,3}([^*_`]+)[*_`]{1,3}/g, "$1");
const cellsOf = (l: string, by: string) => l.split(by).map((c) => c.trim().replace(/^"|"$/g, ""));

/** The beginning of a text as the lines of a page: headings, points and tables of Markdown, the columns of a table file; anything else as it stands. */
export function linesOf(name: string, text: string): Line[] {
  const kind = name.slice(name.lastIndexOf(".") + 1).toLowerCase(), raw = text.slice(0, 6000).split(/\r?\n/).slice(0, 70), out: Line[] = [];
  if (kind === "csv" || kind === "tsv") return raw.filter((l) => l.trim()).map((l, i) => ({ cells: cellsOf(l, kind === "tsv" ? "\t" : l.includes(";") && !l.includes(",") ? ";" : ","), first: i === 0 }));
  if (!["md", "markdown", "txt", "text", ""].includes(kind) && name.includes(".")) return raw.map((l) => ({ text: l.replace(/\t/g, "  "), role: "code" }));
  let table = false;
  for (const l of raw) {
    const t = l.trim();
    if (/^\|?[\s:|-]+\|[\s:|-]*$/.test(t) && t.includes("-")) continue;
    if (t.startsWith("|")) { out.push({ cells: cellsOf(plain(t.replace(/^\||\|$/g, "")), "|"), first: !table }); table = true; continue; }
    table = false;
    if (!t) continue;
    const head = /^(#{1,6})\s+(.*)$/.exec(t), point = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(t);
    out.push(head ? { text: plain(head[2]), role: head[1].length === 1 ? "title" : "head" } : point ? { text: plain(point[1]), role: "item" } : { text: plain(t), role: "text" });
  }
  return out;
}

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const loaded = (src: string) => new Promise<HTMLImageElement | null>((done) => { const i = new Image(); i.onload = () => done(i); i.onerror = () => done(null); i.src = src; });

/** The page as a picture `width` points wide, in the shape of a sheet of paper. */
export async function firstPage(page: Page, width: number): Promise<HTMLCanvasElement | null> {
  const c = document.createElement("canvas"), g = c.getContext("2d"), w = c.width = width, h = c.height = Math.round(width * Math.SQRT2);
  if (!g) return null;
  g.fillStyle = token("--paper"); g.fillRect(0, 0, w, h);
  if (page.kind === "picture") {
    const i = await loaded(page.src); if (!i) return null;
    const s = Math.min(w * .86 / i.width, h * .86 / i.height, 8); g.drawImage(i, (w - i.width * s) / 2, (h - i.height * s) / 2, i.width * s, i.height * s); return c;
  }
  const ink = token("--on-paper"), soft = token("--on-paper-2"), ui = token("--font-ui"), mono = token("--font-mono"), u = w / 100, left = 9 * u, right = w - 9 * u, end = h - 8 * u; let y = 9 * u;
  const font = (size: number, weight: number, family = ui) => { g.font = `${weight} ${(size * u).toFixed(1)}px ${family}`; };
  const wrap = (text: string, room: number): string[] => { const out: string[] = []; let line = ""; for (const word of text.split(/\s+/)) { const next = line ? `${line} ${word}` : word; if (line && g.measureText(next).width > room) { out.push(line); line = word; } else line = next; } return line ? [...out, line] : out; };
  const cut = (text: string, room: number) => { if (g.measureText(text).width <= room) return text; let t = text; while (t.length > 1 && g.measureText(`${t}…`).width > room) t = t.slice(0, -1); return `${t.trimEnd()}…`; };
  const put = (text: string, high: number, x = left, most = 99) => { g.textBaseline = "top"; for (const l of wrap(text, right - x).slice(0, most)) { if (y + high * u > end) return; g.fillText(cut(l, right - x), x, y); y += high * u; } };
  await document.fonts.ready;
  if (page.kind === "name" || page.kind === "cover") {
    font(12.5, 500); g.fillStyle = ink; put(page.name, 13.4, left, 5); y += 3 * u;
    if (page.says) { font(6.4, 450); g.fillStyle = soft; put(page.says, 8.6, left, 4); }
    if (page.kind === "name") return c;
    const rows = Math.min(page.lines.length, Math.max(0, Math.floor((end - y - 6 * u) / (10.4 * u)))); y = end - rows * 10.4 * u;
    font(6.4, 500); for (const l of page.lines.slice(0, rows)) { g.fillStyle = soft; g.globalAlpha = .28; g.fillRect(left, y - 2 * u, right - left, Math.max(1, .3 * u)); g.globalAlpha = 1; g.fillStyle = ink; g.textBaseline = "top"; g.fillText(cut(l, right - left), left, y); y += 10.4 * u; }
    return c;
  }
  for (const l of linesOf(page.name, page.text)) {
    if (y > end) break;
    if ("cells" in l) {
      const n = Math.min(l.cells.length, 6), room = (right - left) / n; font(3.7, l.first ? 600 : 400); g.fillStyle = ink; g.textBaseline = "top";
      l.cells.slice(0, n).forEach((t, i) => g.fillText(cut(t, room - 2 * u), left + i * room, y)); y += 5.4 * u;
      g.fillStyle = soft; g.globalAlpha = .35; g.fillRect(left, y, right - left, Math.max(1, .25 * u)); g.globalAlpha = 1; y += 2 * u; continue;
    }
    if (l.role === "title") { font(9, 550); g.fillStyle = ink; put(l.text, 10, left, 4); y += 3 * u; }
    else if (l.role === "head") { y += 2 * u; font(5, 600); g.fillStyle = ink; put(l.text, 6.6); y += u; }
    else if (l.role === "item") { font(3.8, 400); g.fillStyle = soft; g.textBaseline = "top"; g.fillText("•", left, y); put(l.text, 5.6, left + 4 * u); y += .8 * u; }
    else if (l.role === "code") { font(3, 400, mono); g.fillStyle = soft; g.textBaseline = "top"; g.fillText(cut(l.text, right - left), left, y); y += 4.6 * u; }
    else { font(3.8, 400); g.fillStyle = soft; put(l.text, 5.6); y += 2.4 * u; }
  }
  return c;
}
