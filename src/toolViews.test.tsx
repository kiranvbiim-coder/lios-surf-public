import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { chatEvent, NEW_CHAT, type Chat } from "./chatState";
import { DialogView, type Pending } from "./Dialogs";
import { NoteLine } from "./Extras";
import { composing } from "./composing";
import type { UiEvent } from "./ipc";
import { StepView } from "./StepView";
import { stepName, viewProps, type StepTool } from "./steps";
import { ToolView } from "./vendor/omp-tool-view/collab-web/src/tool-render/ToolView";

/** What the window makes of the recordings of the real engine (tests/replay): each tool, question and notice as words a person reads. */
const recorded = (id: string) => readFileSync(`tests/replay/${id}.ui.jsonl`, "utf8").trim().split("\n").map((l) => (JSON.parse(l) as { event: UiEvent }).event);
const play = (id: string, seen: (chat: Chat, event: UiEvent) => void = () => {}): Chat => recorded(id).reduce((chat, event) => { const next = chatEvent(chat, event, [], 1000); seen(next, event); return next; }, NEW_CHAT);
const words = (html: string) => html.replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** An opened step. */
const opened = (tool: StepTool) => { const v = viewProps(tool); return words(renderToStaticMarkup(<ToolView name={stepName(tool, [])} args={v.args} result={v.result} running={tool.state === "running"} partial={v.partial} intent={v.intent} defaultOpen />)); };
const stepsOf = (id: string) => play(id).turns.flatMap((t) => t.tool ?? []);

const TOOLS: [log: string, tool: string, said: string[]][] = [
  ["tool-debug", "debug", ["launch", "stop reason entry", "set breakpoint", "prices.c", "stack trace", "#1 total @ prices.c:3:1", "price = 9812 (int)", "Debug session terminated."]],
  ["tool-forges", "github", ["repo_view", "Metal prices, by day", "#12 Zinc is missing on Mondays", "Not Found (HTTP 404)"]],
  ["tool-forges", "gitlab", ["repo_view", "gitlab.com/example/prices", "Open issues: 2"]],
  ["tool-memory-edit", "memory_edit", ["closes at 17:00 on Fridays", "updated in bank", "deleted in bank", "Memory no-such-memory was not found."]],
  ["tool-context-notes", "context_notes", ["Prices are per tonne. Zinc is still missing.", "Context notes saved."]],
  ["tool-context-notes", "new_context", ["New context window requested."]],
  ["tool-security-scan", "security_scan", ["repository", "Security scans require a stored OAuth account", "Unknown security operation"]],
  ["tool-web-page", "read", ["/page", "Quarterly prices"]],
  ["tool-browser", "eval", ["Look at the price page", "Copper 9,812 per tonne.", "Screenshot 480x300."]],
  ["tool-eval", "eval", ["Average price", "Metal Price Week", "15120", "ZeroDivisionError"]],
  ["tool-web-search", "web_search", ["copper price today", "3 sources", "Copper price today (example.com)", "Metals: monthly figures"]],
  ["tool-ast", "ast_grep", ["console.log($$$A)", "2 matches"]],
  ["tool-ast", "ast_edit", ["2 replacements", "logger.info"]],
  ["tool-ast", "resolve", ["apply", "Applied 2 replacements in 1 file."]],
  ["tool-ast", "reject", ["discard", "The name is too short"]],
  ["tool-lsp", "lsp", ["Something is still to do here", "dollars per tonne", "definition"]],
  ["tool-checkpoint", "checkpoint", ["Find which line names the second letter"]],
  ["tool-checkpoint", "rewind", ["The second line of notes.txt names beta"]],
  ["tool-memory", "retain", ["1 memory stored"]],
  ["tool-memory", "recall", ["2 found", "The office in Pune closes at 18:00"]],
  ["tool-memory", "reflect", ["Based on recalled memories"]],
  ["tool-memory", "learn", ["Quote prices per tonne, not per kilogram.", "Lesson stored."]],
  ["tool-skill", "manage_skill", ["price-notes", "Created managed skill"]],
  ["tool-wait", "wait", ["all running jobs", "1 done", "the long job is over"]],
  ["ask-form", "ask", ["Which size?", "Large"]],
  ["todo", "todo", ["write the new file", "delete the old one"]],
  ["helper-run", "task", ["counter", "completed"]],
  ["edit-with-diff", "edit", ["+1 −1", "changed by the scripted model"]],
  ["edit-with-diff", "write", ["draft.txt", "Successfully wrote"]],
  ["read-tools", "read", ["notes.txt", "beta two"]],
  ["read-tools", "grep", ["/beta/", "1 match"]],
  ["read-tools", "glob", ["1 file"]],
  ["bash-step", "bash", ["hello from the step", "exit 2"]],
];
test("every tool of the engine is drawn with what it was asked and what came back", () => {
  for (const [log, name, said] of TOOLS) {
    const steps = stepsOf(log).filter((t) => t.name === name);
    assert.ok(steps.length > 0 && steps.every((t) => t.state !== "running"), `${log}: ${name} never ended`);
    const all = steps.map(opened).join("\n");
    for (const want of said) assert.ok(all.includes(want), `${log}, ${name}: "${want}" is not in\n${all}`);
  }
});

