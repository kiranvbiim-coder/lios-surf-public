// One open document and the two who write in it. It is the team's live document (team/src/live/host.ts) and the team's editor (team/ui/doc) with one person and no
// team: the person writes through the editor, the AI through `aiEdit`, into one Yjs document; each can take back only their own.
import { getSchema, type JSONContent } from "@tiptap/core";
import * as Y from "yjs";
import { LiveHost, type Finished, type Opened } from "../../../team/src/live/host.ts";
import { blocksOf, placeOf, ROOT, write, type Block } from "../../../team/src/live/blocks.ts";
import { Binding } from "../../../team/ui/doc/bind.ts";
import { Gate } from "../../../team/ui/doc/gate.ts";
import { extensions } from "../../../team/ui/doc/schema.ts";
import type { DocSource } from "../../../team/ui/doc/source.ts";
import type { Person } from "../../../team/ui/source.ts";
import type { Actor, Done } from "../../screens/contract";
import { record, type Change } from "../history";
import type { WordSource } from "./docx";
import type { Picked } from "../host";
import { readMarkdown } from "./markdown";

export const schema = getSchema(extensions);
/** A part as the editor writes it down, so that what comes back unchanged is known again. */
export const normal = (node: JSONContent): JSONContent => schema.nodeFromJSON(node).toJSON() as JSONContent;
const short = (words: string) => `“${words.length > 60 ? `${words.slice(0, 59)}…` : words}”`;

const ME: Person = { id: "me", name: "you", here: true };
const ROOTS = { [ROOT]: "xml" } as const;
const MOST_READ = 8000;

export interface OpenDoc extends DocSource {
  /** The file it is saved to, as the host knows it; null until it is saved. */
  file: Picked | null;
  /** The Word file it came from, so that saving rewrites only what changed. */
  word: WordSource | null;
  name: string;
  /** What the AI changed, each with its way back. */
  history: Change[];
  /** Puts a letter still being composed into the document; set by the screen. */
  finish: () => void;
  /** The document's top parts as they stand now. */
  blocks(): JSONContent[];
  readForAi(from?: string): string;
  changeText(id: string, text: string, by: Actor): Done;
  addText(after: string, text: string, by: Actor): Done;
  replaceText(from: string, to: string, by: Actor): Done;
  tick(): void;
}

