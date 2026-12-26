import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Choice, DialogView, keepable } from "./Dialogs";
import { CutOff } from "./chat/CutOff";
import { Lines, RunningCommands, rowsOf, withRunning } from "./chat/Running";
import { SessionStatsPanel } from "./SessionStats";
import { speedOf, statsSections } from "./statsRows";
import type { Dialog } from "./ipc";

const select = (extra: Partial<Extract<Dialog, { type: "select" }>> = {}): Extract<Dialog, { type: "select" }> => ({ type: "select", title: "Pick", options: ["Alpha", "Beta", "Done selecting"], ...extra });
const html = (d: ReturnType<typeof select>) => renderToStaticMarkup(createElement(Choice, { d, answer: () => {} }));

test("a checkbox choice shows ticks for the options before the actions, descriptions under them, and the action last", () => {
  const out = html(select({ marker: "checkbox", checked: [0], markable: 2, details: ["the first", null] }));
  assert.equal((out.match(/☑/g) ?? []).length, 1);
  assert.equal((out.match(/☐/g) ?? []).length, 1);
  assert.match(out, /role="checkbox"[^>]*aria-checked="true"/);
  assert.match(out, /the first/);
  assert.match(out, /class="choice action"[^>]*>(?:(?!<button).)*Done selecting/s);
  assert.match(out, /Cancel/);
});

test("a radio choice starts on the option the engine names, and a plain choice has no marks", () => {
  const radio = html(select({ marker: "radio", initialIndex: 1, markable: 2 }));
  assert.match(radio, /role="radio"[^>]*aria-checked="true"/);
  const plain = html(select());
  assert.ok(!plain.includes("choicemark"));
  assert.match(plain, /Alpha/);
});

test("session info is grouped, named and ordered as the engine's own /session box, with only what the engine sent", () => {
  const stats = {
    sessionId: "01a2", sessionFile: "~/chats/a.jsonl", tokens: { input: 1200, output: 340, cacheRead: 5000, cacheWrite: 0, total: 6540, reasoning: 20 }, cost: 0.0421, premiumRequests: 2, userMessages: 3, assistantMessages: 4,
    toolCalls: 5, toolResults: 5, totalMessages: 12, contextUsage: { tokens: 24100, contextWindow: 200000, percent: 12.05 }, routedModels: { "gpt-5-mini": 1, "gpt-5": 3 }, tokensMissingCalls: 1, editRejections: { no_match: 2, stale_file: 1 },
  };
  assert.deepEqual(statsSections(stats), [
    { title: "Messages", total: "12", rows: [["User", "3"], ["Assistant", "4"], ["Tool calls", "5"], ["Tool results", "5"], ["Edit rejections", "3 (no match 2, stale file 1)"]] },
    { title: "Tokens", total: "6,540", rows: [["Input", "1,200"], ["Output", "340"], ["Cache read", "5,000"], ["Calls without token counts", "1"]] },
    { title: "Cost", total: "$0.0421", rows: [["Premium requests", "2"]] },
    { title: "Provider", wide: true, rows: [["Served", "gpt-5 ×3, gpt-5-mini"]] },
  ]);
  const out = renderToStaticMarkup(createElement(SessionStatsPanel, { stats }));
  for (const want of ["24K / 200K", "12%", "24,100 of 200,000 tokens", "Copy session ID", "~/chats/a.jsonl"]) assert.ok(out.includes(want), want);
  assert.deepEqual(statsSections({ cost: 0 }), [], "a chat that cost nothing has no Cost group");
  assert.ok(renderToStaticMarkup(createElement(SessionStatsPanel, { stats: null })).includes("No figures yet"));
});

import { thinkingChip, withSessionChange } from "./composerLogic";

