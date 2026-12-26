import type { Source } from "../ipc";
import { safeUrl, shownAddress } from "../safeLink";
import { resultFileRefs } from "../stepFilesLogic";
import { argsOf, type StepTool } from "../steps";

/** The steps that read as one block when several stand one after the other: questions to the web, pages read there, and the steps of one job in the browser. */
export type WebKind = "search" | "page" | "browser";

const WEB = /^https?:\/\//i;
/** The page a step reads by its address, without the part that says which lines. While the call is still being written the address stands in what is there of it. */
function pageOf(tool: StepTool): string | null {
  if (tool.name !== "read") return null;
  const path = argsOf(tool).path ?? /^path:\s*(\S+)/.exec(tool.draft ?? "")?.[1];
  return typeof path === "string" && WEB.test(path.trim()) ? path.trim().replace(/(?::(?:raw|conflicts|-?\d+(?:[-+]\d*)?(?:,-?\d+(?:[-+]\d*)?)*)){1,2}$/i, (cut, at: number) => (/^https?:\/\/[^/]+$/i.test(path.trim().slice(0, at)) ? cut : "")) : null;
}

const DRIVES = /\b(?:browser\.\w+|tab\.\w+)\s*\(/;
/** What code can do besides: files, the network, commands, other tools. */
const DOES_MORE = /\b(?:Bun|Deno|process|fs|tool|globalThis)\b|\b(?:fetch|sh|write|require|import|agent|eval|Function|WebSocket|XMLHttpRequest)\s*[(`]|\bimport\s/;
export function webKind(tool: StepTool): WebKind | null {
  if (tool.name === "web_search") return "search";
  if (pageOf(tool)) return "page";
  if (tool.name === "browser") return "browser";
  if (tool.name !== "eval") return null;
  // Only code that is here whole and does nothing else: other work is never folded away under "the browser".
  const { code, language } = argsOf(tool);
  return language === "js" && typeof code === "string" && !tool.view?.argsCut?.length && DRIVES.test(code) && !DOES_MORE.test(code) ? "browser" : null;
}

/** Whether a step works in the engine's browser, whatever else its code does: the first such step on a computer has to wait for the browser itself. */
export const usesBrowser = (tool: StepTool): boolean => tool.name === "browser" || (tool.name === "eval" && DRIVES.test(String(argsOf(tool).code ?? "")));

/** The steps of a group as they are drawn: each by itself, and those of one kind that follow each other together. Their order stays. */
export function together<T extends { tool?: StepTool }>(steps: T[]): { kind: WebKind | null; steps: T[] }[] {
  const out: { kind: WebKind | null; steps: T[] }[] = [];
  for (const step of steps) {
    const kind = webKind(step.tool!), last = out[out.length - 1];
    if (kind && last?.kind === kind) last.steps.push(step); else out.push({ kind, steps: [step] });
  }
  return out;
}

const details = (tool: StepTool): Record<string, unknown> => (tool.view?.result?.details ?? {}) as Record<string, unknown>;
/** False when the step came back with nothing. Of a search that was refused and of a page that did not open the engine says "done" and tells it only in the result. */
export function cameBack(tool: StepTool): boolean {
  if (tool.state !== "done") return tool.state === "running";
  return tool.name === "web_search" ? typeof details(tool).error !== "string" : !pageOf(tool) || !["failed", "blocked"].includes(String(details(tool).method));
}
/** What stays in sight when its block is shut, because it would be missed: what went wrong, and files that were made. */
export const staysInSight = (tool: StepTool): boolean => !cameBack(tool) || resultFileRefs(tool).length > 0;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
export function blockTitle(kind: WebKind, n: number, running: boolean): string {
  if (kind === "search") return `${running ? "Searching" : "Searched"} the web: ${plural(n, "question")}`;
  if (kind === "page") return `${running ? "Reading" : "Read"} ${plural(n, "web page")}`;
  return `${running ? "Using" : "Used"} the browser: ${plural(n, "step")}`;
}
/** One line of text from outside, without the signs that turn its direction round. */
const clean = (v: unknown) => (typeof v === "string" ? v.replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim() : "");
/** What a step of a block is about: the question, the address, what the AI calls it. */
export function about(tool: StepTool): string {
  const args = argsOf(tool);
  const page = pageOf(tool);
  return page ? shownAddress(page) : clean(args.query) || clean(args.title) || clean(args.url) || clean(tool.intent);
}

/** A source of the web: a page that was read (`page`) or that a search found (`web`), then with its place in the list of that search. */
export type WebSource = Source & { place?: number };
export const ofTheWeb = (s: Source) => s.kind === "web" || s.kind === "page";
/** An address the host gave whole, without a login in it; one with a hidden secret leads nowhere. */
function address(url: unknown): string | undefined {
  const safe = typeof url === "string" && WEB.test(url) && !url.includes("[hidden]") ? safeUrl(url) : null;
  if (!safe) return undefined;
  const bare = new URL(safe);
  bare.username = bare.password = "";
  return bare.href;
}
const title = (text: unknown) => clean(text).slice(0, 160);
/** Read, and nothing that can be read came: such a page is no source. */
const NOTHING_TO_READ = ["no-content", "binary", "image-too-large"];
const known = new WeakMap<object, WebSource[]>();
/** What a finished step brought back from the web: the pages a search found, or the page that was read. The same step gives the very same list each time, so a line of the chat that rests on it is not drawn again. */
export function webSources(tool: StepTool): WebSource[] {
  if (tool.name !== "web_search" && tool.name !== "read") return [];
  const kind = tool.state === "done" && tool.view && cameBack(tool) ? webKind(tool) : null;
  if (kind !== "search" && kind !== "page") return [];
  let sources = known.get(tool.view!);
  if (sources) return sources;
  if (kind === "page") {
    const url = address(details(tool).finalUrl) ?? address(details(tool).url) ?? address(pageOf(tool));
    const text = tool.view!.result?.content?.map((c) => (c.type === "text" ? (c as { text: string }).text : "")).join("\n") ?? "";
    sources = url && !NOTHING_TO_READ.includes(String(details(tool).method)) ? [{ name: title(/^(?:# +|title: +)(.+)$/m.exec(text)?.[1]) || shownAddress(url), url, kind: "page" }] : [];
  } else {
    const found = (details(tool).response as { sources?: unknown } | undefined)?.sources;
    sources = (Array.isArray(found) ? found as Record<string, unknown>[] : []).flatMap((s, i) => { const url = address(s?.url); return url ? [{ name: title(s.title) || shownAddress(url), url, kind: "web", place: i + 1 }] : []; });
  }
  known.set(tool.view!, sources);
  return sources;
}

/** Every web address in a text, whole. A bracket or a point that belongs to the sentence is not part of it. */
function addressesIn(text: string): string[] {
  return (text.match(/https?:\/\/[^\s<>"'`\]|]+/gi) ?? []).flatMap((raw) => {
    let url = raw, depth = 0;
    for (let i = 0; i < raw.length; i++) { if (raw[i] === "(") depth++; else if (raw[i] === ")" && --depth < 0) { url = raw.slice(0, i); break; } }
    return address(url.replace(/[.,;:!?*_~]+$/, "")) ?? [];
  });
}
/** One page, whichever part of it is pointed at. */
const pageKey = (url: string) => url.replace(/#.*$/s, "");

/** What an answer rests on, and what was only found besides. It rests on what a Suite says, on the pages it names, in the order it names them, and on the pages that were read. `numbered`: "[2]" in the
 *  answer can mean one thing only, the second page of the only search, and names it. */
export function restsOn(sources: WebSource[], answer: string, numbered: boolean): { rests: WebSource[]; also: WebSource[] } {
  const words = answer.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, " "), web = sources.filter(ofTheWeb), named = new Set<WebSource>();
  const byPage = new Map(web.map((s) => [pageKey(s.url!), s]));
  for (const url of addressesIn(words)) { const s = byPage.get(pageKey(url)); if (s) named.add(s); }
  if (numbered) for (const [, numbers] of words.matchAll(/(?<!\w)\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\](?!\()/g)) for (const n of numbers.split(",")) { const s = web.find((x) => x.place === Number(n)); if (s) named.add(s); }
  const first = numbered ? [...named].sort((a, b) => a.place! - b.place!) : [...named];
  const rests = [...sources.filter((s) => !ofTheWeb(s)), ...first, ...web.filter((s) => s.kind === "page" && !named.has(s))];
  return { rests, also: web.filter((s) => s.kind !== "page" && !named.has(s)) };
}
