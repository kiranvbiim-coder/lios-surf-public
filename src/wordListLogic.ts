/** Settings that are a list of words, names or folders: what may go in, and why something may not. An item that is not understood is shown as it is and
 *  stays in the list through every other change. */

/** Lists of folders on this computer. */
const FOLDERS = ["workspace.additionalDirectories", "tools.restrictedFolders", "skills.customDirectories"];
/** Lists in which the first counts most. */
const ORDERED = ["cycleOrder", "modelProviderOrder", "compaction.methodOrder", "compaction.idleMethodOrder", "images.urls.backends", "composer.bar", "statusLine.leftSegments", "statusLine.rightSegments", "bash.patterns"];
/** Lists of rules with several fields each: they stay the text they are. */
const RULES = ["toolInterceptor.rules", "bashInterceptor.patterns", "auth.accountPolicies"];

export type ListKind = "folder" | "command" | "word";
/** How a setting of the kind `array` is drawn; `null`: as text. */
export const listKind = (k: string, type: string): ListKind | null => (type !== "array" || RULES.includes(k) ? null : FOLDERS.includes(k) ? "folder" : k === "bash.patterns" ? "command" : "word");
export const isOrdered = (k: string) => ORDERED.includes(k);

/** What the engine does with a command that matches (tools/bash.ts, `BASH_PATTERN_APPROVAL_VALUES`). */
export const ANSWERS: Record<string, string> = { prompt: "Ask me", deny: "Never", allow: "Yes, without asking" };
interface Rule { match: string; approval: string }
const ruleOf = (item: unknown): Rule | null => {
  const r = item as Partial<Rule> | null;
  return r && typeof r === "object" && !Array.isArray(r) && typeof r.match === "string" && typeof r.approval === "string" && r.approval.trim().toLowerCase() in ANSWERS ? { match: r.match, approval: r.approval.trim().toLowerCase() } : null;
};

export interface ListItem { /** What is read. */ text: string; /** Understood here; else it is only kept. */ known: boolean; /** Of a command: what happens with it. */ answer?: string }
export function readItem(kind: ListKind, item: unknown): ListItem {
  if (kind === "command") { const r = ruleOf(item); return r ? { text: r.match, known: true, answer: r.approval } : { text: JSON.stringify(item), known: false }; }
  return typeof item === "string" ? { text: item, known: true } : { text: JSON.stringify(item), known: false };
}

const FULL_PATH = /^(\/|~(\/|$)|[A-Za-z]:[\\/]|\\\\)/;
/** Why `typed` cannot be added to the list; `null` when it can. */
export function whyNot(k: string, kind: ListKind, list: unknown[], typed: string): string | null {
  const word = typed.trim();
  if (!word) return "Write something first.";
  if (list.some((i) => { const r = readItem(kind, i); return r.known && r.text === word; })) return "This is in the list already.";
  if (kind === "folder" && !FULL_PATH.test(word)) return "Write the whole path of the folder, beginning with / or ~, or choose it.";
  if (kind === "command" && /^\*+$/.test(word)) return "This would mean every command. Name the command, for example: git push *";
  if (k === "contextFiles.extra") {
    if (/[\\/]/.test(word) || word === "." || word === "..") return "Only the name of a file, without its folder.";
    if (["agents.md", "claude.md"].includes(word.toLowerCase())) return `${word} is always read. It does not need to stand here.`;
  }
  if (["bash.allowedEnvVars", "eval.envPassthrough.names"].includes(k) && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(word)) return "A name has only letters, figures and _, and does not begin with a figure.";
  return null;
}

/** How strict an answer is; what is not understood counts as not strict. */
const STRICT: Record<string, number> = { allow: 0, prompt: 1, deny: 2 };
/** What is asked before a line moves up or is taken out, where a command could then run that could not before; `null`: nothing to ask. The first line that fits decides. */
export function asksFirst(kind: ListKind, list: unknown[], at: number, what: "up" | "out"): string | null {
  if (kind !== "command") return null;
  const its = readItem(kind, list[at]), above = readItem(kind, list[at - 1]);
  if (what === "out") return its.answer === "deny" ? `"${its.text}" is set to Never. Without this line such a command can run again.` : null;
  if (!its.answer || !above.answer || STRICT[its.answer] >= STRICT[above.answer]) return null;
  return `"${its.text}" (${ANSWERS[its.answer]}) would come before "${above.text}" (${ANSWERS[above.answer]}). A command that fits both then follows the first.`;
}

/** The list with one more. A command begins with the careful answer. */
export const withItem = (kind: ListKind, list: unknown[], typed: string): unknown[] => [...list, kind === "command" ? { match: typed.trim(), approval: "prompt" } : typed.trim()];
export const without = (list: unknown[], at: number): unknown[] => list.filter((_, i) => i !== at);
export const moved = (list: unknown[], at: number): unknown[] => (at < 1 ? list : [...list.slice(0, at - 1), list[at], list[at - 1], ...list.slice(at + 1)]);
/** Another answer for a command; whatever else stands in the rule stays. */
export const answered = (list: unknown[], at: number, approval: string): unknown[] => list.map((item, i) => (i === at ? { ...(item as object), approval } : item));