let count = 0;
/** `content`: the top parts a file holds, or none for an empty document. */
export function openDoc(content: readonly JSONContent[], name: string, file: OpenDoc["file"] = null, word: WordSource | null = null): OpenDoc {
  const doc = `office-${++count}`, hear = new Set<() => void>(), notes = new Map<string, string>(), times = new Map<string, string>();
  const told = () => { for (const f of [...hear]) f(); };

  // What the file holds is written by a session of its own, so that neither Undo can take it away.
  const records: Opened[] = [];
  if (content.length) {
    const file = new LiveHost({ team: "office", doc, device: "file", person: "file", roots: ROOTS });
    const binding = new Binding(file.doc.getXmlFragment(ROOT), schema);
    binding.write(schema.nodeFromJSON({ type: "doc", content: [...content] }), 0);
    binding.destroy();
    file.close();
    records.push(...file.finished().map((f: Finished, i): Opened => ({ id: `file:${i}`, author: "file", device: "file", kind: f.kind, ai: f.ai, content: f.content })));
  }
  const host = new LiveHost({ team: "office", doc, device: "here", person: ME.id, roots: ROOTS, records, says: () => "accepted" });
  const gate = new Gate(host);
  // What could not be taken in would be missing from the next save.
  if (host.unread().length || host.tooLarge.length) throw new Error("This document could not be opened whole, so it was not opened.");
  const history: Change[] = [];

  let signed = 0;
  /** Gives finished changes their names, as a team's computer would by signing them; answers those names. */
  const sign = (): string[] => {
    const out = host.finished().map((f: Finished): Opened => ({ id: `me:${++signed}`, author: ME.id, device: f.by, kind: f.kind, ai: f.ai, content: f.content }));
    if (out.length) gate.take(out, () => "accepted");
    return out.map((r) => r.id);
  };
  const json = (): JSONContent[] => {
    const binding = new Binding(host.doc.getXmlFragment(ROOT), schema), read = binding.read();
    binding.destroy();
    return (read.toJSON() as JSONContent).content ?? [];
  };

  /** What the AI calls each paragraph, and how it read when the AI was shown it or wrote it itself. */
  const handles = new Map<string, string>(), known = new Map<string, string>();
  const handle = (id: string) => handles.get(id) ?? (handles.set(id, `p${handles.size + 1}`), `p${handles.size}`);
  const now = (): Block[] => blocksOf(host.copy.doc);
  const byHandle = (h: string): Block | undefined => now().find((b) => handles.get(b.id) === h.trim());
  const shown = (text: string) => text.replaceAll("\u2028", "\n");
  const line = (b: Block) => {
    known.set(b.id, b.text);
    const where = b.inside.includes("tableCell") || b.inside.includes("tableHeader") ? "table cell" : b.inside.includes("listItem") ? "list line" : b.inside.includes("blockquote") ? "quote" : b.kind === "p" ? "" : `heading ${b.kind[1]}`;
    return `${handle(b.id)}${where ? ` (${where})` : ""}: ${shown(b.text)}`;
  };

  /** One change and how to take exactly it back. `run` writes into the document it is given. */
  const change = (by: Actor, run: (target: Y.Doc) => void): (() => Promise<string | null>) => {
    host.close(); sign();
    const step = `${by}:${crypto.randomUUID()}`;
    if (by === "ai") {
      let failed: unknown;
      const wrong = host.aiEdit(step, (target) => { try { run(target); } catch (cause) { failed = cause; } });
      if (failed) throw failed;
      if (wrong.length) throw new Error("That could not be done without taking away a part the person made. Change its words instead.");
      times.set(step, new Date().toISOString());
    } else {
      // Into the copy the ids come from, as `aiEdit` does; the editor gets it from there.
      host.copy.type(run);
      host.close();
    }
    const ids = sign();
    told();
    return async () => {
      if (!ids.length || ids.every((id) => host.copy.takenBack(id))) return "This has been taken back already.";
      host.setEffect(ids, false); sign(); told();
      return null;
    };
  };
  const whenFree = () => { if (!gate.free) throw new Error("The person is in the middle of a letter. Try again in a moment."); };

  const open: OpenDoc = {
    host, gate, file, word, name, history,
    finish: () => {},
    blocks: json,
    me: () => ME,
    people: () => [ME],
    title: () => open.name,
    waiting: () => null,
    save: () => ({ at: "here" }),
    checking: () => false,
    here: () => [],
    ai: () => null,
    stopAi: () => {},
    writtenAt: (step) => times.get(step),
    meetings: () => [],
    notAdded: () => [],
    dealtWith: () => {},
    retrySave: async () => {},
    caret: () => {},
    note: (key, value) => { if (value !== undefined) notes.set(key, value); return notes.get(key) ?? ""; },
    subscribe: (f) => { hear.add(f); return () => { hear.delete(f); }; },
    tick: () => { host.tick(); sign(); },

    readForAi(from) {
      const all = now(), start = from ? all.findIndex((b) => handles.get(b.id) === from.trim()) : 0;
      if (!all.length) return "The document is empty.";
      if (start < 0) throw new Error(`There is no paragraph ${from}. Read the document again.`);
      const lines: string[] = [];
      let size = 0, i = start;
      for (; i < all.length && size < MOST_READ; i++) {
        // A very long paragraph is shown cut off, and then it is not one the AI has read.
        if (all[i]!.text.length > MOST_READ) { lines.push(`${handle(all[i]!.id)} (too long to show whole): ${shown(all[i]!.text.slice(0, 200))}…`); size += 200; continue; }
        const text = line(all[i]!); lines.push(text); size += text.length;
      }
      if (i < all.length) lines.push(`(${all.length - i} more paragraphs: read_part from ${handle(all[i]!.id)} shows them)`);
      return lines.join("\n");
    },
    changeText(id, text, by) {
      whenFree();
      host.close();
      const block = byHandle(id);
      if (!block) return { said: `Nothing was written: paragraph ${id} is not there any more. Read the document again.` };
      const was = by === "ai" ? known.get(block.id) : block.text;
      if (was === undefined) return { said: `Nothing was written: you have not read paragraph ${id}. Read it first.` };
      const edit = { block: block.id, was, put: text.replace(/\r?\n/g, "\u2028") };
      if (!placeOf(edit, block.text)) return { said: `Left alone: the person changed those words in ${id} since you read it. It now says ${JSON.stringify(shown(block.text))}.` };
      if (was === edit.put) return { said: "Nothing to change." };
      const fresh = was === block.text;
      const undo = change(by, (target) => write(target, edit));
      if (by === "ai") record(history, `Changed words to ${short(shown(edit.put))}`, undo);
      // What the person wrote beside it meanwhile stays unread.
      if (by === "ai" && fresh) known.set(block.id, now().find((b) => b.id === block.id)?.text ?? edit.put);
      return { said: `Changed ${id}.`, undo };
    },
    addText(after, text, by) {
      whenFree();
      host.close();
      const added = readMarkdown(text).blocks;
      if (!added.length) return { said: "There is nothing to add." };
      const where = after.trim() || "end", anchor = where === "start" || where === "end" ? null : byHandle(where);
      if (anchor === undefined) return { said: `Nothing was written: paragraph ${where} is not there. Read the document again.` };
      const had = new Set(now().map((b) => b.id));
      const undo = change(by, (target) => {
        const fragment = target.getXmlFragment(ROOT), binding = new Binding(fragment, schema), current = binding.read();
        try {
          const old = fragment.length ? current.content.content : [];
          let at = where === "start" ? 0 : old.length;
          if (anchor) {
            // Below the whole list, quote or table the paragraph stands in.
            const top = fragment.toArray().findIndex((k) => k instanceof Y.XmlElement && blocksIn(k).includes(anchor.id));
            at = top < 0 ? old.length : top + 1;
          }
          const made = added.map((node) => schema.nodeFromJSON(node));
          binding.write(schema.topNodeType.create(null, [...old.slice(0, at), ...made, ...old.slice(at)]), 0);
        } finally { binding.destroy(); }
      });
      if (by === "ai") record(history, `Added ${short(text.trim())}`, undo);
      if (by === "ai") for (const b of now()) if (!had.has(b.id)) { known.set(b.id, b.text); handle(b.id); }
      return { said: `Added ${added.length === 1 ? "one part" : `${added.length} parts`}.`, undo };
    },
    replaceText(from, to, by) {
      whenFree();
      host.close();
      if (!from) throw new Error("Say what to look for.");
      const put = to.replace(/\r?\n/g, " ");
      const found = now().reduce((n, b) => n + wholePlaces(b.text, from).length, 0);
      if (!found || from === put) return { said: "Not found." };
      const current = new Set(now().filter((b) => known.get(b.id) === b.text).map((b) => b.id)), before = new Map(now().map((b) => [b.id, b.text]));
      let changed = 0;
      const undo = change(by, (target) => {
        for (const text of textsIn(target.getXmlFragment(ROOT))) {
          const delta = text.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[];
          const plain = delta.map((d) => (typeof d.insert === "string" ? d.insert : "\uFFFC")).join("");
          for (const at of wholePlaces(plain, from).reverse()) {
            // The new words look like the first letter they replace.
            let end = 0;
            const attrs = delta.find((d) => (end += typeof d.insert === "string" ? d.insert.length : 1) > at)?.attributes ?? {};
            text.insert(at + from.length, put, attrs);
            text.delete(at, from.length);
            changed++;
          }
        }
      });
      // Only what the AI itself wrote counts as read; a change the person pressed stays unread.
      if (by === "ai") for (const b of now()) if (current.has(b.id)) known.set(b.id, b.text);
      if (changed && by === "ai") record(history, `Replaced ${short(from)} with ${short(put)} (${changed} ${changed === 1 ? "place" : "places"})`, undo);
      // Which paragraphs, also ones the AI has not read: person and AI see where it went.
      const where = now().filter((b) => before.get(b.id) !== b.text).map((b) => handle(b.id));
      const list = where.length > 20 ? `${where.slice(0, 20).join(", ")} and ${where.length - 20} more` : where.join(", ");
      return changed ? { said: `Changed ${changed} ${changed === 1 ? "place" : "places"}, in ${list}.`, places: changed, undo } : { said: "Not found." };
    },
  };
  return open;
}

