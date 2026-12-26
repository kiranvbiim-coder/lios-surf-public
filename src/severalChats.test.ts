import { test } from "node:test";
import { messagesLately, notePeer } from "./groupsurf/side";
import { tabNames, unwrittenTab } from "./groupsurf/tabs";
import assert from "node:assert/strict";
import { accountKeep, accountKept, accountMoved, endCommand, inRun, watchCommand, nowOpen, type UiEvent } from "./ipc";
import { NEW_CHAT, turnId, type Chat } from "./chatState";
import { atWork, atWorkAs, begunNow, beside, cutNews, broughtFront, finished, frontNews, heard, inFront, letGo, listed, mayGo, ONE_CHAT, placesTaken, renumbered, restOver, roomFor, started, stillBegun, withChat, type Chats } from "./severalChats";

const says = (all: Chats, key: number, ...events: unknown[]) => events.reduce<Chats>((a, e) => heard(a, key, e as UiEvent, []), all);
const ready = (all: Chats, key: number, sessionId: string) => withChat(all, key, (c) => ({ ...c, phase: "ready", sessionId }));
const works = (all: Chats, key: number, text: string) => says(withChat(all, key, (c) => ({ ...c, phase: "busy", turns: [...c.turns, { id: turnId(), role: "user", text }] })), key, { kind: "agentStart" });
const dialog = { kind: "dialog", id: "d", dialog: { type: "approval", tool: "bash", detail: "x", options: ["Approve", "Deny"], toolCallId: null } };
const ended = { kind: "promptResult", id: null, status: "completed", settled: true, error: null };
/** A works beside, B works in front. */
const two = (() => { let all = works(ready(started(ONE_CHAT, 1, "p", { keep: false }), 1, "a"), 1, "Alpha"); all = works(ready(started(all, 2, "q", { keep: true }), 2, "b"), 2, "Beta"); return all; })();

