// Client ids, and the rules that let people win over the AI.
import * as Y from "yjs";
import { createHash } from "node:crypto";
import { canonical, tag } from "../codec.ts";
import { SESSION_MAX } from "../contract.ts";
import { info, type LiveChange } from "./changes.ts";

// Yjs itself draws ids from all 32-bit numbers, so every port must read these. The higher id wins a tie on a map key.
export const AI_IDS = { min: 1, max: 2 ** 31 - 1 } as const;
export const PEOPLE_IDS = { min: 2 ** 31, max: 2 ** 32 - 1 } as const;

/** One start of one document on one computer, as the person or as the AI working for them. */
export interface Session { team: string; doc: string; device: string; ai: boolean; counter: number }

/**
 * The Yjs client id of a session. Computed, so everyone can check it and nobody can take someone else's. The counter goes up at
 * every start and is saved before the first change; ids already seen in the document are skipped (`nextSession`).
 */
export function clientIdOf(s: Session): number {
  const h = createHash("sha256").update(tag("yclient")).update(canonical({ team: s.team, doc: s.doc, device: s.device, ai: s.ai, counter: s.counter })).digest();
  const n = h.readUInt32BE(0) % 2 ** 31;
  return s.ai ? Math.max(n, AI_IDS.min) : PEOPLE_IDS.min + n;
}

/**
 * The session for a new start: the first counter from `from` on whose id nobody uses in this document yet. At the limit the
 * computer goes on in its last session, where its own log says the clock stopped (`goesOn`); it never begins again at 1.
 */
export function nextSession(of: Omit<Session, "counter">, from: number, seen: { has(id: number): boolean }): Session & { goesOn: boolean } {
  for (let counter = from; counter <= SESSION_MAX; counter++) if (!seen.has(clientIdOf({ ...of, counter }))) return { ...of, counter, goesOn: false };
  return { ...of, counter: SESSION_MAX, goesOn: true };
}

/**
 * The check for the rest of the team: does this update insert under its own session's id only? The counter travels in the change
 * (inside its encrypted content), so the check is one hash; trying counters from 1 up would cost a hash for every start this
 * computer ever made, for every change. It depends on the change alone, so every computer says the same. When not, the
 * record stays but its content is void: it must never reach LiveCopy, where even as a refused change it would take numbers that
 * belong to someone else's typing. The limit on counters keeps anyone from counting up to someone else's id.
 */
export function clientOk(session: Session, update: Uint8Array): boolean {
  if (!Number.isInteger(session.counter) || session.counter < 1 || session.counter > SESSION_MAX) return false;
  let to: Map<number, number>;
  try { to = Y.parseUpdateMeta(update).to; } catch { return false; }
  const id = clientIdOf(session);
  return [...to.keys()].every((client) => client === id);
}

export function isAiId(id: number): boolean { return id <= AI_IDS.max; }

/**
 * What an AI change must not do, judged on the document it was written against: use a person's id, or delete or replace a
 * container (paragraph, row, cell text) it did not make itself. Deleting a container takes along words typed in it meanwhile.
 */
export function aiProblems(before: Y.Doc, change: LiveChange): string[] {
  const { structs, ds } = info(change);
  const out: string[] = [];
  if (structs.some((s) => !isAiId(s.client))) out.push("uses a person's client id");
  ds.clients.forEach((dels, client) => {
    if (isAiId(client)) return;
    const have = before.store.clients.get(client) ?? [];
    for (const d of dels) {
      if (d.clock >= Y.getState(before.store, client)) continue;
      for (let i = Y.findIndexSS(have, d.clock); i < have.length && have[i]!.id.clock < d.clock + d.len; i++) {
        const s = have[i]!;
        if (s instanceof Y.Item && s.content instanceof Y.ContentType) out.push("deletes or replaces a container made by a person");
      }
    }
  });
  return out;
}
