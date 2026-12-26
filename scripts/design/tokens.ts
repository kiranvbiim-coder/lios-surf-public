/** Reads src/tokens.css the way a browser would, for each look the window can have. */
import { readFileSync } from "node:fs";
import { fromHex, type Rgb } from "./colour";

export interface Block { at: string[]; selectors: string[]; set: [name: string, value: string][] }
export function blocks(css: string): Block[] {
  const out: Block[] = [], text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const walk = (part: string, at: string[]) => {
    for (let i = 0; i < part.length; ) {
      const open = part.indexOf("{", i);
      if (open < 0) return;
      let depth = 1, end = open + 1;
      while (depth && end < part.length) { if (part[end] === "{") depth++; else if (part[end] === "}") depth--; end++; }
      const head = part.slice(i, open).trim(), body = part.slice(open + 1, end - 1);
      if (head.startsWith("@")) walk(body, [...at, head]);
      else out.push({ at, selectors: head.split(",").map((s) => s.trim()), set: [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]) });
      i = end;
    }
  };
  walk(text, []);
  return out;
}

export interface Look { /** What the AI does: the light. */ state?: "ask" | "fault"; /** The folder's own light. */ light?: string; /** The colours of words. */ words?: string; contrast?: "more"; transparency?: "reduced"; density?: string; /** The engine knows linear(). */ modern?: boolean }
export const CSS = readFileSync(new URL("../../src/tokens.css", import.meta.url), "utf8");

/** Every name with the value that holds in this look, `var()` followed to its end. */
export function valuesOf(look: Look, css = CSS): Map<string, string> {
  const holds = (selector: string) => selector === ":root" || [...selector.matchAll(/\[data-(\w+)="(\w+)"\]/g)].every(([, k, v]) => look[k as keyof Look] === v);
  const weight = (selector: string) => (selector.match(/\[/g) ?? [":root"]).length;
  const raw = new Map<string, [value: string, weight: number]>();
  for (const b of blocks(css)) {
    if (b.at.length && !look.modern) continue;
    const heavy = Math.max(-1, ...b.selectors.filter(holds).map(weight));
    if (heavy < 0) continue;
    for (const [name, value] of b.set) if ((raw.get(name)?.[1] ?? 0) <= heavy) raw.set(name, [value, heavy]);
  }
  const follow = (value: string, deep = 0): string => (deep > 9 ? value : value.replace(/var\((--[\w-]+)\)/g, (_, n: string) => { const to = raw.get(n); if (!to) throw new Error(`${n} is used and not set`); return follow(to[0], deep + 1); }));
  return new Map([...raw].map(([name, [value]]) => [name, follow(value)]));
}

/** A colour with how much of it is there. */
export function colour(value: string): { rgb: Rgb; alpha: number } | null {
  if (value === "transparent") return { rgb: [0, 0, 0], alpha: 0 };
  if (/^#[0-9a-f]{3,6}$/i.test(value)) return { rgb: fromHex(value), alpha: 1 };
  const parts = /^rgba?\(([^)]+)\)$/.exec(value);
  if (!parts) return null;
  const n = parts[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return { rgb: [n[0] / 255, n[1] / 255, n[2] / 255], alpha: n[3] ?? 1 };
}
