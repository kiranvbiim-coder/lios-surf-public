import type { ModelChoice, SettingDef } from "../ipc";
import { idOf, parts, providerName } from "../fallbackLogic";
import { SERVICES } from "./pictureServices";

/** What the simple screens of src/settings read and write. One rule holds for all of them: what is not understood here is shown and stays in the setting through every change. */

export type Settings = Record<string, unknown>;
export type Defs = Record<string, SettingDef>;
type Rec = Record<string, unknown>;

export const NOT_UNDERSTOOD = "Something this page does not understand is saved here, so nothing was changed. You can look at it under All settings.";
export const ONE_STAYS = "One has to stay in the list.";

const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
/** The same value, whatever the order of the names in it. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isRec(a) || !isRec(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}
/** What is saved for `next`: `null`, which takes the setting away, when it is what holds without it. */
export const settled = (next: unknown, byDefault: unknown): unknown => (next === undefined || same(next, byDefault) ? null : next);

/** The list in force. Something else in its place is not written over. */
export function asList(raw: unknown, byDefault: unknown): unknown[] {
  const v = raw ?? byDefault ?? [];
  if (!Array.isArray(v)) throw new Error(NOT_UNDERSTOOD);
  return v;
}
export function asRecord(raw: unknown): Rec {
  if (raw === undefined || raw === null) return {};
  if (!isRec(raw)) throw new Error(NOT_UNDERSTOOD);
  return raw;
}
/** For the eye only, where a wrong value must not stop the page. */
export const listShown = (raw: unknown, byDefault: unknown): unknown[] => { const v = raw ?? byDefault; return Array.isArray(v) ? v : []; };
export const recordShown = (raw: unknown): Rec => (isRec(raw) ? raw : {});

/** One entry of a record changed; `undefined` takes it out. */
export function withEntry(raw: unknown, name: string, value: unknown): Rec {
  const { [name]: _, ...others } = asRecord(raw);
  return value === undefined ? others : { ...asRecord(raw), [name]: value };
}

// ---- Lists

/** `item` in the list or out of it; a new one goes to the end. */
export function ticked(raw: unknown, byDefault: unknown, item: string, on: boolean, least = 0): unknown[] {
  const list = asList(raw, byDefault);
  if (on) return list.includes(item) ? list : [...list, item];
  const left = list.filter((x) => x !== item);
  if (left.length < least) throw new Error(ONE_STAYS);
  return left;
}
/** `item` one place up (-1) or down (1). It is found by what it is, not by where it stood when the button was drawn. */
export function stepped(raw: unknown, byDefault: unknown, item: unknown, by: -1 | 1): unknown[] {
  const list = asList(raw, byDefault), at = list.findIndex((x) => same(x, item)), to = at + by;
  if (at < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[at], next[to]] = [next[to], next[at]];
  return next;
}

const SCOPES = ["path", "paths", "pathPrefix", "pathPrefixes"];
/** An entry of a list as it is read by a person: a name we have words for, or what stands there. */
export function entryText(entry: unknown): string {
  if (typeof entry === "string") return entry;
  if (isRec(entry)) {
    const flat = (v: unknown) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string") as string[];
    const where = SCOPES.flatMap((k) => flat(entry[k])), what = Object.entries(entry).filter(([k]) => !SCOPES.includes(k)).flatMap(([, v]) => flat(v));
    if (where.length > 0) return `Only in ${where.join(", ")}${what.length > 0 ? `: ${what.join(", ")}` : ""}`;
  }
  return JSON.stringify(entry);
}

// ---- What each tool may do (tools.approval)

