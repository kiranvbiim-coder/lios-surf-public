import * as Y from "yjs";
import { axisBase, isSheetAxisPath, sheetToLiveForm, spreadsheetFromLiveForm, spreadsheetToLiveForm } from "./liveSheet";

/**
 * The live form of an open sheet, one Yjs document: taken from the old app (shared/liveDoc.ts), the sheet part only. The person's edits and the AI's both go through
 * it. A *region* (one cell, one row id, one name) is the unit of merging, so changes in different places never replace each other.
 */

export const LIVE_SCHEMA = "lios.live/2";
export const LIVE_ROOT = "object";
const ORDER = "__order";
const ITEMS = "__items";
/** Persisted next positional id of a Sheet row/column list (see `shared/liveSheet.ts`). */
const BASE = "__base";

export type LiveShape =
  | { t: "leaf" }
  | { t: "text" }
  | { t: "map"; fields?: Readonly<Record<string, LiveShape>>; rest?: LiveShape }
  | { t: "list"; ids: "id" | "synthetic"; item: LiveShape };

const leaf: LiveShape = { t: "leaf" };
const map = (fields?: Record<string, LiveShape>, rest?: LiveShape): LiveShape => ({ t: "map", ...(fields ? { fields } : {}), ...(rest ? { rest } : {}) });
const list = (ids: "id" | "synthetic", item: LiveShape): LiveShape => ({ t: "list", ids, item });

const sheetShape = map({ sheets: list("id", map({ cells: map({}, leaf), rows: list("id", leaf), cols: list("id", leaf), names: map(), columnWidths: map() })) });
export const shapeForKind = (kind: string): LiveShape => (kind === "spreadsheet" ? sheetShape : map());

const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const clone = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

