import type { TreeEntry, TreeKey, TreeNode, TreeRow } from "./vendor/omp-session-tree/pickers";

/** The chat's entries as a tree, as the engine builds its own (pin `session/session-manager.ts` 1007-1037): made here from the flat list, because a chat of
 *  a hundred messages is a tree a hundred levels deep, which the engine's nested answer cannot carry. A `label` entry names the entry it points at. */
export function treeRoots(entries: readonly TreeEntry[]): TreeNode[] {
  const labels = new Map<string, string | undefined>();
  for (const e of entries) if (e.type === "label" && typeof e.targetId === "string") labels.set(e.targetId, typeof e.label === "string" && e.label ? e.label : undefined);
  const nodes = new Map<string, TreeNode>(entries.map((entry) => [entry.id, { entry, children: [], label: labels.get(entry.id) }]));
  const roots: TreeNode[] = [];
  for (const node of nodes.values()) {
    const { id, parentId } = node.entry;
    const parent = parentId === null || parentId === id ? undefined : nodes.get(parentId);
    (parent?.children ?? roots).push(node);
  }
  const at = (n: TreeNode) => Date.parse(String(n.entry.timestamp)) || 0;
  for (const node of nodes.values()) node.children.sort((a, b) => at(a) - at(b));
  return roots;
}

/** The entries from the first one to `leafId`: the path the chat stands on. */
export function pathTo(entries: readonly TreeEntry[], leafId: string | null): TreeEntry[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const path: TreeEntry[] = [];
  for (let e = leafId === null ? undefined : byId.get(leafId); e && path.length <= entries.length; e = e.parentId === null ? undefined : byId.get(e.parentId)) path.push(e);
  return path.reverse();
}

const NAMED: Record<string, string> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", PageUp: "pageUp", PageDown: "pageDown", Home: "home", End: "end", Enter: "enter", Escape: "escape", Backspace: "backspace", Delete: "delete", Tab: "tab", " ": "space" };
/** A key press as the engine names it (`alt+b`, `shift+enter`). Alt on a Mac types another letter, so a letter is read from the key itself. */
export function engineKey(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">): TreeKey | null {
  const letter = /^Key([A-Z])$/.exec(e.code)?.[1].toLowerCase();
  const base = NAMED[e.key] ?? ((e.altKey || e.ctrlKey) && letter ? letter : e.key.length === 1 ? e.key.toLowerCase() : null);
  if (base === null || base === "tab") return null;
  const id = `${e.metaKey ? "super+" : ""}${e.ctrlKey ? "ctrl+" : ""}${e.altKey ? "alt+" : ""}${e.shiftKey && (NAMED[e.key] !== undefined || /^[a-z]$/.test(base) || e.ctrlKey || e.altKey) ? "shift+" : ""}${base}`;
  const types = e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey;
  return { id, kind: "press", ...(types ? { text: e.key } : {}) };
}

/** What stands before a row, level by level: a line of a fork above it that still goes on, the row's own turn-off, or room. Levels past `most` are left
 *  off at the front, as in the terminal (pin `ui/styles/pickers/tree.ts` 84-93, 154-160). */
export type Guide = "line" | "branch" | "last" | "room" | "more";
export function guides(row: Pick<TreeRow, "depth" | "guides" | "branch" | "last">, hidden: number): Guide[] {
  const all = Array.from({ length: row.depth }, (_, level): Guide => (row.guides[level] ? "line" : row.branch && level === row.depth - 1 ? (row.last ? "last" : "branch") : "room"));
  if (hidden === 0 || row.depth === 0) return all;
  const kept = all.slice(Math.min(hidden, row.depth));
  return kept.length > 0 ? ["more", ...kept.slice(1)] : kept;
}
