import type { Turn } from "../chatState";
import type { Source } from "../ipc";
import { argsOf, type StepTool } from "../steps";
import { isAddress, resultFileRefs, writtenFile } from "../stepFilesLogic";
import { uniqueSources } from "../Sources";

export interface ChangedFile { path: string; steps: (StepTool & { callId?: string })[] }
export interface Done { /** How many requests were answered: a new number is a new result. */ run: number; asked: string; stopped: boolean; /** Written or changed by a step of the AI: the same files the Files button counts. */ made: string[]; /** Only named by what a command gave back; whether it made them nobody knows. */ named: string[]; read: string[]; sources: Source[] }

/** Paths of one file are written in one way: inside the folder, relative to it. */
export function inFolder(path: string, folder: string | null): string {
  const p = path.replace(/^\.\//, "");
  return folder && p.startsWith(`${folder}/`) ? p.slice(folder.length + 1) : p;
}
const add = (list: string[], path: string) => { if (!list.includes(path)) list.push(path); };

/** The files the AI wrote or edited in this chat, the newest change first, each with the steps that made it. */
export function changedFiles(turns: Turn[], folder: string | null): ChangedFile[] {
  const files = new Map<string, ChangedFile>();
  for (const { tool } of turns) {
    const raw = tool && writtenFile(tool);
    if (!raw) continue;
    const path = inFolder(raw, folder), file = files.get(path) ?? { path, steps: [] };
    file.steps.push(tool);
    files.delete(path); files.set(path, file);
  }
  return [...files.values()].reverse();
}

/** Commands that only look. What they name was there before, so it is no work of the AI. */
const LOOKS = /^(ls|cat|head|tail|find|grep|rg|fd|stat|file|wc|du|df|tree|pwd|echo|cd|sort|uniq|which|date|open|less|diff|test|true)$/;
const madeBy = (tool: StepTool): string[] => {
  const command = argsOf(tool).command;
  return typeof command === "string" && !command.includes(">") && command.split(/&&|\|\||[;|\n]/).every((part) => LOOKS.test(part.trim().split(/\s+/)[0] || "true")) ? [] : resultFileRefs(tool);
};

/** What the last answered request came to: the files it left, and what it was based on. Only what the steps themselves say, nothing is guessed. */
export function lastDone(turns: Turn[], folder: string | null): Done | null {
  const asked = turns.filter((t) => t.role === "user" && !t.queued);
  const last = asked.length ? turns.lastIndexOf(asked[asked.length - 1]) : -1;
  const after = turns.slice(last + 1);
  if (last < 0 || !after.some((t) => t.role === "assistant" || t.role === "tool")) return null;
  const made = changedFiles(after, folder).map((f) => f.path).reverse(), named: string[] = [], read: string[] = [];
  const sources: Source[] = [];
  for (const { tool } of after) {
    if (!tool || tool.state !== "done") continue;
    for (const path of madeBy(tool)) { const p = inFolder(path, folder); if (!made.includes(p)) add(named, p); }
    const path = argsOf(tool).path;
    if (tool.name === "read" && typeof path === "string" && path.trim() && !isAddress(path.trim())) add(read, inFolder(path.trim().replace(/:[\d,\-+]+$/, ""), folder));
    sources.push(...(tool.sources ?? []));
  }
  return { run: asked.length, asked: turns[last].text, stopped: after.some((t) => t.unfinished), made, named, read: read.filter((p) => !made.includes(p)), sources: uniqueSources(sources) };
}

export const DOING: Record<string, string> = { read: "Reading", write: "Writing", edit: "Changing", ast_edit: "Changing", grep: "Searching in the files", glob: "Looking for files", web_search: "Searching the web", bash: "Running a command", python: "Working something out", eval: "Working something out", browser: "Using a web page", task: "Giving work to a helper" };
/** What the AI does right now, in words for a person. Null: the step has no words of its own (the caller says what the engine says). */
export function doingNow(turns: Turn[]): string | null {
  const tool = turns.filter((t) => t.tool?.state === "running").at(-1)?.tool;
  const words = tool && DOING[tool.name];
  if (!words) return null;
  const path = argsOf(tool).path;
  return /^(Reading|Writing|Changing)$/.test(words) ? (typeof path === "string" && path ? `${words} ${path.slice(path.lastIndexOf("/") + 1)}` : `${words} a file`) : words;
}

/** Three things to ask about the files that are really there: a table, a text, and the folder itself. */
export function thingsToTry(names: string[]): { icon: "table" | "file" | "folder" | "pencil"; text: string }[] {
  const table = names.find((n) => /\.(xlsx?|csv|numbers|ods)$/i.test(n)), text = names.find((n) => /\.(pdf|docx?|md|txt|pages|odt)$/i.test(n));
  return [
    ...(table ? [{ icon: "table" as const, text: `Find the most important figures in ${table}` }] : []),
    ...(text ? [{ icon: "file" as const, text: `Summarise ${text}` }] : []),
    ...(names.length ? [{ icon: "folder" as const, text: "Tell me what is in this folder" }] : []),
    { icon: "pencil" as const, text: "Write a short letter and save it here" },
    { icon: "table" as const, text: "Plan my week as a table" },
    { icon: "file" as const, text: "Explain what you can do for me here" },
  ].slice(0, 3);
}

/** The text the AI wrote last in this chat, to be read as a page. */
export const writtenText = (files: ChangedFile[]): string | null => files.find((f) => /\.(md|markdown|txt)$/i.test(f.path) && f.steps.some((s) => s.state === "done"))?.path ?? null;

/** "just now", "12 min ago", "3 h ago", then the day. */
export function ago(seconds: number, now: number): string {
  const s = Math.max(0, now - seconds);
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(seconds * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export interface ChangedLine { kind?: "added" | "removed"; text: string }
/** What a write or an edit does to a file, line by line, out of what the step itself holds: the engine's own comparison when it is there, else the call.
 *  Null when the call cannot be read that way. */
export function linesOf(tool: StepTool): ChangedLine[] | null {
  const details = tool.view?.result?.details as { diff?: unknown } | undefined;
  if (typeof details?.diff === "string" && details.diff.trim()) return signed(details.diff);
  const args = argsOf(tool), out: ChangedLine[] = [];
  const pair = (old: string, next: string) => {
    const a = old ? old.replace(/\n$/, "").split("\n") : [], b = next ? next.replace(/\n$/, "").split("\n") : [];
    let head = 0, tail = 0;
    while (head < Math.min(a.length, b.length) && a[head] === b[head]) head++;
    while (tail < Math.min(a.length, b.length) - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
    out.push(...a.slice(Math.max(0, head - 1), head).map((text) => ({ text })), ...a.slice(head, a.length - tail).map((text) => ({ kind: "removed" as const, text })), ...b.slice(head, b.length - tail).map((text) => ({ kind: "added" as const, text })), ...a.slice(a.length - tail).slice(0, 1).map((text) => ({ text })));
  };
  if (Array.isArray(args.edits)) for (const e of args.edits as Record<string, unknown>[]) { const old = e.old_text ?? e.oldText ?? e.old_string, next = e.new_text ?? e.newText ?? e.new_string; if (typeof old === "string" && typeof next === "string") pair(old, next); }
  if (!out.length && typeof args.input === "string") {
    const parts = args.input.split(/^@@\u200b?:(open|find|repn?|after|before)[^\n]*\n?/m);
    let find = "";
    for (let i = 1; i < parts.length; i += 2) {
      if (parts[i] === "find") find = parts[i + 1];
      else if (parts[i].startsWith("rep")) pair(find, parts[i + 1]);
      else if (parts[i] === "after" || parts[i] === "before") pair("", parts[i + 1]);
    }
    if (!out.length && /^[+-]/m.test(args.input)) out.push(...signed(args.input).filter((l) => l.kind));
  }
  if (!out.length && typeof args.content === "string") pair("", args.content);
  return out.length ? out : null;
}
/** Lines with a sign before them. The engine writes the number of the line after the sign: "-5|old". */
const signed = (text: string): ChangedLine[] => text.replace(/\n$/, "").split("\n").filter((l) => !/^(@@|---|\+\+\+)/.test(l)).map((l) => ({ kind: l[0] === "+" ? "added" : l[0] === "-" ? "removed" : undefined, text: l.replace(/^[+\- ]?(\d+\|)?/, "") }));

/** The text of a file while the AI is still writing the call that will make it: what of it has come so far. */
export function draftText(draft: string | null | undefined): string | null {
  const m = draft && /"(?:content|text)"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(draft);
  if (!m) return null;
  try { return JSON.parse(`"${m[1].replace(/\\(u[0-9a-fA-F]{0,3})?$/, "")}"`) as string; } catch { return null; /* not whole yet: the next piece brings it */ }
}
/** The page the AI is writing right now, before the file is there. */
export function beingWritten(turns: Turn[]): { path: string | null; text: string } | null {
  const tool = turns.filter((t) => t.tool?.state === "running" && t.tool.name === "write").at(-1)?.tool;
  if (!tool) return null;
  const args = argsOf(tool), text = typeof args.content === "string" ? args.content : draftText(tool.draft);
  return text ? { path: typeof args.path === "string" ? args.path : /"path"\s*:\s*"([^"]+)"/.exec(tool.draft ?? "")?.[1] ?? null, text } : null;
}

const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
export const inWords = (n: number): string => NUMBERS[n] ?? String(n);
/** Forty letters at most, whole words where that is possible. */
export function short(title: string, most = 40): string {
  const line = title.trim().split("\n")[0];
  if (line.length <= most) return line;
  const cut = line.slice(0, most - 1), space = cut.lastIndexOf(" ");
  return `${(space > most / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}…`;
}

/** The file worth showing at the end of a piece of work: made in it, not only changed, and long enough to be a thing. Null: the line in the chat is enough. */
export function thingMade(turns: Turn[], folder: string | null): string | null {
  const last = turns.map((t) => t.role === "user" && !t.queued).lastIndexOf(true);
  let found: string | null = null;
  for (const { tool } of turns.slice(last + 1)) {
    if (tool?.state !== "done") continue;
    const path = writtenFile(tool), content = argsOf(tool).content;
    if (tool.name === "write" && path && typeof content === "string" && content.length >= 200 && /\.(md|markdown|txt|docx?|html?)$/i.test(path)) found = inFolder(path, folder);
    else found = madeBy(tool).filter((p) => /\.(pdf|docx?|pptx?|xlsx?|html?|png|jpe?g)$/i.test(p)).map((p) => inFolder(p, folder)).at(-1) ?? found;
  }
  return found;
}

/** A table that is only now being written, so that it is drawn as a table from its first word: the line under its head is given before it has come. */
export function tableNow(text: string): string {
  const lines = text.split("\n"); let at = lines.length;
  while (at > 0 && /^\s*\|/.test(lines[at - 1])) at--;
  const rows = lines.length - at;
  if (rows < 1 || rows > 2 || (rows === 2 && !/^[\s|:-]*$/.test(lines[at + 1]))) return text;
  const cells = lines[at].trim().replace(/^\||\|$/g, "").split("|").length, given = rows === 2 ? lines[at + 1].match(/:?-+:?/g) ?? [] : [];
  return [...lines.slice(0, at), lines[at], `|${Array.from({ length: cells }, (_, i) => given[i] ?? "---").join("|")}|`].join("\n");
}

/** The text so far as it can be read: marks that have only half arrived are closed or left out, so nobody sees a raw `**` or half a link. Only the last part can be unfinished. */
export function readableNow(text: string): string {
  const fences = text.match(/^ {0,3}(```|~~~)/gm)?.length ?? 0;
  if (fences % 2 === 1) return text.replace(/\n {0,3}[`~]{1,2}$/, "\n"); // inside a program every sign is meant
  const cut = Math.max(text.lastIndexOf("\n\n") + 2, 0), start = text.lastIndexOf("\n\n") < 0 ? 0 : cut, done = text.slice(0, start);
  let now = text.slice(start);
  // A last line that is nothing but the sign of what it will be.
  now = now.replace(/(^|\n)[ \t]*(?:#{1,6}|[-*+]|\d{1,9}[.)]?|>|[-=_*]{1,}|[`~]{1,2}|\|)[ \t]*$/, "$1");
  now = now.replace(/(^|\n)([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+)(?:\[[ xX]?\]?|[*_`~]+)$/, "$1");
  now = now.replace(/<[a-zA-Z/!][^<>\n]*$/, "").replace(/\\$/, "");
  now = now.replace(/((?:^|\n)[ \t]*\|[^\n]*)\n$/, "$1"); // a row whose line has just ended is still the last one
  // Links and pictures: until the address is whole only their words are shown.
  now = now.replace(/!\[[^\]\n]*(?:\](?:\([^)\n]*)?)?$/, "").replace(/\[([^\]\n]*)\]\([^)\n]*$/, "$1").replace(/\[([^\]\n]*)\]?$/, "$1").replace(/!$/, "");
  // Code, then bold, italic and struck out: what is open is closed at the end, what has no words yet is left out.
  const open: string[] = []; let code = "";
  for (const m of now.matchAll(/`+|\*\*|__|~~|\*|_/g)) {
    const sign = m[0], before = now[m.index - 1] ?? " ", after = now[m.index + sign.length] ?? "";
    if (sign[0] === "`") { if (!code) code = sign; else if (code === sign) code = ""; continue; }
    if (code || before === "\\" || (sign[0] === "_" && /\w/.test(before) && /\w/.test(after))) continue;
    if (open.includes(sign) && !/\s/.test(before)) open.splice(open.lastIndexOf(sign)); else if (after !== "" ? !/\s/.test(after) : true) open.push(sign);
  }
  if (code && now.endsWith(code)) { now = now.slice(0, -code.length); code = ""; }
  if (code) return done + now + code + closers(open);
  // The first half of a sign that closes: "bold*".
  if (open.at(-1) === "~~" && /[^~]~$/.test(now)) now = now.slice(0, -1);
  for (const last = () => open.at(-1); last() && now.endsWith(last()!); ) { now = now.slice(0, -last()!.length); open.pop(); }
  return done + (open.length ? now.trimEnd() : now) + closers(open);
}
const closers = (open: string[]) => [...open].reverse().join("");
