import { test } from "node:test";
import assert from "node:assert/strict";
import { withoutAmounts, withoutNames } from "./accountNames";
import { accountName, choice, limitLine, limitWords, movedWords, resetQuestion, usageFor, usageLine, whyWords } from "./accountsLogic";
import type { AccountUsage, SignedIn } from "./ipc";

const NOW = new Date(2026, 11, 22, 12, 0).getTime(), HOUR = 3_600_000;
const account = (id: number, label: string, more: Partial<SignedIn> = {}): SignedIn => ({ id, label, detail: "", active: false, key: false, ...more });
const usage = (who: string | null, more: Partial<AccountUsage> = {}): AccountUsage => ({ provider: "anthropic", account: null, who, limits: [], signInAgain: false, ...more });

test("an account's figures are its own: by number first, then by the name the provider gives, never those of another provider", () => {
  const one = account(1, "one@example.test (Acme)"), two = account(2, "two@example.test"), nameless = account(3, "OAuth credential #3");
  const all = [usage("ONE@example.test"), usage("two@example.test", { provider: "openai-codex" }), usage(null), usage(null, { account: 3 })];
  assert.equal(usageFor(one, "anthropic", all), all[0]);
  assert.equal(usageFor(two, "anthropic", all), null, "the same address at another provider is another account");
  assert.equal(usageFor(account(4, "someone@example.test"), "anthropic", all), null, "a longer address that ends the same");
  assert.equal(usageFor(nameless, "anthropic", all), all[3]);
});

test("a limit says what is left and when it is whole again", () => {
  const limit = (leftPercent: number | null, resetsAt: number | null, usedUp = false) => limitWords({ label: "5 hours", leftPercent, resetsAt, usedUp }, NOW);
  assert.equal(limit(62, NOW + 6 * HOUR), "62% left, new at 18:00");
  assert.equal(limit(100, NOW + 6 * HOUR), "100% left");
  assert.equal(limit(0, NOW + 21 * HOUR, true), "Used up, new tomorrow 09:00");
  assert.equal(limit(0, NOW - 1, true), "Used up", "a time that is over is no promise");
  assert.equal(limit(null, null), "No figure");
  assert.equal(limit(40, NOW + 96 * HOUR), "40% left, new on 26 Dec 12:00");
});

test("an account without figures says why, and a refused sign-in says what to do", () => {
  assert.match(usageLine(null)!, /does not say how much/);
  assert.match(usageLine(usage("a", { signInAgain: true }))!, /Sign in again/);
  assert.equal(usageLine(usage("a", { limits: [{ label: "x", leftPercent: 1, resetsAt: null, usedUp: false }] })), null);
});

test("the account of a chat can be chosen only between browser sign-ins of the model's own provider", () => {
  const two = [account(1, "a"), account(2, "b")];
  assert.equal(choice(two, "anthropic", "anthropic"), "choose");
  assert.equal(choice(two, "anthropic", "openai-codex"), "otherModel");
  assert.equal(choice(two, "anthropic", null), "otherModel");
  assert.equal(choice([account(1, "a"), account(2, "k", { key: true })], "anthropic", "anthropic"), "none");
});

test("with names hidden no name is left, in the list or in a text", () => {
  assert.equal(accountName(account(7, "one@example.test"), 1, true), "Account 2");
  assert.equal(accountName(account(7, " "), 1, false), "Account 2");
  assert.equal(accountName(account(7, "", { key: true }), 0, false), "Key 1");
  const said = "Pinned First.Last+x@mail.example.test to this session; also пример@почта.test.";
  assert.equal(withoutNames(said, true), "Pinned a hidden account to this session; also a hidden account.");
  assert.equal(withoutNames(said, false), said);
});

test("a saved reset is asked about with what it costs", () => {
  const r = { provider: "openai-codex", account: 1, who: null, ready: 2, expiresAt: new Date(NOW + 21 * HOUR).toISOString() };
  assert.equal(resetQuestion("Account 1", r, NOW), "Use one of the 2 saved resets of Account 1? Its limits start fresh now, and the reset is gone. The next one lapses tomorrow 09:00.");
  assert.ok(!resetQuestion("A", { ...r, expiresAt: "soon" }, NOW).includes("lapses"));
  assert.equal(resetQuestion("A", { ...r, ready: 1 }, NOW), "Use the saved reset of A? Its limits start fresh now, and the reset is gone. Unused, it lapses tomorrow 09:00.");
});