test("the footer follows the engine's change events: only what it named is replaced, and nothing happens before a chat exists", () => {
  const view = { model: { id: "a" }, thinkingLevel: "low", sessionName: "Old" };
  assert.deepEqual(withSessionChange(view, { thinkingLevel: "high" }), { model: { id: "a" }, thinkingLevel: "high", sessionName: "Old" });
  assert.deepEqual(withSessionChange(view, { title: "Bond pricing" }), { model: { id: "a" }, thinkingLevel: "low", sessionName: "Bond pricing" });
  assert.deepEqual(withSessionChange(view, { model: { id: "b" }, thinkingLevel: "off" }), { model: { id: "b" }, thinkingLevel: "off", sessionName: "Old" });
  assert.equal(withSessionChange(null, { thinkingLevel: "high" }), null);
  assert.equal(thinkingChip("high"), "Thinking: high");
  assert.equal(thinkingChip("off"), null);
  assert.equal(thinkingChip(undefined), null);
});

import { AskDialog } from "./Dialogs";
import { answered, answersOf, initialPicks, pick, timeLeft } from "./askLogic";
import type { AskQuestion } from "./ipc";

const qs: AskQuestion[] = [
  { id: "size", question: "Which size?", header: "Size", multi: false, recommended: 1, options: [{ label: "Small", description: "fast" }, { label: "Large", description: "slow", preview: "20 rows" }] },
  { id: "extras", question: "Which extras?", multi: true, options: [{ label: "Chart" }, { label: "Table" }] },
];

test("the engine's own questions start on the recommended option, toggle several, and answer in the engine's shape", () => {
  const picks = initialPicks(qs);
  assert.deepEqual(picks, [["Large"], []]);
  assert.deepEqual(pick(qs[0], picks[0], "Small"), ["Small"], "a single choice replaces");
  assert.deepEqual(pick(qs[1], [], "Chart"), ["Chart"]);
  assert.deepEqual(pick(qs[1], ["Chart"], "Chart"), [], "a second press unticks");
  assert.equal(answered(qs, [["Large"], []], ["", ""]), true, "a multiple-choice question may stay empty");
  assert.equal(answered(qs, [[], []], ["", ""]), false, "a single choice needs an answer");
  assert.equal(answered(qs, [["Large"], []], ["", "a legend"]), true, "free text counts");
  assert.deepEqual(answersOf(qs, [["Large"], ["Chart", "Table"]], ["", "and a legend"]), [
    { id: "size", selectedOptions: ["Large"] }, { id: "extras", selectedOptions: ["Chart", "Table"], customInput: "and a legend" }]);
  assert.deepEqual(answersOf(qs, [["Large"], ["Chart"]], ["my own size", ""])[0], { id: "size", selectedOptions: [], customInput: "my own size" }, "free text replaces a single choice");
  assert.equal(timeLeft(undefined, 0), null);
  assert.equal(timeLeft(30000, 4200), "Answers itself in 26 s with the recommended choices");
});

test("the ask dialog shows each question with its options, the recommended mark, a preview, free text and the clock", () => {
  const out = renderToStaticMarkup(createElement(AskDialog, { d: { type: "ask", questions: qs, timeoutMs: 30000 }, answer: () => {} }));
  for (const want of ["Which size?", "Size", "Large", "(recommended)", "fast", "20 rows", "Which extras?", "☐", "Or write your own answer", "Answers itself in", "Submit", "Skip"]) assert.ok(out.includes(want), want);
  assert.match(out, /role="radio"[^>]*aria-checked="true"/);
});

import { bareCommand } from "./appCommands";
import { CommandReport } from "./CommandReport";
import { contextReport } from "./reportText";

const CONTEXT = ["Context window: 200000 tokens (12% used)", "  System prompt    [█░░░░░░░░░░░░░░░░░░░░░░░] 3%  6200 tokens", "  Messages         [██░░░░░░░░░░░░░░░░░░░░░░] 9%  17900 tokens",
  "  Auto-compact buf [████░░░░░░░░░░░░░░░░░░░░] 17%  33000 tokens", "  Free             [█████████████████░░░░░░░] 71%  142900 tokens", "Snapcompact: inactive (model has no image input)"].join("\n");

