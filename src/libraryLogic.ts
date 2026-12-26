import { invoke } from "./host";

/** Mirrors `lios_engine::library_screen`. Plain words only: nothing here names the program underneath. */
export type Badge = "builtIn" | "checked" | "yours" | "outside";
export type LibraryItem = {
  kind: "agent" | "skill";
  name: string;
  description: string;
  domain: string;
  /** The pack it comes in; null for the rest. */
  pack: string | null;
  badge: Badge;
  canChangeFiles: boolean;
  on: boolean;
  covered: boolean;
  waiting: boolean;
  origin: string | null;
  hasScripts: boolean;
  missing: boolean;
};
export type Learned = { name: string; description: string; learnedAt: string | null; projects: string[]; chats: number; /** All it wrote down. */ text: string; /** A key in it is not shown. */ hidden: boolean };
export type PackRow = { id: string; title: string; on: boolean; agents: number; skills: number };
export type LibraryData = { line: string | null; packs: PackRow[]; items: LibraryItem[]; learned: Learned[]; outsideFrom: string; otherApps?: OtherApps | null };
/** Skills in the person's own folder that other apps fill too. `listed`: how many of them the AI may search. */
export type OtherApps = { count: number; listed: number; sources?: { id: string; name: string; count: number; listed: number }[] };
export type Found = { spec: string; description: string; version: string };
export type Added = { names: string[]; hasScripts: boolean };

export const loadLibrary = (projectId: string | null) => invoke<LibraryData>("library_view", { projectId });
export const switchItem = (kind: string, name: string, on: boolean) => invoke<void>("library_switch", { kind, name, on });
export const switchPack = (id: string, on: boolean) => switchItem("pack", id, on);
export const listOtherApps = (list: boolean, source?: string) => invoke<void>("library_list_other_apps", { list, source: source ?? null });
export const forgetLearned = (name: string) => invoke<void>("library_forget", { name });
export const searchOutside = (words: string) => invoke<Found[]>("library_outside_search", { words });
export const addOutside = (spec: string) => invoke<Added>("library_outside_add", { spec });
export const allowOutside = (name: string) => invoke<void>("library_outside_allow", { name });
export const removeOutside = (name: string) => invoke<void>("library_outside_remove", { name });

export const NEXT_CHAT = "This changes from your next chat.";
export const CAN_CHANGE_FILES = "Can change files";
export const NOTHING_FOUND = "Nothing matches.";
export const BADGE_TEXT: Record<Badge, string> = { builtIn: "Built in", checked: "From outside, checked by us", yours: "Yours", outside: "From outside" };
export const BRINGS_SCRIPTS = "Brings scripts";
export const USED_WHEN_NEEDED = "Used when needed";
export const OFF = "Off";

/** The top line: the build's own words, else nothing (a copy with no library says nothing). */
export const topLine = (data: LibraryData): string | null => data.line;

export type Section = { key: string; kind: "agent" | "skill"; heading: string; domains: { domain: string; items: LibraryItem[] }[]; count: number };

const ORDER = (domain: string) => (domain === "Your own" ? 0 : domain === "General" ? 8 : domain === "From outside" ? 9 : 1);

/** Agents, then skills; inside each, the person's own first, then each field of work A to Z, then General, and outside ones last. A search matches a name or a description. */
export function sections(items: LibraryItem[], query: string): Section[] {
  const needle = query.trim().toLowerCase();
  const shown = items.filter((i) => !needle || i.name.toLowerCase().includes(needle) || i.description.toLowerCase().includes(needle));
  return (["agent", "skill"] as const).map((kind) => {
    const mine = shown.filter((i) => i.kind === kind);
    const names = [...new Set(mine.map((i) => i.domain))].sort((a, b) => ORDER(a) - ORDER(b) || a.localeCompare(b));
    return {
      key: kind,
      kind,
      heading: kind === "agent" ? "Agents" : "Skills",
      domains: names.map((domain) => ({ domain, items: mine.filter((i) => i.domain === domain).sort((a, b) => a.name.localeCompare(b.name)) })),
      count: mine.length,
    };
  });
}

