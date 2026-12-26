/** A small Vim editing mode for the message box: pure functions, so every key can be tested. */
export interface Vim { text: string; pos: number; mode: "normal" | "insert"; pending: string; register: string; undo: { text: string; pos: number }[] }
export const vimStart = (text = "", pos = 0): Vim => ({ text, pos, mode: "insert", pending: "", register: "", undo: [] });

const lineStart = (t: string, p: number) => t.lastIndexOf("\n", p - 1) + 1;
const lineEnd = (t: string, p: number) => { const i = t.indexOf("\n", p); return i < 0 ? t.length : i; };
const isW = (c: string) => /\w/.test(c);
function wordForward(t: string, p: number) { let i = p; if (i < t.length && isW(t[i])) while (i < t.length && isW(t[i])) i++; else while (i < t.length && !isW(t[i]) && !/\s/.test(t[i])) i++; while (i < t.length && /\s/.test(t[i])) i++; return i; }
function wordBack(t: string, p: number) { let i = p; while (i > 0 && /\s/.test(t[i - 1])) i--; if (i > 0 && isW(t[i - 1])) while (i > 0 && isW(t[i - 1])) i--; else while (i > 0 && !isW(t[i - 1]) && !/\s/.test(t[i - 1])) i--; return i; }
const clampNormal = (t: string, p: number) => { const e = lineEnd(t, Math.min(p, t.length)); const s = lineStart(t, Math.min(p, t.length)); return Math.max(s, Math.min(p, e > s ? e - 1 : s)); };

/** Applies one key. `key` uses KeyboardEvent.key names. Returns the new state; `handled` false means let the browser type it. */
export function vimKey(v: Vim, key: string): { v: Vim; handled: boolean } {
  if (v.mode === "insert") {
    if (key === "Escape") return { v: { ...v, mode: "normal", pos: clampNormal(v.text, Math.max(0, v.pos - 1)) }, handled: true };
    return { v, handled: false };
  }
  const keep = (n: Partial<Vim>, mutates = false): { v: Vim; handled: boolean } => {
    const next = { ...v, pending: "", ...n };
    if (mutates) next.undo = [...v.undo.slice(-49), { text: v.text, pos: v.pos }];
    return { v: next, handled: true };
  };
  const { text: t, pos: p } = v;
  const s = lineStart(t, p), e = lineEnd(t, p);
  if (v.pending) {
    const two = v.pending + key;
    if (two === "dd") return keep({ register: t.slice(s, e) + "\n", text: t.slice(0, s) + t.slice(e < t.length ? e + 1 : e), pos: Math.max(0, s - (e >= t.length && s > 0 ? 1 : 0)) }, true);
    if (two === "yy") return keep({ register: t.slice(s, e) + "\n" });
    if (two === "dw") { const w = wordForward(t, p); return keep({ register: t.slice(p, w), text: t.slice(0, p) + t.slice(w) }, true); }
    if (two === "cw") { const w = wordForward(t, p); return keep({ register: t.slice(p, w), text: t.slice(0, p) + t.slice(w), mode: "insert" }, true); }
    if (two === "gg") return keep({ pos: 0 });
    return keep({});
  }
  switch (key) {
    case "h": return keep({ pos: Math.max(s, p - 1) });
    case "l": return keep({ pos: Math.min(e > s ? e - 1 : s, p + 1) });
    case "j": { const n = lineEnd(t, p); if (n >= t.length) return keep({}); const col = p - s; const ns = n + 1, ne = lineEnd(t, ns); return keep({ pos: Math.min(ns + col, ne > ns ? ne - 1 : ns) }); }
    case "k": { if (s === 0) return keep({}); const col = p - s; const ps = lineStart(t, s - 1), pe = s - 1; return keep({ pos: Math.min(ps + col, pe > ps ? pe - 1 : ps) }); }
    case "w": return keep({ pos: clampNormal(t, wordForward(t, p)) });
    case "b": return keep({ pos: wordBack(t, p) });
    case "0": return keep({ pos: s });
    case "^": return keep({ pos: s + (/^\s*/.exec(t.slice(s, e))?.[0].length ?? 0) });
    case "$": return keep({ pos: e > s ? e - 1 : s });
    case "G": return keep({ pos: lineStart(t, t.length) });
    case "i": return keep({ mode: "insert" });
    case "a": return keep({ mode: "insert", pos: Math.min(e, p + 1) });
    case "I": return keep({ mode: "insert", pos: s });
    case "A": return keep({ mode: "insert", pos: e });
    case "o": return keep({ text: t.slice(0, e) + "\n" + t.slice(e), pos: e + 1, mode: "insert" }, true);
    case "O": return keep({ text: t.slice(0, s) + "\n" + t.slice(s), pos: s, mode: "insert" }, true);
    case "x": return p < e ? keep({ register: t[p], text: t.slice(0, p) + t.slice(p + 1), pos: clampNormal(t.slice(0, p) + t.slice(p + 1), p) }, true) : keep({});
    case "D": return keep({ register: t.slice(p, e), text: t.slice(0, p) + t.slice(e), pos: clampNormal(t.slice(0, p) + t.slice(e), Math.max(s, p - 1)) }, true);
    case "p": { const r = v.register; if (!r) return keep({}); if (r.endsWith("\n")) return keep({ text: t.slice(0, e) + "\n" + r.slice(0, -1) + t.slice(e), pos: e + 1 }, true); return keep({ text: t.slice(0, p + 1) + r + t.slice(p + 1), pos: p + r.length }, true); }
    case "P": { const r = v.register; if (!r) return keep({}); if (r.endsWith("\n")) return keep({ text: t.slice(0, s) + r + t.slice(s), pos: s }, true); return keep({ text: t.slice(0, p) + r + t.slice(p), pos: p + r.length - 1 }, true); }
    case "u": { const last = v.undo[v.undo.length - 1]; return last ? { v: { ...v, text: last.text, pos: last.pos, undo: v.undo.slice(0, -1), pending: "" }, handled: true } : keep({}); }
    case "d": case "y": case "c": case "g": return { v: { ...v, pending: key }, handled: true };
    case "Escape": return keep({});
    default: return { v, handled: key.length === 1 || ["Backspace", "Delete"].includes(key) }; // swallow stray typing in normal mode; arrows and Enter pass through
  }
}
