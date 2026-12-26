// Messages of one conversation (CONTRACT 4.4).
import type { PersonId, Rid } from "../contract.ts";
import { MAX_TEXT, isId, isIds, isObject, isText, isTime, only, place, type Entry } from "./entry.ts";

export type ChatContent =
  | { op: "say"; text: string; mentions: PersonId[]; at: string; after?: Rid; reply?: Rid }
  | { op: "edit"; message: Rid; text: string; mentions: PersonId[] }
  | { op: "delete"; message: Rid };
export interface Said { id: Rid; author: PersonId; ai: boolean; text: string; mentions: PersonId[]; at: string; reply?: Rid; edited: boolean; deleted: boolean; n?: number; /** the last change of this message, for its safety words */ last: Rid }

export function chatContent(v: unknown): ChatContent | null {
  if (!isObject(v)) return null;
  const words = isText(v.text, MAX_TEXT) && isIds(v.mentions);
  if (v.op === "say" && words && isTime(v.at) && (v.after === undefined || isId(v.after)) && (v.reply === undefined || isId(v.reply)) && only(v, ["op", "text", "mentions", "at", "after", "reply"])) return v as ChatContent;
  if (v.op === "edit" && words && isId(v.message) && only(v, ["op", "message", "text", "mentions"])) return v as ChatContent;
  if (v.op === "delete" && isId(v.message) && only(v, ["op", "message"])) return v as ChatContent;
  return null;
}

/** In the order people read them: by number, but never before the message its writer had last on screen. Only the author changes or deletes a message; a deletion is final. */
export function conversation(entries: readonly Entry[]): Said[] {
  const said = new Map<Rid, Said>(), after = new Map<Rid, Rid>(), changes: [Entry, ChatContent][] = [];
  for (const e of place(entries)) {
    if (!e.counts) continue;
    const c = chatContent(e.content);
    if (c?.op === "say") { said.set(e.id, { id: e.id, author: e.author, ai: !!e.ai, text: c.text, mentions: c.mentions, at: c.at, ...(c.reply ? { reply: c.reply } : {}), edited: false, deleted: false, ...(e.n === undefined ? {} : { n: e.n }), last: e.id }); if (c.after) after.set(e.id, c.after); }
    else if (c) changes.push([e, c]);
  }
  for (const [e, c] of changes) { // in place order: the last edit stands
    if (c.op === "say") continue;
    const m = said.get(c.message); if (!m || m.author !== e.author || m.ai || m.deleted) continue;
    if (c.op === "delete") Object.assign(m, { deleted: true, text: "", mentions: [], last: e.id }); else Object.assign(m, { text: c.text, mentions: c.mentions, edited: true, last: e.id });
  }
  const out: Said[] = [], done = new Set<Rid>();
  for (const id of said.keys()) { // each message waits for the one it follows; ids are hashes, so there is no circle, and a chain may be long
    const chain: Rid[] = []; for (let at: Rid | undefined = id; at && said.has(at) && !done.has(at); at = after.get(at)) { done.add(at); chain.push(at); }
    for (const x of chain.reverse()) out.push(said.get(x)!);
  }
  return out;
}
