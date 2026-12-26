import type { Source } from "./ipc";
import { brand } from "./brand";
import type { ToolResultLike } from "./vendor/omp-tool-view/collab-web/src/tool-render/types";

/** What the engine's own tool view draws, whole and masked by the host: the call's arguments (with the start) and its result (with each update and the end;
 *  while the step runs it is what came back so far). The two arrive apart, so an event's part is merged into what the step has. */
/** `argsCut` and `resultCut` name the long texts the host shortened (JSON pointers inside each); names, paths and commands always come whole. */
export interface ToolPayload { args?: unknown; argsCut?: string[]; result?: ToolResultLike; resultCut?: string[] }
export const mergeView = (have: ToolPayload | null | undefined, part: ToolPayload | null | undefined): ToolPayload | undefined => {
  if (!part) return have ?? undefined;
  return part.result === undefined ? { ...have, ...part } : { ...have, resultCut: undefined, ...part };
};

/** The call's arguments as an object, for the paths read out of them. */
export function argsOf(tool: Pick<StepTool, "view">): Record<string, unknown> {
  const args = tool.view?.args;
  return args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}
/** The text a step came back with. */
export const outputOf = (tool: Pick<StepTool, "view">): string => textIn(tool.view?.result);
const textIn = (r?: ToolResultLike): string => (r?.content ?? []).map((b) => (b.type === "text" ? (b as { text: string }).text : "")).join("");

/** What the AI did. Drawn by the engine's own view (StepView.tsx). */
export interface StepTool { view?: ToolPayload | null; callId?: string; name: string; intent: string | null;
  /** What the model has written of the call so far (masked), while it is still writing it; replaced by the call when the step starts. */ draft?: string | null;
  /** The run or the program is over and the step's end never came: how far it got nobody knows. An end that comes after all takes this away. */ lost?: true;
  state: "running" | "done" | "failed"; ms?: number; startedAt?: number; sources?: Source[]; /** Pages of this job's helpers are among them. */ helperPages?: boolean;
  /** Pictures the tool returned (a screenshot): base64 bytes and their type, as the host passed them on. */ images?: { mimeType: string; data: string }[] }
export interface ToolHint { doing?: string; done?: string; examples?: string[] }
export interface ModuleName { enabled?: boolean; id: string; name: string; servers?: string[]; tools?: Record<string, ToolHint>; examples?: string[]; display?: Record<string, { title?: string; headline: { field: string; label: string; unit?: string; decimals?: number }[] }> }

const TRY_AGAIN = "Try again, or ask in other words.";

const IRREGULAR: Record<string, string> = { writing: "Wrote", making: "Made", finding: "Found", running: "Ran", reading: "Read", sending: "Sent", getting: "Got", setting: "Set", building: "Built", paying: "Paid", showing: "Showed", taking: "Took", giving: "Gave", putting: "Put", keeping: "Kept", drawing: "Drew", choosing: "Chose" };
/** "Working out the bond price…" -> "Worked out the bond price". Only a clear leading "-ing" verb is turned; anything else is left to the caller. */
export function pastOf(doing: string): string | null {
  const text = doing.trim().replace(/[….]+$/, "");
  const m = /^([A-Za-z]+ing)(\b.*)$/.exec(text);
  if (!m) return null;
  const word = m[1].toLowerCase();
  let past = IRREGULAR[word];
  if (!past) {
    const stem = word.slice(0, -3);
    if (stem.length < 2) return null;
    // The "-ing" form already carries the doubled letter or dropped "e": planning -> planned, creating -> created.
    const out = /[^aeiou]y$/.test(stem) ? `${stem.slice(0, -1)}ied` : `${stem}ed`;
    past = out.charAt(0).toUpperCase() + out.slice(1);
  }
  return `${past}${m[2]}`;
}