test("what one chat says, asks or ends reaches no other chat, and nothing that is gone", () => {
  const before = two.held[2].chat, after = says(two, 1, { kind: "assistantDelta", messageId: "m", text: "only A" }, dialog, { kind: "queue", steering: ["x"], followUp: [] });
  assert.equal(after.held[2].chat, before, "the other chat is the very same");
  assert.deepEqual([after.held[1].chat.pending.length, after.held[2].chat.pending.length], [1, 0]);
  assert.equal(says(after, 7, dialog), after, "a number nobody holds");
  const gone = renumbered(two, 9);
  assert.equal(says(gone, 2, dialog), gone, "after leaving, late words of the old engine are nobody's");
  assert.equal(inFront(gone), before);
});
test("a chat that is left while it works stays beside; one that does nothing goes", () => {
  assert.deepEqual(Object.keys(two.held), ["1", "2"]);
  const idle = ready(started(ONE_CHAT, 1, "p", { keep: false }), 1, "a"), next = started(idle, 2, "p", { keep: atWork(inFront(idle)) });
  assert.deepEqual(Object.keys(next.held), ["2"]);
  assert.equal(inFront(started(two, 3, "p", { keep: true })).turns.length, 0, "the new one begins empty, not with lines of the one before");
});
test("coming back brings the chat itself, with its open question", () => {
  const asks = says(two, 1, dialog), back = broughtFront(asks, 1, true);
  assert.equal(inFront(back), asks.held[1].chat);
  assert.deepEqual(beside(back).map((b) => [b.key, b.sessionId, b.title, b.waits]), [[2, "b", "Beta", false]]);
  assert.equal(broughtFront(asks, 8, true), asks);
});
test("a chat beside goes when it has nothing left to do, and says how it ended; one that asks or runs a command stays", () => {
  const rest = (all: Chats) => withChat(says(all, 1, ended), 1, (c) => ({ ...c, phase: "ready" }));
  assert.deepEqual(finished(two), []);
  assert.deepEqual(finished(rest(two)).map((n) => [n.key, n.sessionId, n.projectId, n.how]), [[1, "a", "p", "done"]]);
  const front = two.front, both = rest(two); assert.ok(finished(both).every((n) => n.key !== front) && frontNews(both).every((n) => n.key === front), "the chat in front is told apart from those beside");
  assert.deepEqual(finished(says(two, 1, dialog)), []);
  const runs = says(two, 1, { kind: "running", commands: [{ id: "c", command: "sleep 9" }] });
  assert.deepEqual(finished(rest(runs)), [], "a command still runs in it");
  assert.deepEqual(finished(says(two, 1, { kind: "promptResult", id: null, status: "error", settled: true, error: "broke" }, { kind: "closed" })).map((n) => n.how), ["failed"]);
  assert.deepEqual(finished(withChat(says(two, 2, ended), 2, (c) => ({ ...c, phase: "ready" }))), [], "the one in front is seen");
  assert.equal(letGo(two, 2), two, "the one in front is never let go");
});
test("no more engines than the computer carries, counting the idle one in front only when it stays", () => {
  assert.equal(placesTaken(two), 2);
  assert.deepEqual([roomFor(two, 2), roomFor(two, 3)], [false, true]);
  const bIdle = withChat(says(two, 2, ended), 2, (c: Chat) => ({ ...c, phase: "ready" }));
  assert.equal(roomFor(bIdle, 2), true);
  assert.equal(roomFor(ONE_CHAT, 1), true);
});
test("a message that waits goes only when there is room, never while the AI is paused or nobody knows whether it is", () => {
  const w = { projectId: "p", text: "Gamma", draft: "d" }, still = { paused: false, opening: false };
  assert.deepEqual([mayGo(w, two, 2, still), mayGo(w, two, 3, still), mayGo(null, two, 3, still)], [false, true, false]);
  assert.deepEqual([mayGo(w, two, 3, { ...still, paused: true }), mayGo(w, two, 3, { ...still, paused: null }), mayGo(w, two, 3, { ...still, opening: true })], [false, false, false]);
});
test("a window loaded anew says which chats it cut off, by name; one that did nothing is no news", async () => {
  const cut = (run: number, sessionId: string | null, working: boolean, waits = false) => ({ run, projectId: "p", sessionId, working, waits });
  const saved = async () => [{ id: "a", startedAt: "", title: "Price the portfolio", modified: 1 }];
  assert.deepEqual((await cutNews([cut(1, "a", true), cut(2, "b", false, true), cut(3, "idle", false), cut(4, null, true)], saved)).map((n) => [n.sessionId, n.title, n.how]),
    [["a", "Price the portfolio", "stopped"], ["b", "A chat", "stopped"]]);
  assert.equal((await cutNews([cut(1, "a", true)], () => Promise.reject(new Error("no disk")))).length, 1, "a list that cannot be read hides no chat that was cut off");
});
test("a chat the host calls at work already is the one this window holds, or none", () => {
  const runs = new Map([[7, 1], [9, 12]]);
  assert.deepEqual([atWorkAs("atWork:12", runs), atWorkAs("atWork:1", runs), atWorkAs("atWork:2", runs), atWorkAs("full", runs)], [9, 7, null, null]);
});
const goal = (status: string) => ({ kind: "plan", plan: { state: "running", steps: [], goal: { text: "Tidy up", status, canPause: true, canResume: false } } });
test("a goal that goes on between two turns is work, for as long as the host says so, and no longer", () => {
  const rests = withChat(says(two, 1, goal("active"), { kind: "agentEnd" }, ended), 1, (c) => ({ ...c, phase: "ready" })), chat = rests.held[1].chat, now = Date.now();
  assert.equal(atWork(chat), true, "its next turn begins by itself, and may ask something");
  assert.deepEqual(finished(rests), []);
  assert.deepEqual([atWork(chat, now + 19_000), atWork(chat, now + 21_000)], [true, false]);
  assert.ok(Math.abs(restOver(rests, now)! - now - 20_000) < 1000, "the window looks again when it is over");
  for (const over of ["paused", "done", "limit"]) assert.equal(atWork(says(rests, 1, goal(over)).held[1].chat), false, over);
  assert.equal(atWork(says(ready(started(ONE_CHAT, 1, "p", { keep: false }), 1, "a"), 1, goal("active")).held[1].chat), false, "a saved goal nobody took up again");
});
test("a chat whose question is open is at work, as in the host; the card of a Suite's page belongs to no engine", () => {
  const idle = withChat(says(two, 1, ended), 1, (c) => ({ ...c, phase: "ready" }));
  assert.deepEqual([atWork(says(idle, 1, { ...dialog, run: 4 }).held[1].chat), atWork(says(idle, 1, dialog).held[1].chat)], [true, false]);
});
test("a new chat stands in the list from its first words on, and its real entry takes the very same place", () => {
  const saved = (id: string, title: string, modified: number) => ({ id, title, modified, startedAt: "" });
  const old = [saved("o", "Old one", 50)], asNew = [1, 2].reduce((all, k) => withChat(all, k, (c) => ({ ...c, isNew: true })), two);
  const begun = begunNow([], asNew, 100), ids = (found: typeof old) => listed(found, begun, "p").map((x) => [x.id, x.title, x.unsaved === true]);
  assert.deepEqual(ids(old), [["a", "Alpha", true], ["o", "Old one", false]], "only those of this folder");
  assert.deepEqual(ids([saved("a", "Alpha", 200), saved("o", "Old one", 50)]), [["a", "Alpha", false], ["o", "Old one", false]], "no double");
  assert.deepEqual(ids([saved("a", "New conversation", 200)]), [["a", "Alpha", false]], "a file without a name yet does not hide it");
  assert.equal(begunNow(begun, asNew, 300), begun, "nothing new, nothing drawn");
  assert.deepEqual(begunNow([], two, 100), [], "a saved chat that works has its entry");
  // Both in one folder: the first is done first, or the second; nobody changes places.
  const one = { ...asNew, held: { ...asNew.held, 2: { ...asNew.held[2], projectId: "p" } } }, both = begunNow([], one, 100), order = (found: typeof old) => listed(found, both, "p").map((x) => x.id).join();
  assert.deepEqual([order([]), order([saved("a", "Alpha", 200)]), order([saved("b", "Beta", 200)]), order([saved("a", "Alpha", 300), saved("b", "Beta", 200)])], ["b,a", "b,a", "b,a", "b,a"]);
  assert.equal(order([saved("x", "Later", 400), saved("o", "Old", 50)]), "x,b,a,o");
  // One that is neither held nor saved is gone; until its folder was read again it stays, so that nothing blinks.
  const left = letGo(one, 1);
  assert.deepEqual([stillBegun(both, "p", [], left).map((b) => b.id), stillBegun(both, "p", [saved("a", "Alpha", 200)], left).map((b) => b.id), stillBegun(both, "q", [], left).length], [["b"], ["b", "a"], 2]);
});
test("what is asked about the chat in front, or another one, names its engine", async () => {
  const asked: [string, unknown][] = [], w = globalThis as unknown as { window?: unknown };
  w.window ??= globalThis;
  (w.window as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = { invoke: async (cmd: string, args: { run?: number }) => { asked.push([cmd, args?.run]); return null; } };
  nowOpen(7);
  await Promise.all([endCommand("c"), accountKeep("openai", 1), accountKept(), accountMoved(), inRun(3, () => endCommand("d"))]);
  const enough = inRun(4, () => watchCommand("c", () => {})); nowOpen(8); enough();
  assert.deepEqual(asked.splice(5), [["watch_command", 4], ["watch_command", 4]], "the chat that was asked is told that it is enough, also from another one");
  assert.deepEqual(asked, [["end_command", 7], ["account_keep", 7], ["account_kept", 7], ["account_moved", 7], ["end_command", 3]]);
});
test("NEW_CHAT is never changed by any of it", () => assert.deepEqual([NEW_CHAT.turns, NEW_CHAT.pending, NEW_CHAT.sessionId], [[], [], null]));

test("the group's head counts the messages between chats of the last ten minutes only", () => {
  const now = 10_000_000;
  notePeer(now - 700_000); notePeer(now - 599_000); notePeer(now - 1_000);
  assert.equal(messagesLately(now), 2);
  assert.equal(messagesLately(now + 600_000), 0);
});

test("chats of one name are counted, not coded, and a new chat nobody wrote in is found again", () => {
  const tab = (sessionId: string, projectId = "p") => ({ projectId, sessionId, title: "New chat" });
  const tabs = [tab("x1"), tab("x2"), tab("x3", "q")];
  assert.deepEqual([...tabNames(tabs, ONE_CHAT, (id) => id).values()], ["New chat (p)", "New chat 2 (p)", "New chat (q)"]);
  assert.deepEqual([...tabNames(tabs.slice(0, 2), ONE_CHAT, (id) => id).values()], ["New chat", "New chat 2"]);
  const empty = ready(started(two, 3, "p", { keep: true }), 3, "c");
  assert.equal(unwrittenTab([tab("a"), tab("c")], empty, "p")?.sessionId, "c", "the one with words is not taken");
  assert.equal(unwrittenTab([tab("c")], empty, "q"), undefined, "another folder has none");
  assert.equal(unwrittenTab([tab("a"), tab("gone")], empty, "p"), undefined, "a sleeping chat is not known to be empty");
});
