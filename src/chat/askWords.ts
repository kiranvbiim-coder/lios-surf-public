import { brand } from "../brand";
import type { Dialog } from "../ipc";
import { pressWords } from "../screens/pressWords";
import { linesOf } from "../shell/workDone";
import { argsOf, plainTool, type StepTool } from "../steps";

/** Right after the card appears a yes is ignored for this long (the engine's own dialog does the same), so a press meant for something else cannot approve. */

type Approval = Extract<Dialog, { type: "approval" }>;
/** What the question is about. The call itself says it; without it the engine's prompt does. The prompt also carries a reason in the AI's own words, which could hold a line that looks like
 *  the real one: where a label stands twice nobody can tell them apart, so nothing is picked out (`unclear`) and the whole prompt is shown. */
function subjectOf(d: Approval, tool?: StepTool): { path?: string; gone?: string; moved?: string; command?: string; unclear?: true } {
  const lines = d.detail.trimEnd().split("\n").slice(1), body = lines.findIndex((l) => /^(?:Command|Code|Input|Content|Arguments):/.test(l)), head = body < 0 ? lines : lines.slice(0, body);
  const all = (label: RegExp, of = head) => of.flatMap((l) => label.exec(l)?.[1].trim() || []), a = tool?.view?.argsCut?.length ? {} : tool ? argsOf(tool) : {};
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
  const command = text(a.command) ?? text(a.code), path = text(a.path), gone = all(/^Delete: (.+)$/), moved = all(/^Move: (.+)$/);
  if (command || path) return { command, path, gone: gone[0], moved: moved[0] };
  if (d.tool === "bash" || d.tool === "eval") {
    const reason = lines.some((l) => /^Reason:/.test(l)), marks = lines.filter((l) => /^(?:Command|Code|Input):/.test(l)).length;
    return body < 0 || (reason && marks > 1) ? { unclear: true } : { command: lines.slice(body).join("\n").replace(/^\w+:\s*/, "") };
  }
  const paths = all(/^(?:Path|File): (.+)$/);
  return paths.length > 1 && lines.some((l) => /^Reason:/.test(l)) ? { unclear: true } : { path: paths[0], gone: gone[0], moved: moved[0] };
}

/** What stands over the engine's prompt. `what`: the line that changes, where one line changes. */
export interface AskWords { lost: boolean; grave: string; title: string; what?: string }
/** The last part of a path, without the lines asked for: "a/b.csv:10-20" is "b.csv". */
const shortPath = (path: string): string => { const file = path.trim().replace(/:(?:raw|[-+\d,:]+)+$/, "").replace(/\/+$/, ""); return file.slice(file.lastIndexOf("/") + 1) || path; };

/** Commands that take away or overwrite what is there. The host decides what may run; here it is only said, and the button is held instead of pressed. */
const TAKES_AWAY = /(?:^|[\s;&|(])(?:rm\s|rmdir\s|unlink\s|shred\s|mkfs|dd\s+[^\n]*of=|truncate\s|find\s[^\n]*-delete|git\s+(?:reset\s+--hard|clean\s+-\w*f|push\s+[^\n]*(?:--force|-f\b)|branch\s+-D|checkout\s+--|restore\s)|drop\s+(?:table|database)|(?:del|erase|rd|format)\s+\/)/i;

/** A question of the engine before it acts, in words: what will happen and whether it can be taken back. They stand over the engine's own prompt, never instead of it. */
export function askWords(d: Approval, tool?: StepTool): AskWords {
  if (d.tool === "screen_press") {
    const press = pressWords(d.detail);
    return { lost: press.grave, grave: press.grave ? "Cannot be taken back" : "Needs your yes", title: brand(press.title), what: press.what && brand(press.what) };
  }
  // The one card for a helper: after it nothing a helper does here is asked about again (the engine gives a helper nobody to ask).
  if (d.tool === "task") return { lost: false, grave: "Needs your yes", title: "Start helpers", what: "Helpers can change files and run commands in this folder without asking you." };
  const { path, gone, moved, command } = subjectOf(d, tool), name = path ? shortPath(path) : null;
  const lost = (!!gone && !d.card?.undoable) || (d.tool === "bash" && TAKES_AWAY.test(command ?? d.detail));
  const title = gone ? `Delete ${shortPath(gone)}` : moved ? "Move a file" : d.tool === "write" ? `Write ${name ?? "a file"}` : d.tool === "edit" ? `Change ${name ?? "a file"}`
    : d.tool === "bash" ? (lost ? "Run a command that takes something away" : "Run a command on your computer") : d.tool === "eval" || d.tool === "python" ? "Run a small program"
    : d.tool === "browser" ? "Do something in the browser" : `Use ${plainTool(d.tool)}`;
  const changed = tool && path ? (linesOf(tool) ?? []).filter((l) => l.kind) : [], [old] = changed.filter((l) => l.kind === "removed"), [next] = changed.filter((l) => l.kind === "added");
  const words = changed.length === 2 && old && next ? becomes(old.text, next.text) : null, at = words ? lineNumber(tool!) : null;
  return { lost, grave: lost ? "Cannot be taken back" : "Needs your yes", title: brand(title), what: words ? brand(`${at ? `Line ${at}: ` : ""}${words}`) : undefined };
}
/** "0.32% becomes 0.38%": the part of a line that changes, in whole words. Null when nearly all of it does. */
function becomes(old: string, next: string): string | null {
  const a = old.split(/([\s,;|\t]+)/), b = next.split(/([\s,;|\t]+)/);
  let head = 0, tail = 0;
  while (head < Math.min(a.length, b.length) && a[head] === b[head]) head++;
  while (tail < Math.min(a.length, b.length) - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const was = a.slice(head, a.length - tail).join("").trim(), is = b.slice(head, b.length - tail).join("").trim();
  return was && is && was.length + is.length <= 60 ? `${was} becomes ${is}` : null;
}
/** The number of the line, where the call says it: "5:" before a change, or "-5|old". */
function lineNumber(tool: StepTool): string | null {
  const { input } = argsOf(tool), diff = (tool.view?.result?.details as { diff?: unknown } | undefined)?.diff;
  return /^[-+](\d+)\|/m.exec(typeof diff === "string" ? diff : typeof input === "string" ? input : "")?.[1] ?? (typeof input === "string" ? /^(\d+)(?:-\d+)?:\s*$/m.exec(input)?.[1] ?? null : null);
}