test("a waiting step says by name what it waits for, while it waits and afterwards", () => {
  const said: string[] = [];
  const over = play("tool-wait", (chat) => { const step = chat.turns.findLast((t) => t.tool?.name === "wait")?.tool; if (step?.state === "running") said.push(words(renderToStaticMarkup(<StepView tool={step} modules={[]} undoable={false} />))); });
  assert.ok(said.some((s) => s.includes("Waiting for ( sleep 4; echo the long job is over )")), said.join("\n"));
  const step = over.turns.findLast((t) => t.tool?.name === "wait")!.tool!;
  assert.match(words(renderToStaticMarkup(<StepView tool={step} modules={[]} undoable={false} />)), /Waited for \( sleep 4; echo the long job is over \)/);
});

test("a step that failed says so, and only that one", () => {
  assert.deepEqual(stepsOf("tool-forges").map((t) => t.state), ["done", "done", "failed", "done"]);
  assert.deepEqual(stepsOf("tool-security-scan").map((t) => t.state), ["failed", "failed"]);
  assert.match(renderToStaticMarkup(<StepView tool={stepsOf("tool-forges")[2]} modules={[]} undoable={false} />), /tv-card--error/);
});

test("the picture the engine took of a page stands under its step", () => {
  const [step] = stepsOf("tool-browser");
  assert.equal(step.images?.length, 1);
  assert.match(renderToStaticMarkup(<StepView tool={step} modules={[]} undoable={false} />), /<img[^>]+src="data:image\/webp;base64,/);
});

test("in every recording each step ends, and no step, question or notice shows the engine's name or a value without words", () => {
  const odd = /\bomp\b|oh.my.pi|\bundefined\b|\[object Object\]|\bNaN\b/i;
  for (const file of readdirSync("tests/replay").filter((f) => f.endsWith(".ui.jsonl"))) {
    const id = file.slice(0, -".ui.jsonl".length), asked = new Map<string, Pending>();
    const chat = play(id, (now) => now.pending.forEach((p) => asked.set(p.id, p)));
    for (const { tool, note, text } of chat.turns) {
      if (tool) assert.notEqual(tool.state, "running", `${id}: ${tool.name}`);
      const shown = tool ? opened(tool) : note ? words(renderToStaticMarkup(<NoteLine {...note} text={text} />)) : "";
      if (note?.source !== "notify") assert.doesNotMatch(shown, odd, `${id}: ${tool?.name ?? note?.source}`); // "notify" is an add-on's own line
    }
    for (const pending of asked.values()) assert.doesNotMatch(words(renderToStaticMarkup(<DialogView pending={pending} answer={() => {}} />)), odd, `${id}: ${pending.dialog.type}`);
  }
});

test("each kind of question an add-on asks is a card with its words and choices; one nobody answers goes away by itself", () => {
  const cards: string[] = [], waiting: number[] = [];
  const chat = play("questions", (now, event) => {
    if (event.kind === "dialog") cards.push(renderToStaticMarkup(<DialogView pending={{ ...now.pending.at(-1)!, at: Date.now() }} answer={() => {}} />));
    if (event.kind === "dialogClosed") waiting.push(now.pending.length);
  });
  const want: RegExp[][] = [
    [/Which paper\?/, /the usual one/, /role="radio"[^>]*aria-checked="true"(?:(?!<button).)*A3/s, /Cancel/],
    [/Print now\?/, /Twelve pages go to the printer in the office\./],
    [/Who is it for\?/, /placeholder="a name"/],
    [/The code of the printer/, /type="password"/],
    [/A word for the cover/, /<textarea[^>]*>With best wishes/],
    [/One side or two\?/, /saves paper/, /\(recommended\)/, /What else\?/, /Staple/, /Submit/, /Skip/],
    [/Still there\?/], [/Upper/, /Lower/], [/How many copies\?/, /Answers itself in/],
  ];
  assert.equal(cards.length, want.length);
  want.forEach((all, i) => all.forEach((one) => assert.match(cards[i], one)));
  assert.equal(waiting.length, 3, "three were left to run out");
  assert.deepEqual(chat.pending, []);
  assert.deepEqual(chat.turns.filter((t) => t.note).map((t) => [t.note!.tone, t.text]), [
    ["info", 'Paper A3, print true, for Asha, code of 4 letters, "With best wishes, and thank you", Two; Staple and Holes'], ["warning", "Nobody answered: false, undefined, 1"]]);
});

test("the chat's name, model and thinking level follow what the engine says", () => {
  const seen: unknown[] = [];
  let chat: Chat = { ...NEW_CHAT, view: { thinkingLevel: "high" } as never, thinking: "high" };
  for (const event of recorded("chat-facts")) {
    chat = chatEvent(chat, event, [], 1000);
    const v = chat.view as { sessionName?: string; thinkingLevel?: string; model?: { name?: string } };
    if (event.kind === "sessionChanged" && !event.refresh) seen.push([v.sessionName, v.model?.name, v.thinkingLevel]);
  }
  assert.deepEqual(seen, [["Prices of copper", undefined, "high"], ["Prices of copper", undefined, "low"], ["Prices of copper", "second model", "low"], ["Prices of copper", "second model", "low"], ["Prices of copper", "fixture", "low"]]);
  assert.ok(chat.turns.some((t) => t.text === "Thinking level changed: high → low"));
});

test("a message sent in place of a running answer ends that answer and gets its own", () => {
  const { turns } = play("sent-instead");
  assert.deepEqual(turns.map((t) => [t.role, t.live ?? false]), [["assistant", false], ["notice", false], ["assistant", false]]);
  assert.match(turns.at(-1)!.text, /Only one sentence please/);
});

const NOTES: [log: string, source: string, tone: string, said: string[]][] = [
  ["todo", "todo", "warning", ["2 incomplete todos - reminder 1/3", "Show the todos"]],
  ["ttsr-rule", "rule", "warning", ["Rule applied: no-synthetic"]],
  ["irc-from-helper", "irc", "info", ["pinger"]],
  ["settings-warning", "settings", "warning", ["The warnings about your model settings have changed."]],
  ["extension-error", "extension", "error", ["The price list could not be read"]],
  ["compaction-manual", "compaction", "info", ["Compacted", "Show the summary"]],
  ["compaction-auto-failed", "compaction", "warning", ["Auto-compaction failed"]],
  ["retry-fallback", "model", "info", ["can't answer", "goes on"]],
  ["extension-ui", "notify", "warning", ["Heads up: the build is running"]],
];
test("each notice of the engine is a line in the chat with its own words and weight, what is long behind a press", () => {
  for (const [log, source, tone, said] of NOTES) {
    const line = play(log).turns.find((t) => t.note?.source === source && t.note.tone === tone);
    assert.ok(line, `${log}: no ${source} line`);
    const html = renderToStaticMarkup(<NoteLine {...line.note!} text={line.text} />);
    for (const want of said) assert.ok(words(html).includes(want), `${log}: "${want}" is not in ${words(html)}`);
    assert.match(html, tone === "info" ? /role="status"/ : /role="alert"/, log);
  }
  assert.deepEqual(play("commands").turns.flatMap((t) => (t.role === "notice" && t.report ? [t.text.split("\n")[0]] : [])).slice(-2), ["No CPU samples recorded. Enable `dev.perfSampling` to sample CPU while agent runs are active.", "Directory does not exist: /no/such/folder"]);
});

test("what goes on beside the answer follows the engine: waiting messages, the goal, a helper's cost, a side question, an add-on's lines, the work that is being waited for", () => {
  const over = (id: string, of: (c: Chat) => unknown) => { const seen: string[] = []; play(id, (c) => { const now = JSON.stringify(of(c)); if (now !== seen.at(-1)) seen.push(now); }); return seen.map((x) => JSON.parse(x) as unknown); };
  assert.deepEqual(over("queue-update", (c) => [c.queue.steering, c.queue.followUp]), [[[], []], [[], ["then say it again"]], [["keep it short please"], ["then say it again"]], [[], ["then say it again"]], [[], []]]);
  assert.deepEqual(over("goal-set", (c) => c.plan.goal && [c.plan.goal.text, c.plan.goal.status, c.plan.goal.canPause, c.plan.goal.canResume]), [null, ["Tidy the notes", "active", true, false], ["Tidy the notes", "paused", false, true]]);
  assert.deepEqual(play("helper-tools").helpers.list.map((h) => [h.cost, h.tokens, h.toolCount, h.status]), [[0.00411, 1234, 1, "done"]]);
  const [side] = play("btw").extras.btw;
  assert.deepEqual([side.question, side.status, side.followUps.map((f) => f.question)], ["What is a bond?", "complete", ["And a stock?"]]);
  assert.ok(over("extension-ui", (c) => [c.extras.status.map(([, text]) => text), Object.values(c.extras.widgets).map((w) => w.placement)]).some((x) => JSON.stringify(x) === '[["Build 3 of 5","cache warm"],["aboveEditor","belowEditor"]]'));
  for (const [log, work] of [["advisor-catchup", "Waiting for advisor review"], ["compaction-auto", "Compacting…"], ["retry", "Retrying (1/10)"]]) {
    const rows = over(log, (c) => c.extras.working.map((w) => w.text));
    assert.deepEqual([rows.some((r) => JSON.stringify(r) === JSON.stringify([work])), rows.at(-1)], [true, []], log);
  }
});

test("a picture the model makes stands in the chat, and the reason it gives for a step is said on the step and while it runs", () => {
  const picture = play("picture-by-the-model").turns.find((t) => t.role === "picture");
  assert.match(picture?.image?.mimeType ?? "", /^image\//);
  const said = new Set<string | null>();
  const chat = play("intent-and-stop", (now) => said.add(now.activity));
  assert.ok(said.has("Checking the second line"));
  assert.ok(chat.turns.some((t) => t.tool && opened(t.tool).includes("Checking the second line")));
});

/** The one line of a step that is shut. */
const shut = (tool: StepTool) => words(/<span class="tv-sum">(.*?)<\/span><span class="tv-chev"/s.exec(renderToStaticMarkup(<StepView tool={tool} modules={[]} undoable={false} />))?.[1] ?? "");
const LINES: [log: string, tool: string, lines: string[]][] = [
  ["tool-memory", "learn", ["Kept for later: Quote prices per tonne, not per kilogram."]],
  ["tool-skill", "manage_skill", ['Wrote the skill "price-notes": How we write prices']],
  ["tool-checkpoint", "checkpoint", ["Marked a place to come back to: Find which line names the second letter"]],
  ["tool-checkpoint", "rewind", ["Went back to the marked place, with: The second line of notes.txt names beta"]],
  ["tool-memory-edit", "memory_edit", ["Changed a memory to: The office in Pune closes at 17:00 on Fridays.", "Forgot a memory", "That memory was not found"]],
  ["tool-context-notes", "context_notes", ["Wrote down for itself: Prices are per tonne. Zinc is still missing.", "Read its own notes"]],
  ["tool-security-scan", "security_scan", ["Could not plan a security scan of the whole project", "Could not see how a security scan is going"]],
];
test("a step whose tool has no view of its own says in one plain line what was done; opened it still shows everything", () => {
  for (const [log, name, lines] of LINES) {
    const steps = stepsOf(log).filter((t) => t.name === name);
    assert.deepEqual(steps.map(shut), lines, name);
    for (const step of steps) assert.doesNotMatch(shut({ ...step, state: "running" }), /[{}]/, `${name}, running`);
  }
  const [step] = stepsOf("tool-skill");
  assert.match(words(renderToStaticMarkup(<StepView tool={{ ...step, state: "failed" }} modules={[]} undoable={false} />)), /Could not write the skill.*args action: create body: .* name: price-notes Created managed skill/, "opened: the call and what came back");
  const lesson = { callId: "c", name: "learn", intent: null, state: "done", view: { args: { memory: "Per tonne.", skill: { name: "price-notes", body: "One.\nTwo." }, tags: ["zinc", 2] } } } as StepTool;
  assert.match(words(renderToStaticMarkup(<StepView tool={{ ...lesson, state: "failed" }} modules={[]} undoable={false} />)), /args memory: Per tonne\. skill: name: price-notes body: One\. Two\. tags: - zinc - 2/, "a thing inside a thing is shown too, in words");
  const [odd] = stepsOf("tool-security-scan");
  assert.match(shut({ ...odd, view: { ...odd.view, args: { action: "something new" } } }), /something new/, "what is not known stands as it came");
});

const asked = (dialog: object, more: object = {}) => words(renderToStaticMarkup(<DialogView pending={{ id: "q", dialog, ...more } as Pending} answer={() => {}} />));
const TIMED: [dialog: object, runs: string, over: string][] = [
  [{ type: "select", title: "Which tray?", options: ["Upper", "Lower"], timeoutMs: 30000 }, "Closes by itself in 30 s. Then nothing is chosen.", "The time for this question is over. Nothing was chosen."],
  [{ type: "confirm", title: "Still there?", message: "m", timeoutMs: 30000 }, "Closes by itself in 30 s. That is not a yes.", "The time for this question is over. That was not a yes."],
  [{ type: "input", title: "Name?", placeholder: null, secret: false, timeoutMs: 30000 }, "Closes by itself in 30 s. Then nothing is sent.", "The time for this question is over. Nothing was sent."],
  [{ type: "ask", questions: [{ id: "a", question: "How many?", multi: false, recommended: 0, options: [{ label: "1" }] }], timeoutMs: 30000 }, "Answers itself in 30 s with the recommended choices", "The time for this question is over. The recommended answers are taken."],
];
test("a question with a clock says how long and what happens then; one that waited behind another has only the time that is left, and none when it is over", () => {
  const now = Date.now;
  try {
    Date.now = () => 1_000_000;
    for (const [dialog, runs, over] of TIMED) {
      assert.ok(asked(dialog).includes(runs), asked(dialog));
      assert.ok(asked(dialog, { at: 1_000_000 - 18_000 }).includes("in 12 s"), "it waited 18 seconds behind another card");
      const late = renderToStaticMarkup(<DialogView pending={{ id: "q", dialog, at: 1_000_000 - 30_000 } as unknown as Pending} answer={() => {}} />);
      assert.ok(words(late).includes(over), words(late));
      assert.doesNotMatch(late, /<input|<textarea/, "nothing is left to answer with");
      assert.deepEqual([...late.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]), (dialog as { type: string }).type === "ask" ? [] : ["Close"], "a way out where a no does no harm");
      assert.doesNotMatch(asked({ ...dialog, timeoutMs: undefined }), /by itself|itself in/, "no clock, no words about one");
    }
    assert.ok(asked({ ...TIMED[0][0], timeoutMs: 600_000 }).includes("in 10 min"));
    let chat: Chat = NEW_CHAT;
    chat = chatEvent(chat, { kind: "dialog", id: "first", dialog: TIMED[0][0] } as UiEvent, [], 5_000);
    chat = chatEvent(chat, { kind: "dialog", id: "second", dialog: TIMED[1][0] } as UiEvent, [], 9_000);
    assert.deepEqual(chat.pending.map((p) => (p as { at?: number }).at), [5_000, 9_000], "each keeps when it came");
  } finally { Date.now = now; }
});

test("the Enter that takes a composed word sends nothing, also when it comes after the composing", () => {
  const key = (isComposing: boolean, keyCode: number) => composing({ keyCode, nativeEvent: { isComposing } });
  assert.deepEqual([key(true, 13), key(false, 229), key(false, 13)], [true, true, false]);
});

test("an editor for a short answer says that Enter sends it", () => {
  assert.match(asked({ type: "editor", title: "Why?", prefill: "", enterSends: true }), /Enter sends it\. Shift\+Enter starts a new line\./);
  assert.doesNotMatch(asked({ type: "editor", title: "Why?", prefill: "" }), /Enter/);
});

test("a step whose end never came stops when the run is over and says so; one that comes late is shown after all", () => {
  const begun = { kind: "toolStart", id: "t1", name: "bash", intent: null, view: { args: { command: "ls" } } } as UiEvent;
  const drawn = (chat: Chat) => words(renderToStaticMarkup(<StepView tool={chat.turns.find((t) => t.tool)!.tool!} modules={[]} undoable={false} />));
  for (const end of [{ kind: "agentEnd" }, { kind: "promptResult", id: "p1", status: "completed", settled: true, error: null }, { kind: "closed" }] as UiEvent[]) {
    const over = [begun, end].reduce((c, e) => chatEvent(c, e, [], 1000), NEW_CHAT);
    assert.equal(over.turns.find((t) => t.tool)!.tool!.state, "failed", end.kind);
    assert.match(drawn(over), /Its result did not arrive\./, end.kind);
    const late = chatEvent(over, { kind: "toolEnd", id: "t1", name: "bash", isError: false, view: { result: { content: [{ type: "text", text: "a.txt" }] } } } as UiEvent, [], 1200);
    assert.equal(late.turns.find((t) => t.tool)!.tool!.state, "done");
    assert.equal(late.activity, null, "a late result does not set the chat to work again");
    assert.doesNotMatch(drawn(late), /did not arrive/);
  }
  const waits = [begun, { kind: "agentYielded", awaitingBackgroundWork: true } as UiEvent].reduce((c, e) => chatEvent(c, e, [], 1000), NEW_CHAT);
  assert.equal(waits.turns.find((t) => t.tool)!.tool!.state, "running", "a pause is no end");
  const refused = [begun, { kind: "promptResult", id: null, status: "limit", settled: true, error: null } as UiEvent].reduce((c, e) => chatEvent(c, e, [], 1000), NEW_CHAT);
  assert.equal(refused.turns.find((t) => t.tool)!.tool!.state, "running", "a message the host refused says nothing about a run the AI began by itself");
});

test("the plain line does not say more than is known: a refused change, half a lesson, cleared notes, a step whose result never came", () => {
  const step = (name: string, args: object, more: Partial<StepTool> = {}, details: object = {}): StepTool => ({ callId: "c", name, intent: null, state: "done", view: { args, result: { content: [{ type: "text", text: "t" }], details } }, ...more });
  for (const op of ["update", "forget", "invalidate"]) assert.equal(shut(step("memory_edit", { op, id: "m", content: "x" }, {}, { status: "not_editable" })), "That memory can only be read, so it was not changed", op);
  const skill = { action: "create", name: "n", description: "d", body: "b" };
  assert.equal(shut(step("learn", { memory: "m", skill }, { state: "failed" })), "Not all of this was kept");
  assert.equal(shut(step("learn", { memory: "m" }, { state: "failed" })), "Could not keep for later: m");
  assert.equal(shut(step("context_notes", { text: "" })), "Cleared its own notes");
  assert.equal(shut(step("context_notes", {})), "Read its own notes");
  assert.equal(shut(step("manage_skill", skill, { state: "failed", lost: true, view: { args: skill } })), 'Writing the skill "n": d', "nobody knows whether it was written");
  assert.equal(shut(step("manage_skill", skill, { state: "failed" })), 'Could not write the skill "n": d');
});
