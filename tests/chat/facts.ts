// What a person can read, press and find open in the chat, taken from the drawn page: the text in its order, what is said on hover, every button, box, tick and list with its state; once while it comes and once when the chat is opened again.
// How it looks is not in it. The same recorded streams go through the chat of build 16 (main, src/ as in commit 5981e44 and still in 203c4c9: as-main.json) and through this one (parity.test.ts).
import { readFileSync, readdirSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type Chat, chatEvent, NEW_CHAT, type Turn, turnsFromHistory } from "@chat/chatState";
import { DialogView } from "@chat/Dialogs";
import { HelpersStrip } from "@chat/Helpers";
import type { Dialog, HistoryEntry, UiEvent } from "@chat/ipc";
import { LiveStatus } from "@chat/LiveStatus";
import { Transcript } from "@chat/Transcript";

const none = () => {}, START = Date.UTC(2026, 11, 23, 9);
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const plain = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Left out: what is marked as an addition (`data-added`), what nobody sees (`hidden`, `inert`, no display), and drawn signs without words. A native list and ours read the same: its name and what is chosen. */
export function facts(html: string): string[] {
  const out: string[] = [], open: { name: string; skip: boolean }[] = [];
  let skip = 0, chosen: string | null = null, said = "";
  /** Words that a mark for the newest of them stands between (`w-a` to `w-d`) are one text. */
  const end = () => { const text = plain(said).trim().replace(/\s+/g, " "); if (text) out.push(text); said = ""; };
  const VOID = new Set(["br", "hr", "img", "input", "col", "source"]);
  for (const [, tag, text] of html.matchAll(/<([^>]+)>|([^<]+)/g)) {
    if (text !== undefined) { if (!skip && chosen === null) said += text; continue; }
    if (/^\/?w-[a-d]\b/.test(tag)) continue;
    // A line the AI ended is a line on the screen since 24 December 2026 (the owner); before, it was a space. The words are the same.
    if (/^br\b/.test(tag)) { if (!skip && chosen === null) said += " "; continue; }
    end();
    if (tag.startsWith("/")) { const was = open.pop(); if (was?.skip) skip--; if (was?.name === "select" || was?.name === "k-select") chosen = null; continue; }
    const name = /^[\w-]+/.exec(tag)![0], single = VOID.has(name) || tag.endsWith("/");
    const hide = /\s(?:data-added|hidden|inert)\b/.test(tag) || /display:\s*none/.test(attr(tag, "style") ?? "") || name === "svg", pick = name === "select" || (name === "button" && attr(tag, "aria-haspopup") === "listbox");
    if (!skip && !hide && chosen === null) {
      const states = [["aria-expanded", "open"], ["aria-checked", "checked"], ["aria-selected", "selected"]].flatMap(([a, w]) => { const v = attr(tag, a); return v === undefined || (pick && w === "open") ? [] : [`${w}=${v}`]; });
      for (const w of ["disabled", "checked", "autofocus", "open"]) if (new RegExp(`\\s${w}=""`, "i").test(tag)) states.push(w);
      const named = [attr(tag, "aria-label"), attr(tag, "placeholder"), attr(tag, "alt"), name === "input" ? attr(tag, "value") : undefined].filter(Boolean).map((s) => plain(s!));
      if (pick) out.push(`[list] ${plain((attr(tag, "aria-label") ?? "").split(":")[0])}`);
      else if (/^(button|input|textarea|a|summary|details|img|video)$/.test(name)) out.push(`[${[name === "input" ? attr(tag, "type") ?? "text" : name, ...states].join(" ")}]${named.length ? ` ${named.join(" / ")}` : ""}`);
      if (!pick && attr(tag, "title")) out.push(`{on hover} ${plain(attr(tag, "title")!)}`);
      if (attr(tag, "role") === "alert" || attr(tag, "role") === "status") out.push(`(${attr(tag, "role")})`);
    }
    if (single) continue;
    if (hide) skip++;
    if (pick) chosen = "";
    open.push({ name: pick ? (name === "select" ? "select" : "k-select") : name, skip: hide });
  }
  end();
  return out;
}

const clock = (t: number) => { Date.now = () => START + t; };
/** The same lines as the host hands them over when the chat is opened again: words, finished steps, and at the end whether the last turn never finished. What the AI thought and the lines between are not saved. */
const saved = (turns: Turn[]): HistoryEntry[] => turns.flatMap((t): HistoryEntry[] => t.tool ? [{ role: "tool", text: t.tool.name, toolId: t.tool.callId, view: t.tool.view, images: t.tool.images, sources: t.tool.sources, failed: t.tool.state === "failed" }]
  : [...(t.role === "user" || t.role === "assistant" ? [{ role: t.role, text: t.text, footer: t.footer, took: t.took }] : []), ...(t.unfinished ? [{ role: "ended" as const, text: t.role === "note" ? t.note?.detail ?? t.text : "", failed: t.role === "note" }] : [])]);