test("why another account or model goes on names the account, its limit and the time, never a hidden name", () => {
  const accounts = [account(1, "work@example.test"), account(2, "home@example.test", { active: true })];
  const figures = [usage("work@example.test", { limits: [{ label: "7 days", leftPercent: 30, resetsAt: NOW + 90 * HOUR, usedUp: false }, { label: "5 hours", leftPercent: 0, resetsAt: NOW + 2 * HOUR, usedUp: true }] }), usage("home@example.test", { limits: [{ label: "5 hours", leftPercent: 74, resetsAt: null, usedUp: false }] })];
  const say = (more: object = {}) => whyWords({ provider: "anthropic", accounts, usage: figures, now: NOW, hidden: false, ...more });
  assert.equal(say(), "work@example.test has used up its 5 hour limit, which is new at 14:00. home@example.test answers now and has 74% of its 5 hour limit left.");
  assert.equal(say({ goesOn: "Gemini 4 Pro" }), "work@example.test has used up its 5 hour limit, which is new at 14:00. Gemini 4 Pro goes on until then.");
  assert.ok(!say({ hidden: true })!.includes("@"));
  assert.equal(say({ usage: [] }), null, "nobody says a limit is used up: no reason is made up");
});

test("why another account goes on: who could not answer, who does, and a limit only when it is known to be used up", () => {
  const accounts = [{ id: 11, label: "one@example.test", active: false, key: false, detail: "" }, { id: 12, label: "two@example.test", active: true, key: false, detail: "" }] as unknown as Parameters<typeof movedWords>[0]["accounts"];
  const move = { provider: "anthropic", from: 11, to: 12, at: NOW }, say = (over: object) => movedWords({ move, accounts, usage: null, now: NOW, hidden: false, ...over });
  assert.equal(say({}), "one@example.test could not answer. two@example.test goes on.");
  const of = (limits: object[]) => [{ provider: "anthropic", account: 11, who: "one@example.test", signInAgain: false, limits }] as never;
  assert.match(say({ usage: of([{ label: "5 hours", leftPercent: 0, resetsAt: NOW + 3_600_000, usedUp: true }]) }), /goes on\. Its 5 hour limit is used up, new (at|tomorrow)? ?\d\d:\d\d\.$/);
  assert.equal(say({ usage: of([{ label: "5 hours", leftPercent: 40, resetsAt: null, usedUp: false }]) }), "one@example.test could not answer. two@example.test goes on.");
  assert.ok(say({ move: { ...move, from: 99 } }).startsWith("An account that is signed out now could not answer."));
  assert.ok(!say({ hidden: true }).includes("@"));
});

test("amounts are hidden in the window's own words, and nothing else of them", () => {
  assert.equal(withoutAmounts("This chat has used about $1.20, 3 questions", true), "This chat has used about a hidden amount, 3 questions");
  assert.equal(withoutAmounts("12.4s \u00b7 <$0.01", true), "12.4s \u00b7 a hidden amount");
  assert.equal(withoutAmounts("$1,250.00 of $2,000", false), "$1,250.00 of $2,000");
  assert.ok(!/[\d$]/.test(withoutAmounts("$1,250.00 of $2,000", true)));
});

test("under a used-up limit: the day it is new, unknown said as unknown, and a cut step named", () => {
  const dated = "Account 1 has used up its 30 day limit, which is new on 14 January.";
  assert.equal(limitLine(dated, ""), dated);
  assert.equal(limitLine("Account 1 has used up its 30 day limit.", ""), "Account 1 has used up its 30 day limit. When it is new, the company does not say.");
  assert.equal(limitLine(null, "Sending the mail"), "When it is new, the company does not say. I do not know whether Sending the mail went through. Look before you try again.");
});
