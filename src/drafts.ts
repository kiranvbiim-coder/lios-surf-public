import type { Attachment } from "./ipc";

/** What was typed and not sent, one text for each chat and one for a workspace's new chat. Kept in the window's own storage, like the sent messages; the support file
 *  reads neither. */
const KEY = "lios.drafts.v1";
const MOST = 60;
/** All kept texts together, in characters. */
const ROOM = 400_000;

export const newChatDraft = (projectId: string | null) => `new:${projectId ?? ""}`;

/** The chat the message box writes for. One with nothing said in it yet is still the new chat, also while its engine starts. */
export function draftOf({ phase, opening, sessionId, said, projectId }: { phase: string; opening: string | null; sessionId: string | null; said: boolean; projectId: string | null }): string {
  if (phase === "starting") return opening ?? newChatDraft(projectId);
  return sessionId && said ? sessionId : newChatDraft(projectId);
}

/** Typed but not written down yet, by chat. */
const typed = new Map<string, string>();
/** Sent, but not yet taken by the engine: kept in the storage as if it still stood in the box, so closing the app in that moment loses nothing. */
const sent = new Map<string, string>();
/** Pictures added and not sent, by chat. Only as long as the window is open: they are too big for its storage. */
const pictures = new Map<string, Attachment[]>();
export const picturesOf = (chat: string): Attachment[] => pictures.get(chat) ?? [];
export function keepPictures(chat: string, list: Attachment[]): void { if (list.length) pictures.set(chat, list); else pictures.delete(chat); for (const tell of pictureHearers) tell(chat, list); }
const pictureHearers = new Set<(chat: string, list: Attachment[]) => void>();
/** Hears each change of a box's pictures, until the answer of this is called. */
export function onPictures(tell: (chat: string, list: Attachment[]) => void): () => void { pictureHearers.add(tell); return () => void pictureHearers.delete(tell); }
/** A new chat got its own id: its pictures go along with its words (`turnedTo`). */
export function movePictures(from: string, to: string): void {
  const list = picturesOf(from);
  if (from !== to && list.length) { keepPictures(to, [...picturesOf(to), ...list]); keepPictures(from, []); }
}
const listeners = new Set<(chat: string, text: string) => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
const join = (above: string, below: string) => (above && below ? `${above.replace(/\n+$/, "")}\n\n${below}` : above || below);

function all(): Record<string, string> {
  try { const kept = JSON.parse(localStorage.getItem(KEY) ?? "{}"); return kept && typeof kept === "object" ? kept : {}; } catch { return {}; }
}

export function loadDraft(chat: string): string {
  const text = typed.get(chat) ?? all()[chat];
  return typeof text === "string" ? text : "";
}

/** Remembers what stands in a box. It is written down a moment after the last key, and at once by `flushDrafts`. An empty text is forgotten. */
export function saveDraft(chat: string, text: string): void {
  if (loadDraft(chat) === text && !sent.has(chat)) return;
  typed.set(chat, text);
  clearTimeout(timer);
  timer = setTimeout(flushDrafts, 300);
}

/** Writes down everything typed since the last time: when the box is left, another chat is opened, or the window closes. Keeps the newest texts that fit. */
export function flushDrafts(): void {
  clearTimeout(timer);
  if (typed.size === 0) return;
  const now = all();
  for (const [chat, text] of typed) {
    const { [chat]: was, ...others } = now;
    const whole = join(sent.get(chat) ?? "", text);
    if (was === whole) continue;
    delete now[chat];
    if (whole) Object.assign(now, Object.fromEntries([...Object.entries(others), [chat, whole]]));
  }
  // What was sent but not taken is typed text again only through the storage, after a crash; here the box is empty.
  for (const chat of [...typed.keys()]) if (!sent.has(chat)) typed.delete(chat);
  const entries = Object.entries(now);
  let room = ROOM;
  const cut = [...entries].reverse().slice(0, MOST).findIndex(([, t]) => (room -= t.length) < 0);
  put(Object.fromEntries(entries.slice(cut < 0 ? -MOST : entries.length - cut)));
}