function formatHeadline(value: unknown, h: { unit?: string; decimals?: number }): string {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value)) ? Number(value) : null;
  const text = n === null ? (typeof value === "boolean" ? (value ? "yes" : "no") : typeof value === "object" ? "" : String(value)) : n.toLocaleString("en-US", { minimumFractionDigits: h.decimals ?? 2, maximumFractionDigits: h.decimals ?? 2 });
  return h.unit ? `${text} ${h.unit}` : text;
}

/** A tool of one of the person's own servers as words: `mcp__mine_tool_0` is "mine: tool_0" (server names have no underscore). Any other name is returned as it is. */
export function plainTool(name: string): string {
  const m = /^mcp__([^_]+)_(.+)$/.exec(name);
  return m ? `${m[1]}: ${m[2]}` : name;
}

/** The name on the step: a built-in tool's own; a Suite's in the words the Suite declares; "server: tool" for the person's own servers. */
export function stepName(tool: Pick<StepTool, "name" | "state">, modules: ModuleName[]): string {
  const known = suiteTool(tool.name, modules);
  if (!known) return brand(plainTool(tool.name));
  const { mod, own } = known;
  const hint = mod.tools?.[own] ?? mod.tools?.["*"];
  const doing = hint?.doing?.trim().replace(/[….]+$/, "");
  const done = hint?.done?.trim() ?? (doing ? pastOf(doing) : null);
  const what = mod.display?.[own]?.title;
  if (tool.state === "failed") return brand(`Couldn't use ${mod.name}${what ? `: ${what}` : ""}. ${TRY_AGAIN}`);
  if (tool.state === "running") return brand(doing ? `${doing}…` : `Using ${mod.name}${what ? `: ${what}` : "…"}`);
  return brand(done ?? `Used ${mod.name}${what ? `: ${what}` : ""}`);
}

function suiteTool(name: string, modules: ModuleName[]): { mod: ModuleName; own: string } | null {
  const rest = /^mcp__(.+)$/.exec(name)?.[1];
  const mod = rest === undefined ? undefined : modules.find((x) => rest.startsWith(`${x.id.replace(/-/g, "_")}_`));
  if (!mod) return null;
  const tail = rest!.slice(mod.id.length + 1);
  const server = mod.servers?.find((sv) => tail.startsWith(`${sv.replace(/-/g, "_")}_`));
  return { mod, own: server ? tail.slice(server.length + 1) : tail.split("_").slice(1).join("_") || tail };
}

/** The figures a Suite declares as its headline for this tool, read from the result: label and value. Null when it declares none or none came. */
export function headlineOf(tool: StepTool, modules: ModuleName[]): [string, string][] | null {
  const known = suiteTool(tool.name, modules);
  const wanted = known?.mod.display?.[known.own]?.headline;
  const output = outputOf(tool);
  if (!wanted?.length || !output) return null;
  // Some tools print the result as one line of JSON and then again, indented, in a code block: the first line is enough.
  for (const candidate of [output, output.split("\n")[0]]) {
    try {
      const o = JSON.parse(candidate) as Record<string, unknown> | null;
      if (!o || typeof o !== "object") return null;
      const rows = wanted.filter((h) => o[h.field] !== undefined).map((h) => [brand(h.label), brand(formatHeadline(o[h.field], h))] as [string, string]);
      return rows.length ? rows : null;
    } catch { /* the next form */ }
  }
  return null;
}

/** What the live line under the chat says while a step is written or runs: the reason the AI gave, a Suite's own words, else "Working". */
export function activityOf(tool: { name: string; intent: string | null }, modules: ModuleName[]): string {
  return suiteTool(tool.name, modules) ? stepName({ name: tool.name, state: "running" }, modules) : tool.intent?.trim() ? brand(tool.intent.trim()) : "Working";
}

/** A picture's bytes, wherever a result holds them. Our own box under the view draws pictures (enlarge, and words when one cannot be drawn); the engine's
 *  view would open them in a window of the browser's. */
const isPicture = (v: unknown) => typeof (v as { data?: unknown } | null)?.data === "string" && typeof (v as { mimeType?: unknown }).mimeType === "string";

