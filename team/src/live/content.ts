// The full visible content of a document, independent of root type names being declared, with a SHA-256 of it.
import * as Y from "yjs";
import { createHash } from "node:crypto";

type AnyType = Y.AbstractType<any>;

function sorted(m: Map<string, unknown>): Record<string, unknown> {
  return Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : 1)));
}

function node(type: AnyType): { seq: unknown[]; map: Record<string, unknown>; name: string | undefined } {
  const seq: unknown[] = [];
  const marks = new Map<string, unknown>();
  let run: { t: string; m: string } | null = null;
  for (let it = type._start; it; it = it.right) {
    if (it.deleted) continue;
    const c = it.content;
    if (c instanceof Y.ContentFormat) {
      if (c.value === null) marks.delete(c.key); else marks.set(c.key, c.value);
      continue;
    }
    if (c instanceof Y.ContentString) {
      const m = JSON.stringify(sorted(marks));
      if (run && run.m === m) run.t += c.str; else seq.push(run = { t: c.str, m });
      continue;
    }
    run = null;
    if (c instanceof Y.ContentType) seq.push({ type: node(c.type) });
    else if (c instanceof Y.ContentAny) seq.push(...c.arr.map((any) => ({ any })));
    else seq.push({ other: JSON.stringify(c.getContent()) });
  }
  const map = new Map<string, unknown>();
  type._map.forEach((it, key) => {
    if (it.deleted) return;
    const v = it.content.getContent()[it.length - 1];
    map.set(key, v instanceof Y.AbstractType ? { type: node(v) } : { any: v === undefined ? "undefined" : v });
  });
  return { seq, map: sorted(map), name: (type as Partial<Y.XmlElement>).nodeName };
}

export function contentOf(doc: Y.Doc): string {
  const roots = new Map<string, unknown>();
  doc.share.forEach((type, name) => {
    const n = node(type);
    if (n.seq.length || Object.keys(n.map).length) roots.set(name, n); // a root exists as soon as someone asks for it
  });
  return JSON.stringify(sorted(roots));
}

export function contentHash(doc: Y.Doc): string { return createHash("sha256").update(contentOf(doc)).digest("hex"); }
