import { test } from "node:test";
import assert from "node:assert/strict";
import { draftOf, dueMessage, flushDrafts, forgetDrafts, giveBack, holdSent, loadDraft, movePictures, newChatDraft, onGivenBack, picturesOf, keepPictures, saveDraft, taken, turnedTo, noAi, refused, takeOut } from "./drafts";
import { NEW_CHAT, line, working } from "./chatState";
import { panesShown } from "./Panes";
import { sentMessages, withSent } from "./sentMessages";

const kept = new Map<string, string>();
let writes = 0;
Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { writes++; kept.set(k, v); } } });
const written = () => { flushDrafts(); return JSON.parse(kept.get("lios.drafts.v1") ?? "{}") as Record<string, string>; };

test("a message is sent to the start it was written for, or not at all", () => {
  const waiting = { text: "for the new chat", start: 4, draft: "new:p" };
  assert.equal(dueMessage(waiting, 4, "starting"), "wait");
  assert.equal(dueMessage(waiting, 4, "ready"), "send");
  for (const phase of ["starting", "ready", "busy", "failed"]) assert.equal(dueMessage(waiting, 5, phase), "keep", `another chat was opened, ${phase}`);
  assert.equal(dueMessage(waiting, 4, "failed"), "box");
  assert.equal(dueMessage(waiting, 4, "idle"), "box", "the start was given up");
  assert.equal(dueMessage({ text: "/model", start: 4, draft: "new:p" }, 4, "ready"), "box");
});

test("each chat keeps its own unsent words, and the new chat its own", () => {
  saveDraft("a", "for a"); saveDraft(newChatDraft("p"), "for the new one"); saveDraft("b", "");
  assert.deepEqual([loadDraft("a"), loadDraft("b"), loadDraft(newChatDraft("p")), loadDraft(newChatDraft("q"))], ["for a", "", "for the new one", ""]);
  saveDraft("a", "");
  assert.equal(loadDraft("a"), "");
  for (let n = 0; n < 80; n++) saveDraft(`c${n}`, "x");
  flushDrafts();
  assert.deepEqual([loadDraft("c10"), loadDraft("c79")], ["", "x"]);
  saveDraft("big", "b".repeat(390_000)); flushDrafts(); saveDraft("last", "l".repeat(20_000)); flushDrafts();
  assert.deepEqual([loadDraft("big"), loadDraft("last").length, loadDraft("c79")], ["", 20_000, ""], "what does not fit goes, the oldest first");
  forgetDrafts(["last"]);
  assert.equal(loadDraft("last"), "");
  const setItem = localStorage.setItem;
  localStorage.setItem = () => { throw new Error("full"); };
  saveDraft("a", "typed on"); flushDrafts();
  localStorage.setItem = setItem;
  kept.set("lios.drafts.v1", "damaged");
  assert.equal(loadDraft("a"), "");
});

test("the box writes for the chat being opened, and for the new chat until something is said in it", () => {
  const at = { phase: "ready", opening: null, sessionId: "s", said: true, projectId: "p" };
  assert.equal(draftOf(at), "s");
  assert.equal(draftOf({ ...at, said: false }), "new:p");
  assert.equal(draftOf({ ...at, phase: "starting", opening: "t", sessionId: null, said: false }), "t");
  assert.equal(draftOf({ ...at, phase: "starting", sessionId: null, said: false }), "new:p");
});

test("a chat still works while its helpers, its background work or its command run after the turn", () => {
  const ready = { ...NEW_CHAT, phase: "ready" as const };
  assert.equal(working(ready), false);
  assert.equal(working({ ...ready, phase: "busy" }), true);
  assert.equal(working({ ...ready, activity: "Waiting for background work…" }), true);
  const helper = (status: string) => ({ ...ready, helpers: { ...NEW_CHAT.helpers, list: [{ id: "h", status }] } }) as unknown as typeof ready;
  assert.deepEqual([working(helper("working")), working(helper("done"))], [true, false]);
  const shell = (state: string) => ({ ...ready, turns: [{ ...line("notice", ""), role: "shell", shell: { state } }] }) as unknown as typeof ready;
  assert.deepEqual([working(shell("running")), working(shell("done"))], [true, false]);
});

test("in a narrow window one side pane folds, the one used last stays", () => {
  const both = { left: 260, right: 340, leftOpen: true, rightOpen: true };
  assert.deepEqual(panesShown(both, 1100, "left"), { left: true, right: true });
  assert.deepEqual(panesShown(both, 640, "left"), { left: true, right: false });
  assert.deepEqual(panesShown(both, 640, "right"), { left: false, right: true });
  assert.deepEqual(panesShown({ ...both, rightOpen: false }, 640, "right"), { left: true, right: false });
});

test("typing writes seldom, and leaving the box or closing the window writes everything", () => {
  const before = writes;
  for (let n = 1; n <= 200; n++) saveDraft("fast", "k".repeat(n));
  assert.ok(writes - before <= 1, `${writes - before} writes for 200 keys`);
  assert.equal(loadDraft("fast").length, 200);
  assert.equal(written().fast.length, 200, "what the window writes when it closes");
  saveDraft("fast", "");
  assert.equal(written().fast, undefined);
});