/** The tools of the AI, by what they are for: [its own name, what it does]. Names from tools/builtin-names.ts of the pinned program. */
export const TOOLS: [group: string, tools: [string, string][]][] = [
  ["Files", [["read", "Read files and pages"], ["write", "Write new files"], ["edit", "Change files"], ["glob", "Find files by name"], ["grep", "Search in files"], ["find", "Find code by what it does"], ["ast_grep", "Search code by its form"], ["ast_edit", "Change code by its form"], ["checkpoint", "Mark a point to go back to"], ["rewind", "Go back to a marked point"]]],
  ["Programs", [["bash", "Run commands"], ["eval", "Run small programs it writes"], ["debug", "Look into a running program"], ["lsp", "Ask the code checkers"], ["security_scan", "Look for security holes"]]],
  ["Web and services", [["web_search", "Search the web"], ["github", "Use GitHub"], ["gitlab", "Use GitLab"]]],
  ["How it works", [["task", "Start helpers"], ["wait", "Wait for running work"], ["todo", "Keep a list of tasks"], ["ask", "Ask you questions"], ["context_notes", "Keep notes on a long chat"], ["new_context", "Go on with an emptied chat"]]],
  ["Memory", [["retain", "Remember something"], ["recall", "Look up what it remembers"], ["reflect", "Think over what it remembers"], ["memory_edit", "Change what it remembers"], ["learn", "Keep a lesson for later"], ["manage_skill", "Write its own skills"]]],
];
const KNOWN_TOOLS = new Set(TOOLS.flatMap(([, tools]) => tools.map(([id]) => id)));
/** Tools that are not ours to name: those of the open chat, and those a rule was saved for. */
export const otherTools = (rules: Rec, ofChat: string[]): string[] => [...new Set([...Object.keys(rules), ...ofChat])].filter((t) => !KNOWN_TOOLS.has(t)).sort((a, b) => a.localeCompare(b));

export type Rule = "" | "prompt" | "deny" | "allow" | "odd";
export function ruleOf(rules: Rec, tool: string): Rule {
  if (!Object.hasOwn(rules, tool)) return "";
  const v = rules[tool], word = typeof v === "string" ? v.trim().toLowerCase() : "";
  return word === "prompt" || word === "deny" || word === "allow" ? word : "odd";
}
/** The answers there are. "Yes, without asking" stands only where it was set already: it is never offered. */
export const ruleChoices = (now: Rule): { id: string; label: string }[] => [
  { id: "", label: "Follow the general choice" }, { id: "prompt", label: "Always ask" }, { id: "deny", label: "Never" },
  ...(now === "allow" ? [{ id: "allow", label: "Yes, without asking" }] : now === "odd" ? [{ id: "odd", label: "Not understood here" }] : []),
];
export function withRule(raw: unknown, tool: string, rule: string): Rec {
  if (rule !== "" && rule !== "prompt" && rule !== "deny") throw new Error(NOT_UNDERSTOOD); // a yes without asking is never written
  return withEntry(raw, tool, rule === "" ? undefined : rule);
}

// ---- Helpers (task.agentAdvisor, task.agentPrewalk)

/** What is saved for a helper's second opinion or its handing over: "" nothing, "on", "off", or the model by name. */
export function wayOf(rec: Rec, helper: string): string {
  const v = rec[helper];
  if (typeof v !== "string") return v === undefined || v === null ? "" : JSON.stringify(v);
  const word = v.trim().toLowerCase();
  return word === "true" ? "on" : word === "false" ? "off" : word === "on" || word === "off" ? word : v.trim();
}
/** The model a helper has of its own; several in a row are told as they stand. */
export const modelOf = (rec: Rec, helper: string): string => { const v = rec[helper]; return typeof v === "string" ? v : v === undefined || v === null ? "" : JSON.stringify(v); };
export const helperNames = (found: string[], ...saved: (Rec | unknown[])[]): string[] =>
  [...new Set([...found, ...saved.flatMap((s) => (Array.isArray(s) ? s.filter((x): x is string => typeof x === "string") : Object.keys(s)))])].sort((a, b) => a.localeCompare(b));

// ---- Providers and models

/** All providers one can say something about: of the models there are, and those that are named in a setting. */
export const providersOf = (models: ModelChoice[], ...saved: unknown[][]): string[] =>
  [...new Set([...models.map((m) => m.provider), ...saved.flat().filter((x): x is string => typeof x === "string")])].sort((a, b) => providerName(a).localeCompare(providerName(b)));
/** Whether the list names this model, with or without how long it thinks. */
export const namesModel = (list: unknown[], id: string): boolean => list.some((x) => typeof x === "string" && parts(x).model === id);
export function modelTicked(raw: unknown, id: string, on: boolean): unknown[] {
  const list = asList(raw, []);
  if (on) return namesModel(list, id) ? list : [...list, id];
  return list.filter((x) => !(typeof x === "string" && parts(x).model === id));
}
/** What stands in the list and is no single model of theirs: a whole group, a job, one that is gone, or something for one folder only. */
export const besideModels = (list: unknown[], models: ModelChoice[]): unknown[] => list.filter((x) => typeof x !== "string" || !models.some((m) => idOf(m) === parts(x).model));

