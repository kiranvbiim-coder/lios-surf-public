import * as Y from "yjs";
import type { Actor, Done } from "../../screens/contract";
import type { Picked } from "../host";
import { writeNewDeck } from "./newPptx";
import { patchDeckFile, type ReadDeck } from "./pptx";
import { lines, noExtras, type Extras, type Slide, type TextField } from "./model";

/**
 * One open deck and the two who write in it. The person and the AI write the same Yjs document, field by field (the Office screens' rule, sheet/openSheet.ts): the AI
 * names slides by the numbers it *read*, and a field the person changed since is not overwritten.
 */
export interface OpenDeck {
  doc: Y.Doc;
  list: Y.Array<Y.Map<unknown>>;
  file: Picked | null;
  /** The opened file's bytes, the base of every save; null for a deck made here. */
  original: Uint8Array | null;
  extras: Map<string, Extras>;
  /** What the AI last read, with its own writes since: slides in the order it saw them. */
  seen: Slide[] | null;
  /** The ids of those it was shown whole: it may write over or delete only these. */
  shown: Set<string>;
  /** The person's own steps, for Undo; what the AI did has its own (screens/changes.ts). */
  history: Y.UndoManager;
}

const PERSON = "lios-slides-person";
const FIELDS: readonly TextField[] = ["title", "subtitle", "bullets", "notes"];
const toMap = (slide: Slide) => new Y.Map<unknown>(Object.entries(slide));
const fromMap = (map: Y.Map<unknown>) => Object.fromEntries(map.entries()) as unknown as Slide;
export const slidesOf = (deck: OpenDeck): Slide[] => deck.list.toArray().map(fromMap);
export const extrasOf = (deck: OpenDeck, id: string): Extras => deck.extras.get(id) ?? noExtras();

export const blankSlide = (layout: Slide["layout"] = "bullets"): Slide => ({ id: `n${crypto.randomUUID()}`, layout, title: "", subtitle: "", bullets: [], notes: "" });

export function openDeck(file: OpenDeck["file"], original: Uint8Array | null, read: ReadDeck | null): OpenDeck {
  const doc = new Y.Doc(), list = doc.getArray<Y.Map<unknown>>("slides");
  const slides = read?.slides.length ? read.slides : [blankSlide("title")];
  list.push(slides.map(toMap));
  return { doc, list, file, original, extras: read?.extras ?? new Map(), seen: null, shown: new Set(), history: new Y.UndoManager(list, { trackedOrigins: new Set([PERSON]) }) };
}

/** The file as it would be written now, and what it cannot take. */
export async function deckBytes(deck: OpenDeck): Promise<{ bytes: Uint8Array; lost: string[] }> {
  const slides = slidesOf(deck);
  // A title slide has its subtitle under the heading, any other slide its lines: what stands in the other place has nowhere to go.
  const lost: string[] = [];
  slides.forEach((slide, at) => {
    if (slide.id.startsWith("f")) return;
    if (slide.layout === "title" && slide.subtitle.trim() && lines(slide.bullets).length) lost.push(`The lines of title slide ${at + 1} were not written.`);
    if (!deck.original && slide.layout === "bullets" && slide.subtitle.trim()) lost.push(`The subtitle of slide ${at + 1} was not written.`);
  });
  if (!deck.original) return { bytes: await writeNewDeck(slides), lost };
  const patched = patchDeckFile(deck.original, slides);
  return { bytes: patched.bytes, lost: [...lost, ...patched.lost] };
}

const indexOf = (deck: OpenDeck, id: string) => deck.list.toArray().findIndex((map) => map.get("id") === id);

// ---- The person

export function setField(deck: OpenDeck, id: string, field: TextField, value: string): void {
  const map = deck.list.get(indexOf(deck, id));
  if (!map) return;
  deck.doc.transact(() => map.set(field, field === "bullets" ? value.split("\n") : value), PERSON);
}
export function addSlide(deck: OpenDeck, at: number, slide = blankSlide()): string {
  deck.doc.transact(() => deck.list.insert(at, [toMap(slide)]), PERSON);
  return slide.id;
}
export function removeSlide(deck: OpenDeck, id: string): void {
  const at = indexOf(deck, id);
  if (at >= 0 && deck.list.length > 1) deck.doc.transact(() => deck.list.delete(at), PERSON);
}
/** A Yjs item cannot be moved, so it is taken out and put in again as a copy with the same id. */
function moveTo(deck: OpenDeck, from: number, to: number): void {
  const slide = fromMap(deck.list.get(from));
  deck.list.delete(from);
  deck.list.insert(to, [toMap(slide)]);
}
export function moveSlide(deck: OpenDeck, id: string, step: number): void {
  const from = indexOf(deck, id), to = from + step;
  if (from >= 0 && to >= 0 && to < deck.list.length) deck.doc.transact(() => moveTo(deck, from, to), PERSON);
}

// ---- The AI