/** Which of the person's agents or skills hide one of ours: the explanation shown beside ours. */
export const COVERED_TEXT = "Covered by yours. Yours is the one used.";
export const WAITING_TEXT = "Waiting for your OK. The assistant cannot see it yet.";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "20 December 2026" from the time text the assistant recorded; nothing when it recorded none. */
export function learnedOn(text: string | null): string | null {
  const at = text ? new Date(text) : null;
  return at && !Number.isNaN(at.getTime()) ? `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}` : null;
}

/** "Learned on 20 December 2026 · in ~/Desktop/ledger · from 2 chats" */
export function learnedLine(l: Learned): string {
  const when = learnedOn(l.learnedAt);
  const parts = [when ? `Learned on ${when}` : "Learned earlier"];
  if (l.projects.length) parts.push(`in ${l.projects.slice(0, 2).join(" and ")}${l.projects.length > 2 ? ` and ${l.projects.length - 2} more` : ""}`);
  if (l.chats > 0) parts.push(`from ${l.chats} ${l.chats === 1 ? "chat" : "chats"}`);
  return parts.join(" · ");
}

/** `price-notes` read as words: "Price notes". */
export const plainName = (name: string): string => { const words = name.replace(/[-_.]+/g, " ").trim(); return words ? words[0].toUpperCase() + words.slice(1) : name; };
/** The ways of working that hold every word looked for, in any order. */
export function waysHere(all: Learned[], find: string): Learned[] {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((l) => { const in_ = `${l.name} ${plainName(l.name)} ${l.description} ${l.text}`.toLowerCase(); return words.every((w) => in_.includes(w)); });
}

export const forgetQuestion = (name: string) => `Forget ${name}? The assistant will no longer know it. This cannot be undone.`;

/** The card shown before an outside skill is let in: where it came from and what it can do. */
export function allowCard(item: LibraryItem): string[] {
  const lines = [`${item.name} came from outside: ${item.origin ?? "an outside place"}.`, "It gives the assistant written instructions to follow."];
  lines.push(item.hasScripts ? "It also brings scripts, which the assistant could run on your computer." : "It brings no scripts.");
  lines.push("Until you allow it, the assistant cannot see it.");
  return lines;
}

/** The top note of the "Add from outside" sheet. */
export const outsideIntro = (from: string) => `Skills from outside are looked for at ${from}, so this uses the internet. Each one stays switched off and hidden from the assistant until you read where it came from and allow it.`;

/** "used when needed" or "off" for what comes in a pack; "on" or "off" for the rest, which the assistant is always told about. */
export const switchState = (i: LibraryItem) => (i.on ? (i.pack === null ? "on" : USED_WHEN_NEEDED.toLowerCase()) : OFF.toLowerCase());
export const switchLabel = (i: LibraryItem) => `${i.name} is ${switchState(i)}`;

export const PACKS_NOTE = "The assistant picks from these when a job calls for them. Switch off what you never want used.";
export const PACK_OFF = "Pack off";
export const PACK_OFF_HINT = "Its pack is off. Switching this on brings back only this one.";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "Used when needed · 68 agents, 49 skills", and how many are off when some of a pack that is on were switched off. */
export function packLine(p: PackRow, items: LibraryItem[]): string {
  const total = [p.agents ? plural(p.agents, "agent") : "", p.skills ? plural(p.skills, "skill") : ""].filter(Boolean).join(", ");
  const off = items.filter((i) => i.pack === p.id && !i.on).length;
  return `${p.on ? USED_WHEN_NEEDED : OFF} · ${total}${p.on && off > 0 ? ` · ${off} switched off` : ""}`;
}


/** What the list of the other apps' skills costs, and what the choice made now means. */
export function otherAppsText(o: OtherApps): string[] {
  const n = o.count.toLocaleString("en-US");
  if (o.listed === 0) return [`${n} skills from your other apps wait until you ask for one: type / and its name. New chats start lighter, and the AI does not pick these by itself.`];
  return [`${n} skills from other programs on this computer. The AI is not sent what they say of themselves, only how many there are, and searches them when a job needs one. One you have started yourself by its name is listed.`];
}