export const escapeSegment = (segment: string) => segment.replace(/~/g, "~0").replace(/\//g, "~1");
export const unescapeSegment = (segment: string) => segment.replace(/~1/g, "/").replace(/~0/g, "~");
export const joinPath = (base: string, segment: string) => (base ? `${base}/${escapeSegment(segment)}` : escapeSegment(segment));
export const splitPath = (path: string) => (path ? path.split("/").map(unescapeSegment) : []);

function keyedIds(value: unknown[], ids: "id" | "synthetic"): string[] | null {
  if (ids === "synthetic") return null;
  const out = value.map(item => (isPlain(item) && typeof item.id === "string" && item.id ? item.id : null));
  if (out.some(id => id === null) || new Set(out).size !== out.length) return null;
  return out as string[];
}

export function newLiveId(prefix = "r"): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return prefix + Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

/** Flat view of an object: one entry per region (leaf path → value), keyed-list orders and container paths. */
export interface LiveFlat {
  leaves: Map<string, unknown>;
  lists: Map<string, string[]>;
  containers: Set<string>;
  /** Lists whose items carry their id in the item (`id` field) vs. live-only ids. */
  synthetic: Set<string>;
}

/** Ids for a synthetic (live-only id) list; the default mints fresh ids. */
export type LiveIdsOf = (listPath: string, length: number) => string[];

const freshIds: LiveIdsOf = (_path, length) => Array.from({ length }, () => newLiveId());
export const emptyFlat = (): LiveFlat => ({ leaves: new Map(), lists: new Map(), containers: new Set(), synthetic: new Set() });
export function cloneFlat(flat: LiveFlat): LiveFlat {
  return { leaves: new Map(flat.leaves), lists: new Map([...flat.lists].map(([path, ids]) => [path, [...ids]])), containers: new Set(flat.containers), synthetic: new Set(flat.synthetic) };
}

/** Flattens Artifact content into regions. `idsOf` supplies live ids for lists whose items carry none (Table rows). */
export function flattenContent(kind: string, content: unknown, idsOf: LiveIdsOf = freshIds): LiveFlat {
  return flattenInto(emptyFlat(), kind, "", content, idsOf);
}

/** Adds the regions of `content` placed at `at` (shape taken from the kind) to `flat`. */
export function flattenInto(flat: LiveFlat, kind: string, at: string, content: unknown, idsOf: LiveIdsOf = freshIds): LiveFlat {
  if (kind === "spreadsheet" && isPlain(content)) {
    // Sheets live with stable row/column ids; reuse the caller's ids where it has them, else positional ids.
    const reuse = idsOf === freshIds ? undefined : idsOf;
    if (at === "") content = spreadsheetToLiveForm(content, reuse);
    else if (/^sheets\/[^/]+$/.test(at)) content = sheetToLiveForm(content, reuse && ((axis, length) => reuse(joinPath(at, axis), length)));
  }
  const walk = (value: unknown, shape: LiveShape, path: string) => {
    if (value === undefined) return;
    if (shape.t === "map" && isPlain(value)) {
      flat.containers.add(path);
      for (const [key, child] of Object.entries(value)) walk(child, shape.fields?.[key] ?? shape.rest ?? leaf, joinPath(path, key));
      return;
    }
    if (shape.t === "list" && Array.isArray(value)) {
      const ids = keyedIds(value, shape.ids) ?? (shape.ids === "synthetic" ? idsOf(path, value.length) : null);
      if (ids) {
        flat.containers.add(path);
        flat.lists.set(path, ids);
        if (shape.ids === "synthetic") flat.synthetic.add(path);
        value.forEach((item, index) => walk(item, shape.item, joinPath(path, ids[index]!)));
        return;
      }
    }
    flat.leaves.set(path, clone(value));
  };
  walk(content, shapeAt(kind, at), at);
  return flat;
}

/** Flat view read straight from the live document (ids included). */
export function flattenLive(root: Y.Map<unknown>): LiveFlat {
  const flat: LiveFlat = { leaves: new Map(), lists: new Map(), containers: new Set(), synthetic: new Set() };
  const walk = (value: unknown, path: string) => {
    if (value instanceof Y.Map) {
      flat.containers.add(path);
      const order = value.get(ORDER);
      const items = value.get(ITEMS);
      if (order instanceof Y.Array && items instanceof Y.Map) {
        const ids = liveOrder(order, items);
        flat.lists.set(path, ids);
        if (value.get("__synthetic") === true) flat.synthetic.add(path);
        for (const id of ids) walk(items.get(id), joinPath(path, id));
        return;
      }
      for (const [key, child] of value.entries()) walk(child, joinPath(path, key));
      return;
    }
    if (value instanceof Y.Text) { flat.leaves.set(path, value.toString()); return; }
    if (value instanceof Y.Array) { flat.leaves.set(path, value.toJSON()); return; }
    flat.leaves.set(path, clone(value));
  };
  for (const [key, child] of root.entries()) walk(child, joinPath("", key));
  flat.containers.add("");
  return flat;
}

function liveOrder(order: Y.Array<unknown>, items: Y.Map<unknown>): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const id of order.toArray()) if (typeof id === "string" && items.has(id) && !seen.has(id)) { seen.add(id); ids.push(id); }
  // An item whose order entry was lost to a concurrent edit is still shown, at the end.
  for (const id of [...items.keys()].sort()) if (!seen.has(id)) ids.push(id);
  return ids;
}

/** Artifact content from the live document. Live-only row ids are dropped. */
export function fromLiveRoot(root: Y.Map<unknown>): Record<string, unknown> {
  const read = (value: unknown): unknown => {
    if (value instanceof Y.Map) {
      const order = value.get(ORDER);
      const items = value.get(ITEMS);
      if (order instanceof Y.Array && items instanceof Y.Map) return liveOrder(order, items).map(id => read(items.get(id)));
      const out: Record<string, unknown> = {};
      for (const [key, child] of value.entries()) out[key] = read(child);
      return out;
    }
    if (value instanceof Y.Text) return value.toString();
    if (value instanceof Y.Array) return value.toJSON();
    return clone(value);
  };
  const out = read(root) as Record<string, unknown>;
  return out.kind === "spreadsheet" ? spreadsheetFromLiveForm(out) : out;
}

