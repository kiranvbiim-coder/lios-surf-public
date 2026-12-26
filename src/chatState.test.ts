import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cameBack } from "./chat/webSteps";
import { chatEvent, endOnly, NEW_CHAT, opening, settled, turnsFromHistory, withField, wokenTurn, type Chat, type Turn } from "./chatState";
import type { HistoryEntry, UiEvent } from "./ipc";
import { setShowsAll } from "./expandAll";

// The closed look is what these tests are about; a new window starts with the work shown.
setShowsAll(false);

const play = (chat: Chat, events: UiEvent[]) => events.reduce((c, e) => chatEvent(c, e, [], 1000), chat);
const recorded = (id: string) => readFileSync(`tests/replay/${id}.ui.jsonl`, "utf8").trim().split("\n").map((l) => { const e = JSON.parse(l); return (e.event ?? e) as UiEvent; });
const told = (c: Chat) => c.turns.map(({ id: _id, ...t }) => t);

test("events of two chats arriving mixed leave each chat as if it had been alone", () => {
  const a = recorded("bash-step"), b = recorded("todo");
  let one = NEW_CHAT, two = NEW_CHAT;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i]) one = chatEvent(one, a[i], [], 1000);
    if (b[i]) two = chatEvent(two, b[i], [], 1000);
  }
  assert.deepEqual(told(one), told(play(NEW_CHAT, a)));
  assert.deepEqual(told(two), told(play(NEW_CHAT, b)));
  assert.ok(one.turns.some((t) => t.tool?.name === "bash") && !one.turns.some((t) => t.tool?.name === "todo") && two.plan.steps.length === 2 && one.plan.steps.length === 0);
  const ids = [...one.turns, ...two.turns].map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length, "no two lines of any chats share a number");
});

test("the end of a turn settles everything that waited, and a question the person skipped is told once", () => {
  const busy = { ...play(NEW_CHAT, [{ kind: "agentStart" }, { kind: "assistantDelta", messageId: "m", text: "Hel" }, { kind: "assistantDelta", messageId: "m", text: "lo" }, { kind: "queue", steering: [], followUp: ["next"] }] as unknown as UiEvent[]), runSince: 5, skippedAsk: true };
  const aborted = { kind: "promptResult", id: null, status: "aborted", settled: true, error: null } as unknown as UiEvent;
  const over = play(busy, [aborted]);
  assert.deepEqual([over.activity, over.runSince, over.pending, over.queue.followUp, over.skippedAsk, over.usageTick], [null, null, [], [], false, 1]);
  assert.deepEqual([over.turns[0].text, over.turns[0].live], ["Hello", false]);
  assert.notEqual(over.turns[1].text, play(NEW_CHAT, [aborted]).turns[0].text);
});

test("a fork goes on in the copy, and an answer that comes while a chat is opening does not choose it", () => {
  const open: Chat = { ...NEW_CHAT, sessionId: "first" };
  assert.equal(withField(open, "view", { sessionId: "copy" }).sessionId, "copy");
  assert.equal(withField(open, "view", null).sessionId, "first");
  assert.equal(withField(opening(open), "view", { sessionId: "first" }).sessionId, null);
});

test("a changed thinking level is told once, whether the footer or the engine said the old one", () => {
  const seen = withField(NEW_CHAT, "view", { thinkingLevel: "low" } as Chat["view"]), change = { kind: "sessionChanged", thinkingLevel: "high", refresh: false } as UiEvent;
  assert.equal(play(seen, [change]).turns.length, 1);
  assert.equal(play(seen, [change, change]).turns.length, 1);
  assert.equal(play(seen, [change]).view?.thinkingLevel, "high");
});

test("opening another conversation empties the chat, and a saved one comes back as finished lines", () => {
  const before = withField(play(NEW_CHAT, recorded("todo")), "sessionId", "s1"), after = opening(before);
  assert.deepEqual([after.sessionId, after.phase, after.turns, after.plan.steps], [null, "starting", [], []]);
  const [said, step] = turnsFromHistory([{ role: "user", text: "Hi" }, { role: "tool", text: "bash", toolId: "c1", failed: true }] as unknown as Parameters<typeof turnsFromHistory>[0]);
  assert.deepEqual([said.text, step.tool?.callId, step.tool?.state], ["Hi", "c1", "failed"]);
  assert.equal(play({ ...before, phase: "failed" }, [{ kind: "closed" } as UiEvent]).phase, "failed", "a chat that could not start keeps saying so");
});

test("the engine's history takes the place of what was read from the file without a line drawn twice", () => {
  const said = (role: string, text: string, more = {}) => ({ role, text, ...more }) as unknown as HistoryEntry;
  const entries = [said("user", "one"), said("tool", "bash", { toolId: "t1" }), said("assistant", "two")];
  const read = { entries, turns: turnsFromHistory(entries) };
  assert.equal(settled(read, structuredClone(entries)), read.turns, "the same words: nothing is drawn again");
  const now = settled(read, [entries[0], entries[1], said("assistant", "two, whole"), said("user", "three")]);
  assert.deepEqual(now.map((t) => t.text), ["one", "", "two, whole", "three"]);
  assert.ok(now[0] === read.turns[0] && now[1] === read.turns[1] && now[2].id === read.turns[2].id && new Set(now.map((t) => t.id)).size === 4);
  assert.deepEqual(settled(read, [said("assistant", "other")]).map((t) => t.text), ["other"], "a line of another kind is a new one");
  assert.deepEqual(settled(null, [entries[0]]).map((t) => t.text), ["one"]);
});
test("a step the AI was still writing when it was stopped goes, and an answer the engine began by itself ends", () => {
  const stopped = play(NEW_CHAT, recorded("intent-and-stop"));
  assert.deepEqual(stopped.turns.flatMap((t) => (t.tool ? [[t.tool.name, t.tool.state]] : [])).filter(([, state]) => state === "running"), []);
  assert.ok(!stopped.turns.some((t) => t.tool?.name === "write"));
  const woken = play(NEW_CHAT, recorded("helper-tools"));
  assert.deepEqual(woken.turns.filter((t) => t.role === "assistant").map((t) => t.live), [false, false]);
});