/** The chat opened again to go on with it, and the same one only read while another works. */
const again = (entries: HistoryEntry[]): string[] => [...draw({ ...NEW_CHAT, turns: turnsFromHistory(entries, true) }, START, false), "-- read beside another", ...transcript(turnsFromHistory(entries), false)];
const suites = [{ id: "finance", name: "LiOS Finance", servers: ["calc"], tools: { yield_curve: { doing: "Working out the curve…" } }, display: { bond_price: { title: "Bond price", headline: [{ field: "cleanPricePct", label: "Price", unit: "% of face value", decimals: 2 }] } } }] as never;
const transcript = (turns: Turn[], live: boolean) => facts(renderToStaticMarkup(h(Transcript, { turns, modules: suites, projectId: "p", sessionId: "s", live, onOpened: none, onRaised: async () => {}, onRetry: none, onAskAgain: none })));
const draw = (chat: Chat, now: number, busy: boolean): string[] => {
  const live = transcript(chat.turns, true), read = transcript(chat.turns, false);
  return [...live, ...(read.join("\n") === live.join("\n") ? [] : ["-- read only", ...read]),
    ...(busy ? ["-- live", ...facts(renderToStaticMarkup(h(LiveStatus, { since: START, activity: chat.activity, first: chat.turns.length < 2 })))] : []),
    ...(chat.helpers.list.length ? ["-- helpers", ...facts(renderToStaticMarkup(h(HelpersStrip, { helpers: chat.helpers.list, onOpen: none }))), ...facts(renderToStaticMarkup(h(HelpersStrip, { helpers: chat.helpers.list, team: true, onOpen: none })))] : []),
    ...chat.pending.filter((p) => p.dialog.type !== "form").flatMap((p) => ["-- question", ...facts(renderToStaticMarkup(h(DialogView, { pending: p, answer: none })))])];
};

