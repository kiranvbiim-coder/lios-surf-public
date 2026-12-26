/** For the cases only: works out the formulas the DCF builder writes, so that a known answer can be checked without a spreadsheet program.
 *  Knows just the functions those formulas call. */
type Cells = Record<string, { raw: string }>;
function reader(cells: Cells, others: Record<string, Cells> = {}, known = new Map<string, number | string>(), tabName = "") {
  // Each cell once per question asked: a forecast looks back ten years on every side, and again from another tab.
  const value = (ref: string): number | string => {
    const key = `${tabName}!${ref}`, had = known.get(key);
    if (had !== undefined) return had;
    const got = worked(ref);
    known.set(key, got);
    return got;
  };
  const worked = (ref: string): number | string => {
    const [tab, own] = ref.includes("!") ? ref.split("!") as [string, string] : ["", ref];
    if (tab) return reader(others[tab]!, others, known, tab)(own);
    const raw = cells[ref]?.raw ?? "";
    if (!raw.startsWith("=")) return raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : raw;
    // Words in quotes are set aside first: "type it in D27" names no cell.
    const words: string[] = [];
    const js = raw.slice(1).replace(/"(?:[^"]|"")*"/g, (text) => `\u0002${words.push(text) - 1}\u0002`).replaceAll("$", "").replace(/\^/g, "**").replace(/<>/g, "!==").replace(/(?<![<>!=])=(?!=)/g, "===").replaceAll("&", "+")
      .replace(/(SUM|COUNT)\(([A-Z])(\d+):([A-Z])\3\)/g, (_, what: string, from: string, row: string, to: string) => {
        const refs = Array.from({ length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_x, i) => `${String.fromCharCode(from.charCodeAt(0) + i)}${row}`);
        return what === "SUM" ? `(${refs.join("+")})` : String(refs.filter((ref) => cells[ref]?.raw).length);
      })
      // A range, on this tab or another, of one row or a rectangle; then single cells.
      .replace(/(?:\b([A-Za-z]+)!)?\b([A-M])(\d+):([A-M])(\d+)\b/g, (_, tab: string | undefined, from: string, top: string, to: string, bottom: string) =>
        `[${Array.from({ length: Number(bottom) - Number(top) + 1 }, (_y, j) => Array.from({ length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_x, i) => `v(\u0001${tab ? `${tab}!` : ""}${String.fromCharCode(from.charCodeAt(0) + i)}${Number(top) + j}\u0001)`)).flat().join(",")}]`)
      .replace(/(?<![\u0001!\w])(?:([A-Za-z]+)!)?([A-M]\d+)\b/g, (_, tab: string | undefined, at: string) => `v(\u0001${tab ? `${tab}!` : ""}${at}\u0001)`)
      .replaceAll("\u0001", '"')
      .replace(/\u0002(\d+)\u0002/g, (_, at: string) => words[Number(at)]!);
    return new Function("v", "IF", "OR", "LEFT", "LEN", "AND", "NPV", "MAX", "MIN", "ABS", "REPT", "ROUND", "VALUE", "MEDIAN", "COUNT", `return (${js});`)(value, (when: boolean, then: unknown, otherwise: unknown) => (when ? then : otherwise), (...any: boolean[]) => any.includes(true), (words: string, n: number) => words.slice(0, Math.max(0, n)), (words: string) => words.length, (...all: boolean[]) => all.every(Boolean), (rate: number, flows: number[]) => flows.reduce((sum, flow, i) => sum + flow / (1 + rate) ** (i + 1), 0), (...all: unknown[]) => Math.max(...all.flat().filter((x): x is number => typeof x === "number")), (...all: unknown[]) => Math.min(...all.flat().filter((x): x is number => typeof x === "number")), Math.abs, (text: string, n: number) => text.repeat(n), (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d, Number, (...all: unknown[]) => { const n = all.flat().filter((x): x is number => typeof x === "number").sort((a, b) => a - b), half = n.length >> 1; return n.length % 2 ? n[half]! : (n[half - 1]! + n[half]!) / 2; }, (...all: unknown[]) => all.flat().filter((x) => typeof x === "number").length) as number;
  };
  return (ref: string) => value(ref);
}

/** A cell as a number; NaN where it shows words or nothing. */
export function sheet(cells: Cells, others: Record<string, Cells> = {}) {
  const value = reader(cells, others);
  return (ref: string): number => { const got = value(ref); return got === "" ? Number.NaN : Number(got); };
}
/** A cell as the words it shows. */
export const sheetText = (cells: Cells, ref: string, others: Record<string, Cells> = {}): string => String(reader(cells, others)(ref));