/** Persisted base of a Sheet row/column list (0 when none was stored). */
export function liveListBase(root: Y.Map<unknown>, listPath: string): number {
  return Number(resolveContainer(root, listPath)?.get(BASE) ?? 0) || 0;
}

/** Before ids leave a Sheet row/column list, remember its positional base so positions past the list keep their ids. */
function keepAxisBase(container: Y.Map<unknown>) {
  const order = container.get(ORDER);
  if (!(order instanceof Y.Array)) return;
  const stored = Number(container.get(BASE) ?? 0) || 0;
  const base = axisBase(order.toArray() as string[], stored);
  if (base > stored) container.set(BASE, base);
}

/** Ids of a keyed list in the live document, or null when the path is not a keyed list there. */
export function liveListIds(root: Y.Map<unknown>, listPath: string): string[] | null {
  const container = resolveContainer(root, listPath);
  const order = container?.get(ORDER);
  const items = container?.get(ITEMS);
  return order instanceof Y.Array && items instanceof Y.Map ? liveOrder(order, items) : null;
}

function resolveContainer(root: Y.Map<unknown>, path: string): Y.Map<unknown> | null {
  let node: Y.Map<unknown> = root;
  for (const segment of splitPath(path)) {
    const items = node.get(ITEMS);
    const next = items instanceof Y.Map ? items.get(segment) : node.get(segment);
    if (!(next instanceof Y.Map)) return null;
    node = next;
  }
  return node;
}

/** Shape at a path (lists contribute an item level per id segment). */
export function shapeAt(kind: string, path: string): LiveShape {
  let shape = shapeForKind(kind);
  for (const segment of splitPath(path)) {
    if (shape.t === "map") shape = shape.fields?.[segment] ?? shape.rest ?? leaf;
    else if (shape.t === "list") shape = shape.item;
    else return leaf;
  }
  return shape;
}

/** Container for `path`, created (per the kind's shape) when missing. */
function ensureContainer(root: Y.Map<unknown>, kind: string, path: string): Y.Map<unknown> {
  let node: Y.Map<unknown> = root;
  let shape = shapeForKind(kind);
  let walked = "";
  for (const segment of splitPath(path)) {
    walked = joinPath(walked, segment);
    let next: unknown;
    if (shape.t === "list") {
      const items = node.get(ITEMS) as Y.Map<unknown>;
      shape = shape.item;
      next = items.get(segment);
      if (!(next instanceof Y.Map)) { next = new Y.Map(); items.set(segment, next); }
    } else {
      shape = shape.t === "map" ? shape.fields?.[segment] ?? shape.rest ?? leaf : leaf;
      next = node.get(segment);
      if (!(next instanceof Y.Map)) { next = new Y.Map(); node.set(segment, next); }
    }
    node = next as Y.Map<unknown>;
    if (shape.t === "list" && !(node.get(ITEMS) instanceof Y.Map)) {
      node.set(ORDER, new Y.Array<string>());
      node.set(ITEMS, new Y.Map());
      if (shape.ids === "synthetic") node.set("__synthetic", true);
    }
  }
  return node;
}

export function parentAndKey(path: string): [string, string] {
  const segments = splitPath(path);
  const key = segments.pop() ?? "";
  return [segments.map(escapeSegment).join("/"), key];
}

function setInContainer(container: Y.Map<unknown>, key: string, value: unknown, textShape: boolean) {
  const target = container.get(ITEMS) instanceof Y.Map ? container.get(ITEMS) as Y.Map<unknown> : container;
  if (textShape && typeof value === "string") {
    const current = target.get(key);
    if (current instanceof Y.Text) {
      replaceText(current, value);
      return;
    }
    const text = new Y.Text();
    text.insert(0, value);
    target.set(key, text);
    return;
  }
  target.set(key, clone(value));
}

