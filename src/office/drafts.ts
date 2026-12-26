import { invoke as raw } from "@tauri-apps/api/core";
import { quiet } from "../failed";
import { invoke } from "../host";

/** Unsaved work of an Office screen, kept aside by the host until it is saved or the person leaves it (office.rs). One JSON value for each open file. */
export interface Draft<T> { name: string; kind: string; title: string; data: T }
let last = 0;
export const newDraftName = (): string => String((last = Math.max(Date.now(), last + 1)));
/** One write or removal at a time for each draft: they share a file, and a removal must not be overtaken by an older write. */
const turns = new Map<string, Promise<unknown>>();
const inTurn = <T>(name: string, run: () => Promise<T>): Promise<T> => { const next = (turns.get(name) ?? Promise.resolve()).then(run, run); turns.set(name, next); return next; };
export const keepDraft = (draft: Draft<unknown>): Promise<void> => { const body = new TextEncoder().encode(JSON.stringify(draft)); return inTurn(draft.name, () => raw<void>("office_draft_write", body, { headers: { "x-office-draft": draft.name } })); };
export const removeDraft = (name: string): Promise<void> => inTurn(name, () => invoke<void>("office_draft_remove", { name }));

/**
 * Keeps unsaved work aside while it changes: call `changed` at every change. A copy is written at the latest two seconds after the first change not yet kept, however
 * long the typing goes on. `what` answers null when everything is saved, and then nothing is written.
 */
export function keepAside(what: () => Draft<unknown> | null, failed: (cause: unknown) => void): { changed: () => void; stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const write = () => {
    timer = null;
    try { const draft = what(); if (draft) void keepDraft(draft).catch(failed); }
    catch (cause) { failed(cause); }
  };
  return { changed: () => { timer ??= setTimeout(write, 2000); }, stop: () => { if (timer !== null) clearTimeout(timer); timer = null; } };
}
export const readDraft = async <T>(name: string): Promise<Draft<T>> => JSON.parse(new TextDecoder().decode(await invoke<ArrayBuffer>("office_draft_read", { name }))) as Draft<T>;
/** All unsaved work, the newest first, for a list such as Home's. A copy that cannot be read is left out. Open one with openOffice({ kind, from: "new", draft: name }). */
export async function listDrafts(): Promise<{ name: string; kind: string; title: string }[]> {
  const out: { name: string; kind: string; title: string }[] = [];
  for (const name of (await invoke<string[]>("office_draft_list")).reverse()) {
    try { const { kind, title } = await readDraft(name); out.push({ name, kind, title }); }
    catch (cause) { quiet("a kept copy that cannot be read is not listed")(cause); }
  }
  return out;
}
/** The newest kept work of one kind of screen, leaving out what is open now. */
export async function findDraft<T>(kind: string, open: string): Promise<Draft<T> | null> {
  for (const name of (await invoke<string[]>("office_draft_list")).reverse()) {
    if (name === open) continue;
    try {
      const draft = JSON.parse(new TextDecoder().decode(await invoke<ArrayBuffer>("office_draft_read", { name }))) as Draft<T>;
      if (draft.kind === kind) return draft;
    } catch (cause) { quiet("one kept copy that cannot be read does not hide the older ones")(cause); }
  }
  return null;
}
export const toBase64 = (bytes: Uint8Array): string => { let text = ""; for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(text); };
export const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