test("the engine's /context text becomes figures; other answers keep their lines, in columns when they line up", () => {
  assert.deepEqual(contextReport(CONTEXT), { window: 200000, percent: 12, notes: ["Snapcompact: inactive (model has no image input)"],
    rows: [{ label: "System prompt", tokens: 6200 }, { label: "Messages", tokens: 17900 }, { label: "Auto-compact buffer", tokens: 33000 }, { label: "Free", tokens: 142900 }] });
  const out = renderToStaticMarkup(createElement(CommandReport, { text: CONTEXT }));
  assert.ok(out.includes("24K / 200K") && out.includes("142,900") && !out.includes("█"));
  assert.ok(renderToStaticMarkup(createElement(CommandReport, { text: "a   1\nb   2" })).includes("a   1\nb   2"));
  assert.match(renderToStaticMarkup(createElement(CommandReport, { text: "Done." })), /^<p/);
});

test("/session and /session info open the info, /mcp list the servers; anything with more to it goes to the engine", () => {
  assert.deepEqual(["/session", "/session info", "/mcp list ", "/tree"].map(bareCommand), ["session", "session", "mcp", "tree"]);
  assert.deepEqual(["/session delete", "/session pin me", "/mcp add x", "/tree x", "hello"].map(bareCommand), [null, null, null, null, null]);
});