/** Minimal text edit: keep the common prefix and suffix so a co-editor's cursor elsewhere stays put. */
export function replaceText(text: Y.Text, next: string) {
  const current = text.toString();
  if (current === next) return;
  let start = 0;
  while (start < current.length && start < next.length && current[start] === next[start]) start += 1;
  let end = 0;
  while (end < current.length - start && end < next.length - start && current[current.length - 1 - end] === next[next.length - 1 - end]) end += 1;
  text.delete(start, current.length - start - end);
  text.insert(start, next.slice(start, next.length - end));
}

/** Minimal order edit (common prefix/suffix kept), so concurrent inserts elsewhere in the list survive. */
function setOrder(order: Y.Array<string>, next: readonly string[]) {
  const current = order.toArray();
  if (current.length === next.length && current.every((id, index) => id === next[index])) return;
  let start = 0;
  while (start < current.length && start < next.length && current[start] === next[start]) start += 1;
  let end = 0;
  while (end < current.length - start && end < next.length - start && current[current.length - 1 - end] === next[next.length - 1 - end]) end += 1;
  order.delete(start, current.length - start - end);
  order.insert(start, next.slice(start, next.length - end));
}

/** One region change, applied inside a transaction. */
export type LiveChange =
  | { kind: "set"; path: string; value: unknown }
  | { kind: "delete"; path: string }
  | { kind: "order"; path: string; ids: string[] }
  | { kind: "container"; path: string };

export function applyLiveChanges(root: Y.Map<unknown>, kind: string, changes: readonly LiveChange[]) {
  for (const change of changes) {
    if (change.kind === "container") { ensureContainer(root, kind, change.path); continue; }
    if (change.kind === "order") {
      const container = ensureContainer(root, kind, change.path);
      if (isSheetAxisPath(change.path)) keepAxisBase(container);
      setOrder(container.get(ORDER) as Y.Array<string>, change.ids);
      continue;
    }
    const [parent, key] = parentAndKey(change.path);
    if (change.kind === "delete") {
      const container = resolveContainer(root, parent);
      if (!container) continue;
      if (isSheetAxisPath(parent)) keepAxisBase(container);
      const target = container.get(ITEMS) instanceof Y.Map ? container.get(ITEMS) as Y.Map<unknown> : container;
      target.delete(key);
      continue;
    }
    const container = ensureContainer(root, kind, parent);
    const shape = shapeAt(kind, change.path);
    if ((shape.t === "map" || shape.t === "list") && (isPlain(change.value) || Array.isArray(change.value))) {
      // A whole container value (e.g. a new list item map): write its regions.
      writeSubtree(root, kind, change.path, change.value, shape);
      continue;
    }
    setInContainer(container, key, change.value, shape.t === "text");
  }
}

function writeSubtree(root: Y.Map<unknown>, kind: string, path: string, value: unknown, shape: LiveShape) {
  if (shape.t === "map" && isPlain(value)) {
    ensureContainer(root, kind, path);
    for (const [key, child] of Object.entries(value)) {
      const childPath = joinPath(path, key);
      const childShape = shapeAt(kind, childPath);
      if (childShape.t === "map" || childShape.t === "list") writeSubtree(root, kind, childPath, child, childShape);
      else applyLiveChanges(root, kind, [{ kind: "set", path: childPath, value: child }]);
    }
    return;
  }
  if (shape.t === "list" && Array.isArray(value)) {
    const ids = keyedIds(value, shape.ids) ?? (shape.ids === "synthetic" ? value.map(() => newLiveId()) : null);
    if (ids) {
      ensureContainer(root, kind, path);
      ids.forEach((id, index) => {
        const itemPath = joinPath(path, id);
        if (shape.item.t === "map" || shape.item.t === "list") writeSubtree(root, kind, itemPath, value[index], shape.item);
        else applyLiveChanges(root, kind, [{ kind: "set", path: itemPath, value: value[index] }]);
      });
      applyLiveChanges(root, kind, [{ kind: "order", path, ids }]);
      return;
    }
  }
  const [parent, key] = parentAndKey(path);
  setInContainer(ensureContainer(root, kind, parent), key, value, shape.t === "text");
}