export function readForAi(deck: OpenDeck): string {
  const slides = (deck.seen = slidesOf(deck));
  deck.shown = new Set();
  let left = 8000;
  const parts = slides.map((slide, at) => {
    const extras = extrasOf(deck, slide.id);
    const stays = [extras.pictures.length ? "pictures" : "", extras.tables.length ? "a table" : "", ...extras.others].filter(Boolean);
    const text = [`Slide ${at + 1} (${slide.layout}${extras.hidden ? ", hidden: left out when presenting" : ""}): ${JSON.stringify(slide.title)}`,
      slide.subtitle && `subtitle: ${JSON.stringify(slide.subtitle)}`,
      slide.bullets.length > 0 && `bullets: ${JSON.stringify(slide.bullets)}`,
      slide.notes && `notes: ${JSON.stringify(slide.notes)}`,
      stays.length > 0 && `also on it, kept as it is: ${stays.join(", ")}`].filter(Boolean).join("\n  ");
    if (left <= 0) return `Slide ${at + 1}: not shown, the deck is long. Read it with read_slide.`;
    left -= text.length;
    deck.shown.add(slide.id);
    return text;
  });
  return parts.join("\n");
}

/** The slide the AI means by a number it read, found where it is now. */
function meant(deck: OpenDeck, number: unknown, whole = false): { id: string; then: Slide; at: number } {
  if (!deck.seen) throw new Error("Read the slides first.");
  const then = deck.seen[Number(number) - 1];
  if (!then) throw new Error(`There was no slide ${String(number)} when you read the slides. There were ${deck.seen.length}.`);
  if (whole && !deck.shown.has(then.id)) throw new Error(`Slide ${String(number)} was not shown to you, so it is left as it is. Read it with read_slide first.`);
  const at = indexOf(deck, then.id);
  if (at < 0) throw new Error(`Slide ${String(number)} has been deleted since you read the slides. Read them again.`);
  return { id: then.id, then, at };
}
export const readSlideForAi = (deck: OpenDeck, number: unknown): string => {
  const { at } = meant(deck, number), slide = slidesOf(deck)[at]!;
  deck.seen = deck.seen!.map((s) => (s.id === slide.id ? slide : s));
  deck.shown.add(slide.id);
  return JSON.stringify({ ...slide, id: undefined, number: at + 1 });
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const given = (field: TextField, value: unknown): string | string[] => {
  if (field === "bullets") {
    if (!Array.isArray(value) || value.length > 30 || value.some((v) => typeof v !== "string")) throw new Error("Give the bullets as a list of at most 30 lines of text.");
    return value as string[];
  }
  if (typeof value !== "string") throw new Error(`Give ${field} as text.`);
  return value;
};

export function setSlide(deck: OpenDeck, number: unknown, input: Record<string, unknown>, by: Actor): Done {
  const { id, then, at } = meant(deck, number, true), map = deck.list.get(at), now = fromMap(map);
  const written: { field: TextField; before: unknown; after: unknown }[] = [], left: TextField[] = [];
  const wanted = FIELDS.filter((f) => input[f] !== undefined).map((field) => ({ field, after: given(field, input[field]) }));
  for (const { field, after } of wanted) {
    if (by === "ai" && !same(now[field], then[field])) left.push(field);
    else if (!same(now[field], after)) written.push({ field, before: now[field], after });
  }
  deck.doc.transact(() => { for (const w of written) map.set(w.field, w.after); });
  if (written.length) deck.seen = deck.seen!.map((s) => (s.id === id ? ({ ...s, ...Object.fromEntries(written.map((w) => [w.field, w.after])) } as Slide) : s));
  const said = [written.length ? `Changed the ${written.map((w) => w.field).join(", ")} of slide ${at + 1}.` : "Nothing was changed.",
    left.length ? `Left alone, because the person changed it since you read it: ${left.join(", ")}. Read the slides again.` : ""].filter(Boolean).join(" ");
  if (!written.length) return { said };
  return { said, undo: async () => {
    const still = deck.list.get(indexOf(deck, id));
    if (!still || written.some((w) => !same(still.get(w.field), w.after))) return "That slide has been changed since; nothing was taken back.";
    deck.doc.transact(() => { for (const w of written) still.set(w.field, w.before); });
    return null;
  } };
}

export function insertSlide(deck: OpenDeck, input: Record<string, unknown>): Done {
  if (deck.list.length >= 200) throw new Error("A deck here holds at most 200 slides.");
  const at = input.after === undefined ? deck.list.length : Number(input.after) === 0 ? 0 : meant(deck, input.after).at + 1;
  const slide = blankSlide(input.layout === "title" ? "title" : "bullets");
  for (const field of FIELDS) if (input[field] !== undefined) Object.assign(slide, { [field]: given(field, input[field]) });
  deck.doc.transact(() => deck.list.insert(at, [toMap(slide)]));
  deck.shown.add(slide.id);
  return { said: `Added slide ${at + 1}. Numbers have moved; read the slides again.`, undo: async () => {
    const now = indexOf(deck, slide.id);
    if (now < 0 || deck.list.length < 2 || !same(fromMap(deck.list.get(now)), slide)) return "The new slide has been changed since; it was left.";
    deck.doc.transact(() => deck.list.delete(now));
    return null;
  } };
}

export function deleteSlide(deck: OpenDeck, number: unknown): Done {
  const { then, at, id } = meant(deck, number, true), slide = fromMap(deck.list.get(at));
  if (deck.list.length < 2) throw new Error("The last slide cannot be deleted.");
  if (!same(slide, then)) throw new Error("Nothing was deleted: that slide has been changed since you read it. Read it again first.");
  const before = at > 0 ? String(deck.list.get(at - 1).get("id")) : null;
  deck.doc.transact(() => deck.list.delete(at));
  return { said: `Deleted slide ${at + 1}. Numbers have moved; read the slides again.`, undo: async () => {
    if (indexOf(deck, id) >= 0) return "That slide is already back.";
    const found = before === null ? -1 : indexOf(deck, before);
    deck.doc.transact(() => deck.list.insert(before === null ? 0 : found < 0 ? Math.min(at, deck.list.length) : found + 1, [toMap(slide)]));
    return null;
  } };
}

export function reorderSlide(deck: OpenDeck, number: unknown, to: unknown): Done {
  const { at, id } = meant(deck, number), target = Number(to) - 1;
  if (!Number.isInteger(target) || target < 0 || target >= deck.list.length) throw new Error(`Say the new place as a number from 1 to ${deck.list.length}.`);
  deck.doc.transact(() => moveTo(deck, at, target));
  return { said: `Moved slide ${at + 1} to place ${target + 1}. Numbers have moved; read the slides again.`, undo: async () => {
    if (indexOf(deck, id) !== target) return "The slides have been moved since; nothing was taken back.";
    deck.doc.transact(() => moveTo(deck, target, at));
    return null;
  } };
}

/** `from` standing by itself: not inside a longer word, and a number not inside a longer number (12 is not in 120, 1,200 or 12.5). */
function whole(from: string): RegExp {
  const word = "[\\p{L}\\p{M}\\p{N}_]", escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const before = new RegExp(`^${word}`, "u").test(from) ? `(?<!${word})` : "", after = new RegExp(`${word}$`, "u").test(from) ? `(?!${word})` : "";
  return new RegExp(`${before}${/^\p{N}/u.test(from) ? "(?<!\\p{N}[.,])" : ""}${escaped}${after}${/\p{N}$/u.test(from) ? "(?![.,]\\p{N})" : ""}`, "gu");
}

/** Every such place in the words of the slides. Tables, charts and pictures of the file are not words here and stay as they are. */
export function replaceText(deck: OpenDeck, from: unknown, to: unknown): Done {
  if (typeof from !== "string" || !from || typeof to !== "string") throw new Error("Give the text to find and the text to put there.");
  const find = whole(from);
  let count = 0;
  const swap = (text: string) => text.replace(find, () => { count += 1; return to; });
  const written: { id: string; field: TextField; before: unknown; after: unknown }[] = [];
  for (const slide of slidesOf(deck)) {
    for (const field of FIELDS) {
      const before = slide[field], after = Array.isArray(before) ? before.map(swap) : swap(before);
      if (!same(before, after)) written.push({ id: slide.id, field, before, after });
    }
  }
  const inTables = [...deck.extras.values()].some((e) => e.tables.some((t) => t.some((row) => row.some((cell) => cell.search(find) >= 0))));
  const kept = inTables ? " A table also has it; tables are not changed here." : "";
  if (!written.length) return { said: `Not found.${kept}` };
  const map = (id: string) => deck.list.get(indexOf(deck, id));
  deck.doc.transact(() => { for (const w of written) map(w.id)!.set(w.field, w.after); });
  // What the AI knows moves on only where it had read what was there.
  deck.seen = deck.seen?.map((slide) => ({ ...slide, ...Object.fromEntries(written.filter((w) => w.id === slide.id && same(slide[w.field], w.before)).map((w) => [w.field, w.after])) }) as Slide) ?? null;
  const order = slidesOf(deck).map((slide) => slide.id), numbers = (ids: string[]) => [...new Set(ids.map((id) => order.indexOf(id) + 1))].join(", ");
  const touched = written.map((w) => w.id), unread = touched.filter((id) => !deck.shown.has(id));
  const where = `on slide ${numbers(touched)}${unread.length ? ` (you have not read slide ${numbers(unread)})` : ""}`;
  return { said: `Changed ${count} ${count === 1 ? "place" : "places"} ${where}.${kept}`, places: count, undo: async () => {
    if (written.some((w) => !map(w.id) || !same(map(w.id)!.get(w.field), w.after))) return "Those words have been changed since; nothing was taken back.";
    deck.doc.transact(() => { for (const w of written) map(w.id)!.set(w.field, w.before); });
    return null;
  } };
}