/** A message left the box. Its words stay written down until `taken`. */
export function holdSent(chat: string, text: string): void {
  sent.set(chat, text); typed.set(chat, ""); flushDrafts();
}

/** The engine has the message. */
export function taken(chat: string): void {
  if (!sent.delete(chat)) return;
  typed.set(chat, typed.get(chat) ?? ""); flushDrafts();
}

/** Puts words back into a chat's box, below what stands there now, also while that box is on the screen. Its pictures come with it. */
export function giveBack(chat: string, text: string, from = chat, withPictures: Attachment[] = []): void {
  if (withPictures.length) keepPictures(chat, [...picturesOf(chat), ...withPictures]);
  const inBox = from === chat && sent.has(chat) ? typed.get(chat) ?? "" : loadDraft(chat);
  sent.delete(from);
  if (from !== chat) typed.set(from, typed.get(from) ?? "");
  const whole = join(inBox, text);
  typed.set(chat, whole); flushDrafts();
  for (const tell of listeners) tell(chat, whole);
}

/** Words that were refused are in the box again, with the cursor on a new line behind them: what is typed next never sticks to them. */
export const refused = (chat: string, text: string, from = chat, withPictures: Attachment[] = []): void => giveBack(chat, `${text}\n`, from, withPictures);

/** Takes what stands in a box, to send it: the box on the screen empties with it. */
export function takeOut(chat: string): { text: string; pictures: Attachment[] } {
  const took = { text: loadDraft(chat).trim(), pictures: picturesOf(chat) };
  typed.set(chat, ""); flushDrafts(); keepPictures(chat, []);
  for (const tell of listeners) tell(chat, "");
  return took;
}

/** The engine's answer when no AI is chosen yet: not a fault to show, but a choice to make. */
export const noAi = (error: unknown): boolean => String(error).includes("choose a model in Settings first");

export function onGivenBack(tell: (chat: string, text: string) => void): () => void { listeners.add(tell); return () => { listeners.delete(tell); }; }

/** A chat was deleted, or a workspace was taken off the list. */
export function forgetDrafts(chats: string[]): void {
  for (const chat of chats) { typed.delete(chat); sent.delete(chat); pictures.delete(chat); }
  put(Object.fromEntries(Object.entries(all()).filter(([chat]) => !chats.includes(chat))));
}

/** A full or missing storage loses the copy, never what is being typed. */
function put(drafts: Record<string, string>): void {
  try { localStorage.setItem(KEY, JSON.stringify(drafts)); } catch { /* see above */ }
}

if (typeof window !== "undefined" && "addEventListener" in window) window.addEventListener("pagehide", flushDrafts);

/** The box's words when it turns to another chat. A new chat gets its own id with its first message: what was typed in that moment goes with it. */
export function turnedTo(words: { chat: string; text: string }, chat: string, bornFrom: string | null): { chat: string; text: string } {
  if (words.chat === chat) return words;
  return { chat, text: join(loadDraft(chat), words.chat === bornFrom ? words.text : "") };
}

/** A message written before its chat was open. `start` is the start it was written for: it is sent there or nowhere. `draft` is the box it came from
 *  and goes back to, whatever workspace is open by then. */
export interface Waiting { text: string; start: number; draft: string }

/** A command is for the box, which knows commands once the chat is open. */
export const isCommand = (text: string): boolean => /^\s*[/!$]/.test(text);

/** What to do with it once a chat is open, has failed to open or was closed. A command goes into the box; so does the text of a start that came to nothing. */
export function dueMessage(waiting: Waiting, start: number, phase: string): "wait" | "send" | "box" | "keep" {
  if (waiting.start !== start) return "keep";
  if (phase !== "ready") return phase === "failed" || phase === "idle" ? "box" : "wait";
  return isCommand(waiting.text) ? "box" : "send";
}