/** Replaces the live document's object with `content` (first load of an object, or an empty document). */
export function seedLiveRoot(root: Y.Map<unknown>, kind: string, content: Record<string, unknown>) {
  for (const key of [...root.keys()]) root.delete(key);
  writeSubtree(root, kind, "", kind === "spreadsheet" ? spreadsheetToLiveForm(content) : content, shapeForKind(kind));
}

const stable = (value: unknown): string => JSON.stringify(value, (_key, child) => (isPlain(child) ? Object.fromEntries(Object.keys(child).sort().map(key => [key, child[key]])) : child));
export const liveEqual = (left: unknown, right: unknown) => stable(left) === stable(right);

/** Region stamp: who last changed a region and at which document revision. */
export interface LiveStamp { seq: number; by: string; at: number }

/** True when two region paths overlap (equal, or one contains the other). */
export function regionsOverlap(left: string, right: string): boolean {
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`) || left === "" || right === "";
}

/** `user:<id>` and `version:user` actors are people; their edits always win. */
export const isHumanActor = (actor: string) => actor.startsWith("user:") || actor === "version:user";

export interface LiveMergeConflict { region: string; by: string; seq: number }
export interface LiveMergePlan { changes: LiveChange[]; applied: string[]; conflicts: LiveMergeConflict[] }

/**
 * Three-way region merge (LW-F3/F4). The actor's intent is the difference between what it read (`base`) and what it
 * wants (`next`); only those regions are written onto the current live state, so independent work by others survives.
 * A non-human actor's change to a region someone else changed after `readSeq` is rejected for that region (human wins);
 * people are never rejected.
 */
export function planLiveMerge(input: {
  current: LiveFlat;
  base: LiveFlat;
  next: LiveFlat;
  stamps: ReadonlyMap<string, LiveStamp>;
  readSeq: number;
  actor: string;
  /** Lists whose live ids could not be matched to what the actor read (rows inserted/removed since). */
  unmatchedLists?: ReadonlySet<string>;
  /** Undo/restore: always guarded, and the undone task's own later stamps are not conflicts. */
  guarded?: boolean;
  ownActors?: ReadonlySet<string>;
}): LiveMergePlan {
  const { current, base, next, stamps, readSeq, actor } = input;
  const guarded = input.guarded ?? !isHumanActor(actor);
  const changes: LiveChange[] = [];
  const applied: string[] = [];
  const conflicts: LiveMergeConflict[] = [];
  const conflictFor = (region: string): LiveMergeConflict | null => {
    if (!guarded) return null;
    for (const listPath of input.unmatchedLists ?? []) if (regionsOverlap(region, listPath)) return { region: listPath, by: "unknown", seq: readSeq + 1 };
    for (const [path, stamp] of stamps) if (stamp.seq > readSeq && stamp.by !== actor && !input.ownActors?.has(stamp.by) && regionsOverlap(path, region)) return { region: path, by: stamp.by, seq: stamp.seq };
    return null;
  };
  const isItemPath = (path: string, flat: LiveFlat) => {
    const [parent] = parentAndKey(path);
    return flat.lists.has(parent) && flat.lists.get(parent)!.includes(splitPath(path).at(-1)!);
  };
  const under = (path: string, root: string) => path === root || path.startsWith(`${root}/`);
  // Items the actor removed: one region per item.
  const removedItems: string[] = [];
  for (const [listPath, ids] of base.lists) {
    const kept = new Set(next.lists.get(listPath) ?? []);
    if (!next.lists.has(listPath) && !next.containers.has(listPath)) continue;
    for (const id of ids) if (!kept.has(id)) removedItems.push(joinPath(listPath, id));
  }
  const rejectedItems = new Set<string>();
  for (const item of removedItems) {
    const conflict = conflictFor(item);
    if (conflict) { conflicts.push({ ...conflict, region: item }); rejectedItems.add(item); continue; }
    if (current.containers.has(item) || current.leaves.has(item)) { changes.push({ kind: "delete", path: item }); applied.push(item); }
  }
  const inRemoved = (path: string) => removedItems.some(item => under(path, item));
  for (const path of next.containers) {
    if (!base.containers.has(path) && !current.containers.has(path) && !isItemPath(path, next)) changes.push({ kind: "container", path });
  }
  const paths = new Set([...base.leaves.keys(), ...next.leaves.keys()]);
  for (const path of paths) {
    if (inRemoved(path)) continue;
    const had = base.leaves.has(path);
    const has = next.leaves.has(path);
    if (had && has && liveEqual(base.leaves.get(path), next.leaves.get(path))) continue;
    const conflict = conflictFor(path);
    if (conflict) { conflicts.push({ ...conflict, region: path }); continue; }
    if (has) changes.push({ kind: "set", path, value: next.leaves.get(path) });
    else if (current.leaves.has(path)) changes.push({ kind: "delete", path });
    applied.push(path);
  }
  // List order: the actor's order, keeping items others added and removals that were rejected.
  for (const [listPath, nextIds] of next.lists) {
    const baseIds = base.lists.get(listPath) ?? [];
    const currentIds = current.lists.get(listPath) ?? [];
    const added = new Set(nextIds.filter(id => !baseIds.includes(id)));
    const addedApplied = new Set([...added].filter(id => changes.some(change => change.kind !== "order" && under(change.path, joinPath(listPath, id)))));
    const orderChanged = baseIds.length !== nextIds.length || baseIds.some((id, index) => nextIds[index] !== id);
    if (!orderChanged && !addedApplied.size) continue;
    const present = new Set(currentIds);
    const merged = nextIds.filter(id => present.has(id) || addedApplied.has(id));
    const keep = currentIds.filter(id => !merged.includes(id) && (!baseIds.includes(id) || rejectedItems.has(joinPath(listPath, id))));
    for (const id of keep) {
      const at = currentIds.indexOf(id);
      const before = currentIds.slice(0, at).reverse().find(other => merged.includes(other));
      merged.splice(before === undefined ? 0 : merged.indexOf(before) + 1, 0, id);
    }
    if (!liveEqual(merged, currentIds)) changes.push({ kind: "order", path: listPath, ids: merged });
  }
  return { changes, applied, conflicts };
}

/** One region operation (the agent's `lios.live.apply` ops, object tools and people's direct edits all use these). */
export interface LiveOpInput { op: "set" | "delete" | "insert" | "move"; path: string; value?: unknown; after?: string | null }

/** A region operation that cannot apply: what is wrong and what to do instead (the server turns it into a tool error). */
export class LiveOpError extends Error {
  constructor(readonly what: string, readonly tryNext: string) { super(`${what} Try: ${tryNext}`); }
}

/** Applies region operations to a flat view; throws LiveOpError naming the field and the valid choices. */
export function applyLiveOps(kind: string, current: LiveFlat, ops: readonly LiveOpInput[]): LiveFlat {
  const next = cloneFlat(current);
  const removeSubtree = (path: string) => {
    for (const key of [...next.leaves.keys()]) if (key === path || key.startsWith(`${path}/`)) next.leaves.delete(key);
    for (const key of [...next.containers]) if (key === path || key.startsWith(`${path}/`)) next.containers.delete(key);
    for (const key of [...next.lists.keys()]) if (key === path || key.startsWith(`${path}/`)) next.lists.delete(key);
  };
  const exists = (path: string) => next.leaves.has(path) || next.containers.has(path);
  const listNames = () => [...next.lists.keys()].map(path => path || "(root)").slice(0, 20).join(", ") || "none";
  const place = (ids: string[], id: string, after: string | null | undefined) => {
    if (after === undefined) { ids.push(id); return; }
    if (after === null) { ids.unshift(id); return; }
    const at = ids.indexOf(after);
    if (at < 0) throw new LiveOpError(`No item "${after}" to place after.`, `use one of: ${ids.slice(0, 20).join(", ")}`);
    ids.splice(at + 1, 0, id);
  };
  for (const [index, op] of ops.entries()) {
    const label = `ops[${index}] (${op.op} ${op.path})`;
    const [parent, key] = parentAndKey(op.path);
    if (op.op === "insert") {
      const ids = next.lists.get(op.path);
      if (!ids) throw new LiveOpError(`${label}: ${op.path} is not a list.`, `insert into one of: ${listNames()}`);
      const synthetic = next.synthetic.has(op.path);
      const value = isPlain(op.value) ? op.value : undefined;
      const id = synthetic ? newLiveId() : typeof value?.id === "string" ? value.id : "";
      if (!id) throw new LiveOpError(`${label}: the new item needs a unique string "id".`, "add an id field to value");
      if (ids.includes(id)) throw new LiveOpError(`${label}: an item "${id}" already exists.`, "choose another id, or use set on that item");
      place(ids, id, op.after);
      flattenInto(next, kind, joinPath(op.path, id), op.value);
      continue;
    }
    if (op.op === "move") {
      const ids = next.lists.get(parent);
      if (!ids?.includes(key)) throw new LiveOpError(`${label}: ${op.path} is not a list item.`, `move an item of one of: ${listNames()}`);
      ids.splice(ids.indexOf(key), 1);
      place(ids, key, op.after);
      continue;
    }
    if (op.op === "delete") {
      if (!exists(op.path)) throw new LiveOpError(`${label}: nothing at ${op.path}.`, "re-read the object (object.read {view:\"live\"}) for current region paths");
      const ids = next.lists.get(parent);
      if (ids?.includes(key)) ids.splice(ids.indexOf(key), 1);
      removeSubtree(op.path);
      continue;
    }
    const listIds = next.lists.get(parent);
    if (listIds && !listIds.includes(key)) throw new LiveOpError(`${label}: ${parent} has no item "${key}".`, `use insert on ${parent} to add it, or one of: ${listIds.slice(0, 20).join(", ")}`);
    if (op.value === undefined) throw new LiveOpError(`${label}: value is required.`, "pass the new value, or use delete");
    const shape = shapeAt(kind, op.path);
    removeSubtree(op.path);
    if (shape.t === "map" || shape.t === "list") flattenInto(next, kind, op.path, op.value);
    else next.leaves.set(op.path, clone(op.value));
    for (let ancestor = parent; ancestor && !next.containers.has(ancestor); ancestor = parentAndKey(ancestor)[0]) next.containers.add(ancestor);
  }
  return next;
}

/**
 * A person's direct edit in their own live document (renderer bindings): the operations apply as one transaction on
 * the current state; the server stamps them as the person's work, which always wins over the AI.
 */
export function applyLiveOpsToDoc(doc: Y.Doc, kind: string, ops: readonly LiveOpInput[], origin: unknown = null): string[] {
  const root = doc.getMap<unknown>(LIVE_ROOT);
  const current = flattenLive(root);
  const next = applyLiveOps(kind, current, ops);
  const plan = planLiveMerge({ current, base: current, next, stamps: new Map(), readSeq: Number.MAX_SAFE_INTEGER, actor: "user:local" });
  if (plan.changes.length) doc.transact(() => applyLiveChanges(root, kind, plan.changes), origin);
  return plan.applied;
}
