import assert from "node:assert/strict";
import { test } from "node:test";
import type { Entry } from "../calendar/store";
import { readMailState } from "../mail/store";
import { addNote, dayNow, lookAtMail, type RunNote, tickNote } from "./store";
import { answer, didRows, todays } from "./words";

const memory = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v) };

const zone = "Europe/Berlin", now = Date.parse("2027-03-02T09:20:00+01:00");
const entry = (id: string, start: string, end: string, allDay = false): Entry => ({ id, title: id, start, end, allDay, location: null, busy: true, tentative: false, text: null }) as unknown as Entry;

test("today is what is not over, the next first, and the sentence says what stops LiOS before it", () => {
  const found = todays([entry("over", "2027-03-02T08:00:00+01:00", "2027-03-02T09:00:00+01:00"), entry("tax", "2027-03-02", "2027-03-03", true), entry("call", "2027-03-02T10:00:00+01:00", "2027-03-02T10:30:00+01:00"), entry("tomorrow", "2027-03-03T10:00:00+01:00", "2027-03-03T11:00:00+01:00")], now, zone);
  assert.deepEqual(found.map((t) => [t.id, t.when]), [["call", "10:00"], ["tax", "Today"]]);
  assert.match(found[0].says, /^In 40 minutes/);
  assert.equal(answer({ asking: true, next: found[0], left: 1, blind: false }), "First, answer LiOS: it is waiting. Then 10:00, call.");
  assert.equal(answer({ asking: false, next: undefined, left: 0, blind: true }), "LiOS cannot see your day yet.");
});

test("what jobs did is only what the log holds: a run that goes on is not done, missed days stand once, a deleted job not at all", () => {
  const at = (s: string) => Date.parse(s);
  const run = (job: string, end: RunNote["end"], when: string, day: string | null = null, why: string | null = null): RunNote => ({ job, end, at: at(when), day, why, chat: null });
  const rows = didRows([
    run("cash", "done", "2027-03-02T07:00:00+01:00"), run("on", "begun", "2027-03-02T09:00:00+01:00"), run("gone", "done", "2027-03-02T07:00:00+01:00"),
    run("watch", "not run", "2027-03-02T08:00:00+01:00", "2027-03-01", "LiOS was not open"), run("watch", "not run", "2027-03-02T08:00:01+01:00", "2027-03-02", "LiOS was not open"),
    run("old", "done", "2027-02-20T07:00:00+01:00"), run("cut", "cut off", "2027-03-01T07:00:00+01:00"),
  ], new Map([["cash", "Cash check"], ["on", "Running"], ["watch", "Price watch"], ["old", "Old"], ["cut", "Letter"]]), now, zone);
  assert.deepEqual(rows.map((r) => [r.title, r.when, r.act]), [["Price watch did not run", "Today", "run"], ["Cash check is done", "07:00", null], ["Letter was cut off", "Yesterday", "run"]]);
  assert.equal(rows[0].says, "LiOS was not open. 2 times since yesterday.");
});

test("a note the person ticks away can be put back, and one written by a chat keeps what it had read", () => {
  addNote("  ask   the bank ");
  const back = addNote("call Nora", "ai", "your mail");
  assert.deepEqual(dayNow().notes.map((n) => [n.text, n.by, n.from]), [["ask the bank", "person", undefined], ["call Nora", "ai", "your mail"]]);
  tickNote(dayNow().notes[0].id);
  assert.equal(dayNow().notes.length, 1);
  dayNow().undo!.back();
  assert.deepEqual(dayNow().notes.map((n) => n.text), ["ask the bank", "call Nora"]);
  back();
  assert.deepEqual(JSON.parse(memory.get("lios-day-notes")!).map((n: { text: string }) => n.text), ["ask the bank"]);
});

test("mails of an account that is no longer connected are dropped, and the one connected now is looked at", async () => {
  let address = "a@x.example";
  const asked: ((mails: unknown) => void)[] = [];
  (globalThis as { window?: unknown }).window = { __TAURI_INTERNALS__: { invoke: (command: string) => (command === "mail_state" ? Promise.resolve({ address }) : new Promise((answered) => asked.push(answered))) } };
  await readMailState();
  const first = lookAtMail(address);
  address = "b@x.example";
  await readMailState();
  await lookAtMail(address);
  asked[0]([{ messageId: "<of-a>" }]);
  await first;
  assert.deepEqual([dayNow().mail, dayNow().mailFor, asked.length], [null, "b@x.example", 2]);
  asked[1]([{ messageId: "<of-b>" }]);
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(dayNow().mail?.map((m) => m.messageId), ["<of-b>"]);
});

test("a note the window cannot keep is said in plain words", () => {
  const storage = (globalThis as unknown as { localStorage: { setItem: (k: string, v: string) => void } }).localStorage, was = storage.setItem;
  storage.setItem = () => { throw new Error("QuotaExceededError"); };
  try { assert.throws(() => addNote("one more"), /could not be kept/); } finally { storage.setItem = was; }
});
