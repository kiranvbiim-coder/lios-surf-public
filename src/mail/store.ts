// The mail account and the one draft, as the window holds them. The app password passes through `connectMail` once and is kept nowhere here.
import { useSyncExternalStore } from "react";
import { invoke } from "../host";
import type { Mail, MailHead } from "./source";

/** A draft as the fields hold it. `by` says whether the person has changed it: then the AI may not put another over it. */
export interface Draft { to: string; cc: string; bcc: string; subject: string; text: string; by: "ai" | "person"; /** Of an answer: the mail it answers and its thread. */ inReplyTo?: string; references?: string[] }
/** What the card shows and the host sends, unchanged. */
export interface Outgoing { to: string[]; cc: string[]; bcc: string[]; subject: string; text: string; inReplyTo?: string; references?: string[] }

export const EMPTY: Draft = { to: "", cc: "", bcc: "", subject: "", text: "", by: "person" };
/** The addresses of one field, as typed with commas, semicolons or spaces between them. The host takes each only if it is one plain address. */
export const receivers = (typed: string) => typed.split(/[,;\s]+/).filter(Boolean);
export const outgoing = (d: Draft): Outgoing => ({ to: receivers(d.to), cc: receivers(d.cc), bcc: receivers(d.bcc), subject: d.subject, text: d.text, ...(d.inReplyTo ? { inReplyTo: d.inReplyTo, references: d.references ?? [] } : {}) });
/** An answer to this mail, in the fields. */
export function replyTo(mail: Mail): Draft {
  const subject = mail.subject.replace(/\s+/g, " ").trim();
  return { ...EMPTY, to: (mail.replyTo ?? mail.from).address, subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`, ...(mail.messageId ? { inReplyTo: mail.messageId, references: mail.references ?? [] } : {}) };
}
/** What the card says beside an address written with other than plain letters, with the name its server really has; null where it is plain. */
export function unusual(address: string): string | null {
  if (!/[^\x21-\x7e]/.test(address)) return null;
  const [name, server = ""] = [address.slice(0, address.lastIndexOf("@")), address.slice(address.lastIndexOf("@") + 1)];
  let real = server;
  try { real = new URL(`http://${server}`).hostname; } catch { /* the host says when it cannot be sent */ }
  return `this address has unusual letters: ${name}@${real}`;
}

/** `address` undefined: not asked yet; null: no account. */
export interface Box { address: string | null | undefined; open: boolean; draft: Draft | null; /** The mail to show first, by its number. */ wanted?: string | null }
let now: Box = { address: undefined, open: false, draft: null };
const hearing = new Set<() => void>();
const set = (next: Partial<Box>) => { now = { ...now, ...next }; for (const hear of hearing) hear(); };
export const mailNow = () => now;
const hear = (h: () => void) => { hearing.add(h); return () => { hearing.delete(h); }; };
export const useMail = () => useSyncExternalStore(hear, mailNow);
export const showMail = (open = true, wanted: string | null = null) => set({ open, wanted });
export const setDraft = (draft: Draft | null) => set({ draft });

/** The AI's draft goes on the screen, unless the person has one of their own there. */
export function aiDraft(draft: Omit<Draft, "by">): void {
  const had = now.draft;
  if (had && had.by === "person" && (had.to + had.cc + had.bcc + had.subject + had.text).trim()) throw new Error("The person has a draft of their own open. Ask them to send or discard it first.");
  set({ draft: { ...draft, by: "ai" }, open: true });
}

export const readMailState = async () => set({ address: (await invoke<{ address: string | null } | null>("mail_state"))?.address ?? null });
export const connectMail = async (address: string, password: string) => set({ address: (await invoke<{ address: string }>("mail_connect", { address, password })).address });
export const removeMail = async () => { await invoke<void>("mail_remove"); set({ address: null, draft: null }); };
export const listMail = (words: string) => invoke<MailHead[]>("mail_list", { words });
export const readMail = (id: string) => invoke<Mail>("mail_read", { id });
export const mailBlocked = () => invoke<string | null>("mail_blocked");
export const sendMail = (from: string, mail: Outgoing) => invoke<void>("mail_send", { from, mail });