const CUT = "LiOS-Surf asks, not the AI: a step like this was cut off when the program ended. It may already have done its work.\n\nbash: python3 send_offer.py \\\n\n  --to priya\n\nRun it again?\n\nRun it again?";
test("a step that was cut off: the host's whole question, both answers and Cancel, the keyboard on leaving it", () => {
  const html = renderToStaticMarkup(createElement(DialogView, { pending: { id: "1", dialog: { type: "select", kind: "cut_off", title: CUT, options: ["Yes, run it again", "No, leave it"] } as never }, answer: () => {} }));
  const words = html.replace(/<p class="asked-by"[^>]*>.*?<\/p>/, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
  assert.equal(words, `${CUT.replace(/\s+/g, " ")} Yes, run it again No, leave it Cancel`);
  assert.match(html, /<button autofocus="">No, leave it/i);
  assert.equal((html.match(/autofocus/gi) ?? []).length, 1);
});
test("the same words without the host's kind stay the plain list: nobody can forge the frame", () => {
  const html = renderToStaticMarkup(createElement(DialogView, { pending: { id: "1", dialog: { type: "select", title: CUT, options: ["Yes, run it again", "No, leave it"] } as never }, answer: () => {} }));
  assert.ok(html.includes("choices") && !html.includes("cut-off"));
});
test("any other question with these two answers stays the plain list", () => {
  const html = renderToStaticMarkup(createElement(DialogView, { pending: { id: "1", dialog: { type: "select", title: "Start the server?", options: ["Yes, run it again", "No, leave it"] } as never }, answer: () => {} }));
  assert.ok(html.includes("choices") && !html.includes("cut-off"));
});
test("a command that goes on keeps its time while others come and go; one that ended is gone", () => {
  const one = withRunning([], [{ id: "a", command: "npm run dev" }], 1000), two = withRunning(one, [{ id: "b", command: "ls" }, { id: "a", command: "npm run dev" }], 9000);
  assert.deepEqual(two.map((c) => [c.id, c.since]), [["b", 9000], ["a", 1000]]);
  assert.deepEqual(withRunning(two, [], 9500), []);
});
test("a row that left the list keeps its place while its outcome is said, and is never there twice", () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => ({ id, command: id, since: 0 })), act = (c: typeof a, at: number) => ({ c, at, state: "said" as const, words: "Ended.", since: 0, settled: true });
  assert.deepEqual(rowsOf([a, c], [act(b, 1)]).map((r) => r.id), ["a", "b", "c"]);
  assert.deepEqual(rowsOf([a, b, c], [act(b, 1)]).map((r) => r.id), ["a", "b", "c"]);
  assert.deepEqual(rowsOf([], [act(c, 2), act(a, 0)]).map((r) => r.id), ["a", "c"]);
});
test("the last lines stand under a row only once it is opened, as the host masked them, and say so when there are none", () => {
  const closed = renderToStaticMarkup(createElement(RunningCommands, { commands: [{ id: "a", command: "make", since: 0 }], last: { id: "a", lines: ["step 1"] } }));
  assert.ok(closed.includes('aria-expanded="false"') && !closed.includes("step 1"), closed);
  const lines = (last: string[] | null) => renderToStaticMarkup(createElement(Lines, { of: "a", last }));
  assert.match(lines(["step 1", "token [hidden]"]), /<pre>step 1\ntoken \[hidden\]<\/pre>/);
  assert.match(lines([]), /It has printed nothing yet\./);
  assert.ok(!lines(null).includes("nothing"), "before the host has said it nothing is claimed");
});
test("the host marks a cut-off step with the kind this window knows it by, and answers in the words the window draws", () => {
  const hook = readFileSync("crates/lios-engine/src/before-tool.js", "utf8");
  assert.ok(hook.includes('ctx.ui.select(kind("cut_off"'), "the host no longer marks the question of a cut-off step");
  assert.ok(hook.includes('AGAIN = "Yes, run it again", YES = "Yes, run it"') && hook.includes('[yes, "No, leave it"]'), "the yes stands first, the no second");
});
test("who asks: the host's kind says LiOS-Surf, a Suite is named, the AI's tool is the AI's, anything else makes no claim", async () => {
  const { askedBy } = await import("./chat/askedBy");
  const ap = (tool: string) => ({ type: "approval", tool, detail: "x", options: [], toolCallId: null }) as never;
  assert.equal(askedBy({ type: "select", kind: "cut_off", title: "t", options: [] } as never), "LiOS-Surf asks");
  assert.equal(askedBy(ap("bash")), "The AI asks");
  assert.equal(askedBy(ap("mcp__mine_tool_0")), "mine asks");
  assert.equal(askedBy(ap("mcp__finance_calc_x"), [{ id: "finance", name: "LiOS Finance" } as never]), "LiOS Finance asks");
  assert.equal(askedBy({ type: "select", title: "LiOS-Surf asks, not the AI: hello", options: [] } as never), "The AI or an extension asks, not LiOS-Surf");
});
test("while the message box glides nothing new comes; what was there stays, what is over goes", async () => {
  const { mayShow } = await import("./chat/boxGlide");
  const a = { id: "a" }, b = { id: "b" }, had = new Set(["a"]);
  assert.deepEqual(mayShow([a, b], true, had), [a]);
  assert.deepEqual(mayShow([b], true, had), []);
  assert.deepEqual(mayShow([a, b], false, had), [a, b]);
});
test("while the message box glides a press means the control, the box or nothing", async () => {
  const { meant } = await import("./chat/boxGlide");
  // An element as far as the rule asks: which selectors one of its parents answers to.
  const el = (...own: string[]) => ({ closest: (all: string) => (all.split(", ").some((s) => own.includes(s)) ? el(...own) : null) }) as unknown as Element;
  const form = { contains: (e: unknown) => e === inBox || e === onButton || false } as unknown as Element, inBox = el(), onButton = el("button");
  assert.equal(meant(inBox, form), "box");
  assert.equal(meant(el("button"), form), "itself");
  assert.equal(meant(el("button", ".list-column"), form), "itself");
  assert.equal(meant(el(".list-column"), form), "itself");
  assert.equal(meant(el("button", ".scroll > .col > *"), form), "nothing");
  assert.equal(meant(el(".dialogs"), form), "nothing");
  assert.equal(meant(el("button", "[data-leaving]"), form), "nothing");
  assert.equal(meant(el("[data-leaving]"), form), "box");
  assert.equal(meant(el(), form), "box");
  assert.equal(meant(null, form), "box");
});
test("a step that was cut off shows every command on its own from the host's parts, and the title when there are none", () => {
  const title = "LiOS-Surf asks, not the AI: a step like this was cut off.\n\nCut off:\nbash: one\n\ntwo\n\nAsked for now:\nbash: three\n\nRun it again?";
  const d = select({ kind: "cut_off", title, options: ["Yes, run it again", "No, leave it"], parts: { cutOff: ["bash: one\n\ntwo", "bash: other"], askedNow: "bash: three", folder: { title: "This folder asks first", text: "Its own rule." } } });
  const out = renderToStaticMarkup(createElement(CutOff, { d, answer: () => {} }));
  assert.equal((out.match(/<pre>/g) ?? []).length, 3);
  assert.match(out, /aria-label="LiOS-Surf asks, not the AI: a step like this was cut off\."/);
  assert.match(out, /Cut off:.*bash: other.*Asked for now:.*This folder asks first.*Its own rule\..*Run it again\?/s);
  assert.ok(!out.includes("cut-words"));
  assert.match(renderToStaticMarkup(createElement(CutOff, { d: select({ kind: "cut_off", title }), answer: () => {} })), /class="cut-words"/);
});