/** Every text in a payload in brand words, object keys too, so nothing the engine's views draw comes from the raw data. The payload itself stays as it was
 *  sent (paths are read out of it). A picture's bytes are left alone. An unchanged payload is returned as it is. */
export function brandAll<T>(value: T): T {
  if (typeof value === "string") return brand(value) as T;
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const next = value.filter((v) => !isPicture(v)).map(brandAll);
    return (next.length !== value.length || next.some((v, i) => v !== value[i]) ? next : value) as T;
  }
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const key = brand(k);
    next[key] = brandAll(v);
    if (key !== k || next[key] !== v) changed = true;
  }
  return changed ? (next as T) : value;
}

/** What the engine's view is given for a step, in brand words. `known` is false when the host sent no arguments (the call is still being written, or an old
 *  saved chat): the view then has nothing to draw but the name. `partial`: what the model has written of the call, or what has come back so far. */
/** What a waiting step waits for, by name: the engine says it with every look, its own drawing only "all running jobs". */
export function waitsFor(tool: StepTool): string | null {
  if (tool.name !== "wait") return null;
  const jobs = (tool.view?.result?.details as { jobs?: unknown } | undefined)?.jobs, names = (Array.isArray(jobs) ? jobs : []).flatMap((j: { intent?: unknown; label?: unknown }) => {
    const name = [j?.intent, j?.label].find((x) => typeof x === "string" && x.trim() !== "") as string | undefined;
    return name ? [name.replace(/\s+/g, " ").trim()] : [];
  });
  if (names.length === 0) return null;
  const some = names.slice(0, 2).map((n) => (n.length > 60 ? `${n.slice(0, 59)}…` : n)).join(", ");
  return `${tool.state === "running" ? "Waiting for" : "Waited for"} ${some}${names.length > 2 ? ` and ${names.length - 2} more` : ""}`;
}
export function viewProps(tool: StepTool): { known: boolean; args: unknown; result?: ToolResultLike; partial?: string; intent?: string } {
  const running = tool.state === "running";
  const sent = tool.view;
  const result = running ? undefined : sent?.result;
  return {
    known: !!sent && sent.args !== undefined,
    args: brandAll(sent?.args ?? {}),
    result: brandAll(result),
    partial: running ? brand(textIn(sent?.result) || tool.draft || "") || undefined : undefined,
    intent: tool.intent ? brand(tool.intent) : undefined,
  };
}

/** The collapsed thinking block's label. Never "0 seconds". */
export function thoughtLabel(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return s === 1 ? "Thought for 1 second" : `Thought for ${s} seconds`;
  return `Thought for ${Math.floor(s / 60)} min ${s % 60} s`;
}

/** "0:42", "12:05", "1:59:40": how long something has been running. */
export function runClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
/** One line of a thought as plain words, for its closed header ("first") and for the live line ("newest": the last title the thought gave itself, a bold or
 *  `#` line; without one, its first line). The thought's own text stands open above the live line, so its last sentence is not said twice. */