test("a chat opened again says that its last turn never finished and offers to try again; a chat that is only read does not", () => {
  const saved = [{ role: "user", text: "Hi" }, { role: "ended", text: "Limit reached", failed: true }] as unknown as Parameters<typeof turnsFromHistory>[0];
  const last = turnsFromHistory(saved, true).at(-1)!;
  assert.deepEqual([last.text, last.unfinished, last.note?.tone], ["Limit reached", true, "error"]);
  assert.equal(turnsFromHistory(saved).length, 1);
});

test("two messages of the AI one after the other are two lines, also when nothing stands between them", () => {
  const said = (id: string, text: string) => ({ kind: "assistantDelta", messageId: id, text }) as never;
  let chat: Chat = NEW_CHAT;
  for (const event of [said("m1", "It is still "), said("m1", "running."), said("m2", "The command completed.")]) chat = chatEvent(chat, event, []);
  assert.deepEqual(chat.turns.map((t) => t.text), ["It is still running.", "The command completed."]);
  assert.deepEqual(chat.turns.map((t) => t.live === true), [false, true], "only the newest is still being written");
});

test("the AI's program ends inside a step: nothing goes on turning, and the step does not say that it is done", () => {
  let chat: Chat = NEW_CHAT;
  for (const event of [{ kind: "agentStart" }, { kind: "toolStart", id: "t1", name: "bash", intent: null, view: { args: { command: "sleep 60" } } }, { kind: "closed" }]) chat = chatEvent(chat, event as never, []);
  const step = chat.turns.find((t) => t.role === "tool")!;
  assert.notEqual(step.tool?.state, "running");
  assert.notEqual(step.tool?.state, "done");
});

test("five searches and three pages at once: each step keeps its place, its own light and its own result, and Stop ends them all", () => {
  const all = recorded("tool-web-parallel"), WORDS = ["amber", "basalt", "cedar", "dahlia", "ember", "fjord", "garnet", "heather"];
  const over = all.findIndex((e) => e.kind === "promptResult"), ends = all.flatMap((e, i) => (e.kind === "toolEnd" && i < over ? [i] : []));
  const steps = (chat: Chat) => chat.turns.flatMap((t) => (t.tool ? [t.tool] : []));
  // Just before the slow one comes back, everything else has.
  const before = steps(play(NEW_CHAT, all.slice(0, ends[7])));
  assert.deepEqual(before.map((t) => t.state), ["done", "running", "done", "done", "done", "done", "done", "done"]);
  const first = steps(play(NEW_CHAT, all.slice(0, over + 1)));
  first.forEach((t, n) => {
    assert.ok(JSON.stringify(t.view?.args).includes(WORDS[n]), `step ${n} stands where it was asked for`);
    const result = JSON.stringify(t.view?.result);
    assert.deepEqual(WORDS.filter((w) => result.includes(w)), WORDS[n] === "dahlia" ? [] : [WORDS[n]], `the result of ${WORDS[n]}`);
  });
  assert.deepEqual(first.map(cameBack), [true, true, true, false, true, true, false, true], "the refused search and the page that did not open are not green");
  const stopped = steps(play(NEW_CHAT, all)).slice(8);
  assert.deepEqual(stopped.map((t) => t.state), Array(8).fill("failed"));
});

test("a turn nobody typed is one the person can stop and write into, until it ends", () => {
  const ready: Chat = { ...NEW_CHAT, phase: "ready" };
  const began = play(ready, [{ kind: "agentStart" } as UiEvent]);
  assert.equal(wokenTurn(began), true);
  for (const end of [{ kind: "agentEnd" }, { kind: "agentYielded", awaitingBackgroundWork: true }, { kind: "sessionSettled" }]) assert.equal(wokenTurn(play(began, [end as UiEvent])), false, end.kind);
  assert.equal(wokenTurn(play({ ...ready, phase: "busy" }, [{ kind: "agentStart" } as UiEvent])), false, "a typed turn is the busy phase");
});

test("a long chat's end is for reading only, and helpers' pages are counted with the job's step", () => {
  const tool = (id: number, name: string): Turn => ({ id, role: "tool", text: "", tool: { callId: `c${id}`, name, intent: null, state: "done" } });
  const end = endOnly([{ id: 1, role: "user", text: "q" }, tool(2, "write")]);
  assert.deepEqual([end[0].partial, end[1].tool!.callId, end[1].partial], [true, "", undefined], "no Undo to reach, and the chat says it is a part");
  const chat = { ...NEW_CHAT, turns: [{ id: 1, role: "user" as const, text: "q" }, tool(2, "task"), tool(3, "read")] };
  const page = { name: "Filing", url: "https://example.test/f", kind: "page" };
  const after = chatEvent(chatEvent(chat, { kind: "helperSources", sources: [page] }, []), { kind: "helperSources", sources: [page] }, []);
  assert.deepEqual([after.turns[1].tool!.sources, after.turns[1].tool!.helperPages, after.turns[2].tool!.sources], [[page], true, undefined]);
});