test("a refused answer is kept for the card drawn again, but never from a card that asks for a secret", () => {
  const answer = { type: "value", value: "words" } as const;
  assert.deepEqual(keepable({ type: "input", title: "Name", secret: false } as never, answer), answer);
  assert.equal(keepable({ type: "input", title: "Key", secret: true } as never, answer), undefined);
  assert.equal(keepable({ type: "form", html: "<input type='password' name=k>" } as never, answer), undefined);
});

test("the speed of a chat is said in words, and not at all when the engine does not say it", () => {
  assert.equal(speedOf({ fastModeEnabled: false, slowModeEnabled: false }), "normal");
  assert.match(speedOf({ fastModeEnabled: true, slowModeEnabled: false })!, /^fast/);
  assert.match(speedOf({ fastModeEnabled: false, slowModeEnabled: true })!, /^slow/);
  assert.equal(speedOf({}), null); assert.equal(speedOf(null), null);
});

test("a question of LiOS-Surf is small: the question, the step, why, the answers; the whole words stand in it and no is the default", async () => {
  const { askParts } = await import("./chat/AskCard");
  const title = "LiOS-Surf asks, not the AI: May the AI run a command?\n\nbash: one\n\ntwo\n\nThis chat has read text from outside: a web search.";
  const d = { type: "select", kind: "folder", title, options: ["Yes, this one", "Allow commands until I write again", "No, leave it"] } as never;
  assert.deepEqual(askParts(d), { title: "May the AI run a command?", step: "bash: one\n\ntwo", why: "This chat has read text from outside: a web search." });
  assert.deepEqual(askParts({ type: "confirm", kind: "folder", title: "Change a file?", message: "x.md" } as never), { title: "Change a file?", step: "x.md", why: "" });
  const out = renderToStaticMarkup(createElement(DialogView, { pending: { id: "1", dialog: d }, answer: () => {} }));
  assert.match(out, /LiOS-Surf asks.*ask-card.*May the AI run a command\?.*bash: one\n\ntwo.*a web search/s);
  assert.match(out, /<button[^>]*autofocus=""[^>]*>No, leave it/i);
  const forged = renderToStaticMarkup(createElement(DialogView, { pending: { id: "1", dialog: { type: "select", title, options: ["Yes, this one"] } as never }, answer: () => {} }));
  assert.ok(!forged.includes("ask-card"), "without the host's kind it stays the plain list");
});