// ---- Speed and price (tier.*, task.agentServiceTierOverrides)

const SPEEDS: [string, string][] = [["none", "Normal"], ["priority", "Fast (costs more)"], ["flex", "Cheap (slower)"]];
/** The speeds one can choose; `first`: what holds when nothing is chosen, where that is not Normal. A speed that was set elsewhere is shown too. */
export function speedChoices(options: string[], now: string, first?: { id: string; label: string }): { id: string; label: string }[] {
  const known = [...(first ? [first] : []), ...SPEEDS.filter(([id]) => options.includes(id)).map(([id, label]) => ({ id, label }))];
  return known.some((c) => c.id === now) ? known : [...known, { id: now, label: `Set to “${now}”` }];
}

// ---- Shortening (compaction.*)

/** The ways to shorten a chat: [its name, a plain name, what it does, whether it can work after a break here]. session/compaction/registry.ts of the pinned program. */
export const WAYS: [string, string, string, boolean][] = [
  ["remote", "The provider shortens it", "Only where the provider can do it.", false],
  ["snapcompact", "Old parts become pictures", "The AI reads them back. Only for a model that sees pictures.", true],
  ["handoff", "A handover is written", "As for a colleague who takes over.", false],
  ["spotlight", "Keep what fits your question", "The rest is cut step by step.", true],
  ["shake", "Cut long results of steps", "No AI is asked for it.", true],
  ["smolscan", "The fast model marks what counts", "What it marks stays word for word.", true],
  ["soft", "A summary", "Written by a model.", false],
];
export const wayName = (id: unknown): string | null => WAYS.find((w) => w[0] === id)?.[1] ?? null;

/** What is saved for one model: a share of what it can hold, or something else that is told in words. */
export function limitOf(value: unknown): { percent: number } | { words: string } {
  const text = typeof value === "string" ? value.trim() : "", share = /^(\d+(?:\.\d+)?)%$/.exec(text), fixed = /^f(\d+)$/i.exec(text);
  if (share && Number(share[1]) > 0 && Number(share[1]) <= 100) return { percent: Number(share[1]) };
  const count = fixed ? Number(fixed[1]) : typeof value === "number" && value > 0 ? value : null;
  if (count !== null) return { words: `${fixed ? "at" : "as if it held"} ${count.toLocaleString("en-US")} tokens` };
  return { words: "not understood here" };
}
/** A typed share as it is saved; `null`: it cannot be one. */
export function percentTyped(typed: string): string | null {
  const text = typed.trim().replace(/\s*%$/, ""), n = Number(text);
  return /^\d+(\.\d+)?$/.test(text) && n >= 1 && n <= 99 ? `${n}%` : null;
}

// ---- Pictures as links (images.urls.*)

export const serviceName = (id: string): string => SERVICES[id]?.[0] ?? id;
/** One thing a service is told; `undefined` or what holds without it takes it out, and an emptied service goes too. */
export function withTold(raw: unknown, service: string, name: string, value: unknown): Rec {
  const byDefault = SERVICES[service]?.[1].find((t) => t[0] === name)?.[4] ?? null;
  const next = withEntry(asRecord(raw)[service], name, value === "" || value === undefined || same(value, byDefault) ? undefined : value);
  return withEntry(raw, service, Object.keys(next).length > 0 ? next : undefined);
}
/** A typed value in the form the service needs; `undefined`: it is none. */
export const toldValue = (kind: string, typed: string): string | number | undefined => { const t = typed.trim(); return kind !== "number" ? t : t === "" ? "" : Number.isFinite(Number(t)) ? Number(t) : undefined; };
/** A few that work without the key they can take. */
const KEY_NOT_NEEDED = ["vgyme", "catbox", "plik", "pinggy", "bore"];
/** The services that are offered: those that need no key. The engine keeps such a key only in its plain settings file, so this app does not take one. */
export const offered = (): string[] => Object.entries(SERVICES).filter(([id, [, , keys]]) => keys.length === 0 || KEY_NOT_NEEDED.includes(id)).map(([id]) => id);
/** For which services a key was saved some other way; `null`: none is saved. Nothing else of it is known here. */
export function keyOwners(raw: unknown): string[] | null {
  if (raw === undefined || raw === null || same(raw, {})) return null;
  const names = recordShown(raw).names;
  return Array.isArray(names) ? names.filter((n): n is string => typeof n === "string") : [];
}
export const HIDDEN = "Set (hidden)";