function textsIn(at: Y.XmlFragment): Y.XmlText[] { return at.toArray().flatMap((k) => (k instanceof Y.XmlText ? [k] : k instanceof Y.XmlElement ? textsIn(k) : [])); }
/** The ids of the paragraphs at or inside this element. */
function blocksIn(element: Y.XmlElement): string[] {
  const probe: string[] = [];
  const walk = (e: Y.XmlElement) => {
    if (e.nodeName === "paragraph") { const item = e._item; if (item) probe.push(`${item.id.client}:${item.id.clock}`); }
    else for (const k of e.toArray()) if (k instanceof Y.XmlElement) walk(k);
  };
  walk(element);
  return probe;
}
/** Where `find` stands as a whole: not inside a longer word or number ("12" is not in "120", "12.5" or "1,200"). */
export function wholePlaces(text: string, find: string): number[] {
  const letter = /[\p{L}\p{N}]/u, digit = /\p{N}/u;
  const joined = (edge: string, next: string, after: string) => (letter.test(edge) && letter.test(next)) || (digit.test(edge) && /[.,]/.test(next) && digit.test(after));
  const out: number[] = [];
  for (let at = text.indexOf(find); find && at >= 0; at = text.indexOf(find, at + 1)) {
    const end = at + find.length;
    if (joined(find[0]!, text[at - 1] ?? "", text[at - 2] ?? "") || joined(find[find.length - 1]!, text[end] ?? "", text[end + 1] ?? "")) continue;
    out.push(at); at = end - 1;
  }
  return out;
}