/** At most this many moments of one stream are kept, spread over it, and always its end. */
const MOMENTS = 10;
function play(all: { t: number; event: UiEvent }[], first: Turn[] = []): { live: string[][]; again: string[] } {
  let chat: Chat = { ...NEW_CHAT, turns: first };
  // Build 16 did not hear of these, and the chat draws nothing for them: counted, they would only move the moments that are looked at.
  const events = all.filter((e) => e.event.kind !== "commandsChanged");
  const every = Math.max(1, Math.floor(events.length / MOMENTS)), seen: string[][] = [];
  events.forEach(({ t, event }, i) => {
    clock(t);
    chat = chatEvent(chat, event, suites, START + t);
    if (i % every && i < events.length - 1 && event.kind !== "dialog") return;
    const now = draw(chat, START + t, i < events.length - 1);
    if (now.join("\n") !== seen.at(-1)?.join("\n")) seen.push(now);
  });
  return { live: seen, again: again(saved(chat.turns)) };
}

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
/** What the recordings do not hold: every tool in every state, failures, pictures, sources, waiting words, retries, all kinds of questions. */
function made(): Record<string, string[][]> {
  const TOOLS: Record<string, [args: object, text: string, details?: object]> = {
    bash: [{ command: "echo begun >> cut.txt; sleep 60", intent: "Trying it" }, "begun\nall built"], read: [{ path: "~/work/a.pdf:1-20" }, "line one\nline two"], write: [{ path: "reports/q4.csv", content: "a,b\n1,2\n" }, "Wrote 2 lines"],
    edit: [{ path: "costs.csv", edits: [{ old_text: "0.32%", new_text: "0.38%" }] }, "ok", { diff: "-5|Long Gilt,0.32%\n+5|Long Gilt,0.38%" }], grep: [{ pattern: "fund", path: "src" }, "a.ts:1: fund"], glob: [{ path: "*.md" }, "a.md\nb.md"],
    web_search: [{ query: "ten year gilt" }, "1. A page"], browser: [{ url: "https://example.com" }, "opened"], eval: [{ cells: [{ code: "1 + 1", language: "py" }] }, "2"], task: [{ tasks: [{ name: "Reader", task: "Read" }] }, "started"], todo: [{ ops: [{ op: "add", items: ["one"] }] }, "1 open"],
    ask: [{ questions: [{ id: "q", question: "Which?" }] }, "A"], lsp: [{ action: "hover" }, "type"], something_new: [{ deep: { list: [1, 2] } }, "fine"], mcp__finance_calc_bond_price: [{}, "{\"cleanPricePct\":99.99999}\n"], mcp__finance_calc_yield_curve: [{}, "ok"], generate_image: [{ subject: "a boat" }, "made it"],
  };
  const out: Record<string, string[][]> = {};
  for (const [name, [args, text, details]] of Object.entries(TOOLS)) {
    const result = (isError: boolean) => ({ result: { content: [{ type: "text", text: isError ? `Error: ${text}` : text }], details, isError } });
    const events = [
      { kind: "agentStart" }, { kind: "toolDraft", id: "a", name, args: JSON.stringify(args).slice(0, 20), done: false }, { kind: "toolStart", id: "a", name, intent: null, view: { args } }, { kind: "toolUpdate", id: "a", view: result(false) }, { kind: "toolEnd", id: "a", ok: true, isError: false, view: result(false) },
      { kind: "toolStart", id: "b", name, intent: "Doing it once more", view: { args } }, { kind: "toolEnd", id: "b", ok: false, isError: true, view: result(true) },
      { kind: "assistantDelta", messageId: "m", text: "Two tried." }, { kind: "agentEnd" },
    ] as unknown as UiEvent[];
    const both = play(events.map((event, i) => ({ t: i * 1000, event })));
    out[`tool ${name}`] = both.live; out[`tool ${name}, opened again`] = [both.again];
  }
  const step = (callId: string, name: string, more: object = {}): Turn => ({ id: Number(callId.slice(1)) + 100, role: "tool", text: name, tool: { callId, name, intent: null, state: "done", view: { args: TOOLS[name]?.[0] ?? {}, result: { content: [{ type: "text", text: TOOLS[name]?.[1] ?? "" }], isError: false } }, ...more } }) as never;
  const turn = (id: number, role: string, text: string, more: object = {}): Turn => ({ id, role, text, ...more }) as never;
  const still = (name: string, turns: Turn[]) => { clock(0); out[name] = [draw({ ...NEW_CHAT, turns }, START, false)]; const kept = saved(turns); if (kept.length) out[`${name}, opened again`] = [again(kept)]; };
  still("fourteen steps in a row", [turn(1, "user", "Compare them"), ...Array.from({ length: 14 }, (_, i) => step(`c${i}`, ["read", "read", "read", "read", "bash", "write", "grep"][i % 7])), turn(2, "assistant", "Done.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```py\nprint(1)\n```", { took: { elapsedMs: 92_000, input: 1200, output: 340, cost: 0.04 } })]);
  still("pictures, sources, cut text", [turn(1, "user", "Draw"), step("c1", "generate_image", { images: [{ mimeType: "image/png", data: PNG }] }), step("c2", "mcp__finance_calc_bond_price", { sources: [{ name: "Gilt list", asOf: "2026-12-19", url: "https://example.com" }] }), step("c3", "bash", { view: { args: { command: "make" }, argsCut: ["/command"], result: { content: [{ type: "text", text: "x" }], isError: false }, resultCut: ["/content/0/text"] } }), turn(3, "assistant", "Here [a](https://example.com).", { footer: "Worked out by the assistant, not by the Finance Suite." })]);
  still("the lines between", [turn(1, "user", "x".repeat(900)), turn(2, "thinking", "First **this**.\n\n- a\n- b", { startedAt: START - 12_000 }), turn(3, "notice", "Changed in Notes: added"), turn(4, "note", "Trying again in 3 s", { note: { tone: "warning", source: "retry" } }), turn(5, "note", "Made room", { note: { tone: "info", source: "compaction", detail: "What was said so far" } }), turn(6, "note", "It broke", { note: { tone: "error", source: "engine" } }), turn(7, "limit", "warn"), turn(8, "limit", "stop"), turn(9, "usage", "used"), turn(10, "user", "And then?", { queued: true }), turn(11, "notice", "Stopped.", { unfinished: true })]);
  still("still going", [turn(1, "user", "Go"), turn(2, "thinking", "Hm", { live: true, startedAt: START - 2000 }), turn(3, "assistant", "It is", { live: true })]);
  // What the host alone knows of a saved chat: a turn that broke with its reason, one that was cut off, a step saved without what it was given.
  still("broke at the end", [turn(1, "user", "Go"), step("c1", "bash", { state: "failed" }), turn(2, "note", "The model could not be reached.", { note: { tone: "error", source: "error" }, unfinished: true })]);
  still("a step saved without its words", [turn(1, "user", "Go"), step("c1", "read", { view: null }), step("c2", "bash", { view: null, state: "failed" }), turn(2, "assistant", "Done.")]);
  const run = (more: object) => ({ id: 1, command: "ls", shown: "ls -l", python: false, hidden: false, state: "done", output: "a.txt\nb.txt", exitCode: 0, cancelled: false, truncated: false, startedAt: START - 3000, ms: 1200, ...more });
  still("commands of the person", [run({ state: "running", ms: undefined, output: "" }), run({ state: "running", ms: undefined }), run({}), run({ output: "", hidden: true }), run({ python: true, exitCode: 2, truncated: true }), run({ cancelled: true }), run({ state: "failed", exitCode: null })].map((shell, i) => turn(i + 1, "shell", "", { shell })));
  const ask = (name: string, dialog: object) => { clock(0); out[`question ${name}`] = [facts(renderToStaticMarkup(h(DialogView, { pending: { id: "1", dialog: dialog as Dialog }, answer: none })))]; };
  const options = (tool: string) => ["Approve", `Approve ${tool} for this session`, "Deny"];
  ask("write", { type: "approval", tool: "write", detail: "Allow tool: write\nPath: notes.txt\nContent:\nbuy milk", options: options("write"), toolCallId: null, card: { undoable: true } });
  ask("edit without a copy", { type: "approval", tool: "edit", detail: "Allow tool: edit\nFile: ../a\nMove: b → c\nDelete: d", options: options("edit"), toolCallId: null, card: { undoable: false } });
  ask("a command that takes away", { type: "approval", tool: "bash", detail: "Allow tool: bash\nReason: tidy up\nCommand: rm -r \"drafts/2025\"\nls", options: options("bash"), toolCallId: null });
  ask("a Suite", { type: "approval", tool: "mcp__co_s_make_invoice", detail: "Allow tool: mcp__co_s_make_invoice\nOrigin: MCP server tool\nArguments:\n{\"client\":\"Acme\"}", options: options("mcp__co_s_make_invoice"), toolCallId: null });
  ask("ticks", { type: "select", title: "Pick", options: ["Alpha", "Beta", "Done selecting"], details: ["the first", null], marker: "checkbox", checked: [0], markable: 2 });
  ask("one of several", { type: "select", title: "Pick", options: ["Alpha", "Beta"], marker: "radio", initialIndex: 1, markable: 2 });
  ask("a plain list", { type: "select", title: "Pick", options: ["Alpha", "Beta"] });
  ask("yes or no", { type: "confirm", title: "Install it?", message: "This adds a program." });
  ask("a word", { type: "input", title: "Name", placeholder: "yours", secret: false }); ask("a secret", { type: "input", title: "Key", placeholder: null, secret: true }); ask("a text", { type: "editor", title: "Change it", prefill: "so far" });
  ask("its own questions", { type: "ask", timeoutMs: 30_000, questions: [{ id: "size", question: "Which size?", header: "Size", multi: false, recommended: 1, options: [{ label: "Small", description: "fast" }, { label: "Large", description: "slow", preview: "20 rows" }] }, { id: "extras", question: "Which extras?", multi: true, options: [{ label: "Chart" }, { label: "Table" }] }] });
  ask("a team", { type: "team", most: 3, helpers: [{ name: "Parser", kind: "task", job: "Read the notes", files: "notes.md" }, { name: "Writer", kind: "task", job: "Write it up", files: null }] });
  clock(4000);
  out["working"] = [[...facts(renderToStaticMarkup(h(LiveStatus, { since: START, activity: null, first: true }))), ...facts(renderToStaticMarkup(h(LiveStatus, { since: START, activity: "Writing the answer…", first: false }))), ...facts(renderToStaticMarkup(h(LiveStatus, { since: START, activity: null, first: false, row: { text: "Trying again", until: START + 9000 } as never })))]];
  return out;
}

export function everything(): Record<string, string[][]> {
  const was = Date.now, dir = "tests/replay/";
  try {
    const out: Record<string, string[][]> = {};
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ui.jsonl")).sort()) {
      const both = play(readFileSync(dir + file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)), [{ id: 1, role: "user", text: "Please" } as Turn]), name = file.replace(".ui.jsonl", "");
      out[name] = both.live; out[`${name}, opened again`] = [both.again];
    }
    return { ...out, ...made() };
  } finally { Date.now = was; }
}