export function thoughtLine(text: string, which: "first" | "newest", most = 90): string {
  const all = text.trim(), title = which === "newest" ? all.match(/^(?:#{1,6} .+|\*\*[^*\n]+\*\*)[ \t]*$/gm)?.at(-1) : undefined;
  const from = title ?? all, end = from.indexOf("\n");
  const line = (end < 0 ? from : from.slice(0, end)).replace(/^(?:#{1,6}|>|[-*+]|\d{1,2}\.)\s+/, "").replace(/\*\*|__|`/g, "").trim();
  return line.length > most ? `${line.slice(0, most - 1)}…` : line;
}
/** A long thought in parts of a few thousand letters, cut at blank lines outside code, so that a growing thought redraws only its last part (20,000 words
 *  drawn anew with every piece took 172 ms a piece). */
export function thoughtParts(text: string, size = 4000): string[] {
  if (text.length <= size) return [text];
  const parts: string[] = [];
  let from = 0, code = false;
  for (const m of text.matchAll(/^[ \t]*(```|~~~)|\n[ \t]*\n/gm)) {
    if (m[1]) code = !code;
    else if (!code && m.index - from >= size) { parts.push(text.slice(from, m.index)); from = m.index + m[0].length; }
  }
  parts.push(text.slice(from));
  return parts;
}
/** The reasoning block's header: "Thinking…" while it streams, "Thought for N seconds" after. */
export function thinkingLabel(live: boolean, elapsedMs: number): string {
  return live ? "Thinking…" : thoughtLabel(elapsedMs);
}
/** What the host says applies to the chat in this workspace. Reasoning is always shown unless a verified signed company policy
 *  turned it off: there is no personal switch. */
export interface ChatControlsView { thinking: boolean; thinkingOffByAdmin: boolean; policyProblem: string | null; company: boolean }
/** The words Settings > Chat adds. An administrator's choice is said in words; nothing is said when nothing limits. */
export function chatControlsWords(v: ChatControlsView): { thinking: string | null; problem: string | null } {
  return {
    thinking: v.thinkingOffByAdmin ? "Your administrator has turned the AI's thinking off" : null,
    problem: v.policyProblem,
  };
}

export function workedFor(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** The Suite a tool call belongs to (the id after "mcp__"), or null for the app's own tools. */
export function suiteOf(toolName: string, modules: ModuleName[]): string | null {
  const m = /^mcp__(.+)$/.exec(toolName);
  if (!m) return null;
  return modules.find((x) => m[1].startsWith(`${x.id.replace(/-/g, "_")}_`))?.id ?? null;
}

/** The chat after a reasoning fragment arrives. Empty text adds nothing, so a provider that sends no reasoning never gets a block
 *  (and never a "Thought for 0 seconds"). */
export function withThinking<T extends { id: number; role: string; text: string; live?: boolean; startedAt?: number }>(all: T[], text: string, id: number, now: number): T[] {
  if (text === "") return all;
  const last = all[all.length - 1];
  if (last?.role === "thinking" && last.live) return [...all.slice(0, -1), { ...last, text: last.text + text }];
  return [...all, { id, role: "thinking", text, live: true, startedAt: now } as T];
}

interface ToolTurn { id: number; role: string; text: string; live?: boolean; tool?: StepTool & { callId: string } }

/** The chat after the model has written some of a tool call: the step appears (running) and its draft follows the call as it grows. */
export function withToolDraft<T extends ToolTurn>(all: T[], ev: { id: string; name: string; args: string | null }, turnId: number, now: number): T[] {
  if (all.some((t) => t.tool?.callId === ev.id)) return all.map((t) => (t.tool?.callId === ev.id ? { ...t, tool: { ...t.tool!, name: ev.name || t.tool!.name, draft: ev.args } } : t));
  const tool = { callId: ev.id, name: ev.name, intent: null, draft: ev.args, state: "running" as const, startedAt: now };
  return [...all.map((t) => (t.live ? { ...t, live: false } : t)), { id: turnId, role: "tool", text: "", tool } as unknown as T];
}

/** The chat after the engine starts a step: the step the model was writing becomes the running step; a call that was never previewed is added. */
export function withToolStart<T extends ToolTurn>(all: T[], ev: { id: string; name: string; intent: string | null; view?: ToolPayload | null }, turnId: number, now: number): T[] {
  if (all.some((t) => t.tool?.callId === ev.id)) {
    return all.map((t) => (t.tool?.callId === ev.id ? { ...t, tool: { ...t.tool!, name: ev.name, intent: ev.intent, view: mergeView(t.tool!.view, ev.view), draft: null } } : t));
  }
  const tool = { callId: ev.id, name: ev.name, intent: ev.intent, view: ev.view ?? undefined, state: "running" as const, startedAt: now };
  return [...all.map((t) => (t.live ? { ...t, live: false } : t)), { id: turnId, role: "tool", text: "", tool } as unknown as T];
}