test("a sent message stays written down until the engine has it, and comes back below what was typed since", () => {
  saveDraft("s", "first question");
  holdSent("s", "first question");
  assert.equal(loadDraft("s"), "", "the box is empty");
  assert.equal(written().s, "first question", "closing the app now loses nothing");
  saveDraft("s", "next");
  assert.equal(written().s, "first question\n\nnext");
  taken("s");
  assert.equal(written().s, "next");
  holdSent("s", "next");
  saveDraft("s", "typed meanwhile");
  const told: string[] = [];
  const stop = onGivenBack((chat, text) => told.push(`${chat}: ${text}`));
  giveBack("s", "next");
  stop();
  assert.deepEqual([written().s, told], ["typed meanwhile\n\nnext", ["s: typed meanwhile\n\nnext"]]);
  // Written in one workspace, given back when another is open: it goes to the box it came from.
  holdSent("new:p1", "for the first workspace");
  giveBack("new:p1", "for the first workspace");
  assert.deepEqual([loadDraft("new:p1"), loadDraft("new:p2")], ["for the first workspace", ""]);
  // A queued message that was refused goes below a text that is only in the storage by now.
  saveDraft("q", "half a thought"); flushDrafts(); giveBack("q", "queued");
  assert.equal(loadDraft("q"), "half a thought\n\nqueued");
  // Refused in a chat that has its id by now.
  holdSent("new:p3", "refused"); giveBack("id3", "refused", "new:p3");
  assert.deepEqual([written()["new:p3"], written().id3], [undefined, "refused"]);
});

test("letters typed while a new chat gets its id stay in the box; another chat's box does not get them", () => {
  assert.deepEqual(turnedTo({ chat: "new:p", text: "abc" }, "id9", "new:p"), { chat: "id9", text: "abc" });
  assert.deepEqual(turnedTo({ chat: "new:p", text: "abc" }, "id9", null), { chat: "id9", text: "" });
  assert.deepEqual(turnedTo({ chat: "other", text: "abc" }, "id9", "new:p"), { chat: "id9", text: "" });
});

test("pictures stay with the chat they were added to, go along when it gets its id, and come back with a message that was not taken", () => {
  const one = { mimeType: "image/png", data: "one" }, two = { mimeType: "image/png", data: "two" };
  keepPictures("pa", [one]);
  assert.deepEqual([picturesOf("pa"), picturesOf("pb")], [[one], []]);
  keepPictures(newChatDraft("pics"), [two]);
  movePictures(newChatDraft("pics"), "born");
  assert.deepEqual([picturesOf("born"), picturesOf(newChatDraft("pics"))], [[two], []]);
  keepPictures("pa", []); holdSent("pa", "look at this"); giveBack("pa", "look at this", "pa", [one]);
  assert.deepEqual([loadDraft("pa"), picturesOf("pa")], ["look at this", [one]]);
});

test("a full storage does not stop a message, and the kept messages stay small", () => {
  const { localStorage: real } = globalThis;
  Object.assign(globalThis, { localStorage: { getItem: () => "not json", setItem: () => { throw new Error("QuotaExceededError"); } } });
  try { assert.deepEqual([sentMessages(), withSent(["older"], "now")], [[], ["now", "older"]]); } finally { Object.assign(globalThis, { localStorage: real }); }
  let all: string[] = [];
  for (let n = 0; n < 100; n++) all = withSent(all, `${n}`.padEnd(50_000, "x"));
  assert.equal(all.length, 100, "this window still has them all");
  assert.ok(sentMessages().length === 8 && sentMessages()[0].startsWith("99"), "the newest that fit are kept");
});

test("a line with a key in it is not remembered for the Up key", () => {
  const keyed = ["/mcp add x https://x --header 'X-Api: 1'", "/mcp add x --token abc", "!curl -H 'Authorization: Basic x'", `use ${"sk-"}${"a1".repeat(12)} please`, "Bearer abcdefghijklmnop"];
  for (const line of keyed) assert.deepEqual(withSent(["older"], line), ["older"], line);
  for (const line of ["what is a token?", "/compact", "explain the header of this file"]) assert.equal(withSent(["older"], line)[0], line);
});

test("refused words come back once, with the cursor on a new line behind them, and can be taken out to be sent", () => {
  forgetDrafts(["r"]);
  holdSent("r", "Plan my week");
  refused("r", "Plan my week", "r");
  assert.equal(loadDraft("r"), "Plan my week\n");
  holdSent("r", "Plan my week");
  refused("r", "Plan my week", "r");
  assert.equal(loadDraft("r"), "Plan my week\n", "not twice");
  saveDraft("r", "hi\n"); refused("r", "again", "r");
  assert.equal(loadDraft("r"), "hi\n\nagain\n");
  const heard: string[] = [], stop = onGivenBack((chat, text) => { if (chat === "r") heard.push(text); });
  assert.equal(takeOut("r").text, "hi\n\nagain");
  assert.deepEqual([loadDraft("r"), heard], ["", [""]], "the box on the screen empties with it");
  stop();
  assert.equal(noAi(new Error("Sign in and choose a model in Settings first.")), true);
  assert.equal(noAi("The line is busy."), false);
});
