import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UsageChip, UsageLimitLine } from "./UsageLimit";
import { type UsageLimitView, chipText, dollars, parseDollars, parseLevels, parseMinutes, parseRequests, restartNotes, spendFrom, stopLine, usageLine, warnLine } from "./usageLimitLogic";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ux } from "./uxText";
import { whyNotPlain } from "./uxText.test";

const view = (over: Partial<UsageLimitView> = {}): UsageLimitView => ({ warnCents: 100, stopCents: 300, stopRequests: null, limitedByAdmin: false, canRaise: true, policyProblem: null, ...over });
const noop = async () => {};

test("amounts are read as whole cents inside the range the host accepts, and nothing else", () => {
  assert.deepEqual(parseDollars(" $3.5 "), { ok: true, cents: 350 });
  assert.deepEqual(parseDollars("0.01"), { ok: true, cents: 1 });
  assert.deepEqual(parseDollars("1000"), { ok: true, cents: 100_000 });
  for (const bad of ["", "0", "0.00", "1000.01", "-1", "1e2", "1.234", "abc", "$"]) assert.equal(parseDollars(bad).ok, false, bad);
  assert.equal(dollars(120), "$1.20");
});

test("the reminder must sit below the stop, and the sentence names the field that is wrong", () => {
  assert.deepEqual(parseLevels("1", "3"), { ok: true, warnCents: 100, stopCents: 300, stopRequests: null });
  assert.deepEqual(parseLevels("3", "3"), { ok: false, field: "warn", why: "The reminder must be lower than the stop." });
  const bad = parseLevels("1", "oops");
  assert.ok(!bad.ok && bad.field === "stop");
});

test("empty boxes mean no limit, and nothing is limited unless someone typed a number", () => {
  assert.deepEqual(parseLevels("", ""), { ok: true, warnCents: null, stopCents: null, stopRequests: null });
  assert.deepEqual(parseLevels("", "3", "50"), { ok: true, warnCents: null, stopCents: 300, stopRequests: 50 });
  assert.deepEqual(parseRequests(" 12 "), { ok: true, requests: 12 });
  for (const bad of ["0", "-1", "1.5", "abc", "100001"]) assert.equal(parseRequests(bad).ok, false, bad);
  const worse = parseLevels("", "", "zero");
  assert.ok(!worse.ok && worse.field === "requests" && /whole number of requests/.test(worse.why));
});

test("the screen only reports what the engine reports: a price-based figure, tokens with no price, or nothing", () => {
  assert.equal(usageLine(spendFrom({ cost: 1.2, tokens: { total: 5000 } })), "This chat has used about $1.20 so far.");
  assert.match(usageLine(spendFrom({ cost: 0, tokens: { total: 5000 }, assistantMessages: 4 })), /does not report a price.*made 4 requests/);
  assert.equal(usageLine(spendFrom({ cost: 0, tokens: { total: 5000 }, assistantMessages: 4 }), view({ stopRequests: 10 })), "This chat has made 4 requests to the AI so far.");
  assert.match(usageLine(spendFrom({ cost: 0, tokens: { total: 0 } })), /not used the AI yet/);
  assert.match(usageLine(spendFrom(null)), /not used the AI yet/);
  // A sliver of spend is never shown as $0.00.
  assert.equal(usageLine(spendFrom({ cost: 0.0004, tokens: { total: 9 } })), "This chat has used about $0.01 so far.");
});

test("the calm line quotes the engine's figure against the stop level, and without a figure it still says only what is true", () => {
  assert.equal(warnLine(spendFrom({ cost: 1.2, tokens: { total: 1 } }), view()), "This chat has used about $1.20 of your $3.00 limit.");
  assert.equal(warnLine(spendFrom({ cost: 0, tokens: { total: 1 } }), view()), "This chat is getting close to your AI usage limit.");
});

test("the stop sentence says what happened and the next step, whoever set the limit", () => {
  assert.match(stopLine(view()), /reached its AI usage limit of \$3\.00.*Nothing you asked for was lost.*Raise the limit for this chat/);
  assert.match(stopLine(view({ canRaise: false, limitedByAdmin: true })), /administrator/);
  assert.match(stopLine(view({ canRaise: false, policyProblem: "x" })), /administrator/);
  assert.match(stopLine(view({ canRaise: false })), /Start a new chat/);
});

test("the spend chip says about how much in dollars, or how many requests when there is no price, and says plainly when no limit is set", () => {
  const unset = view({ warnCents: null, stopCents: null });
  assert.equal(chipText(spendFrom({ cost: 0.42, tokens: { total: 900 } }), view()), "About $0.42 used");
  assert.equal(chipText(spendFrom({ cost: 0.42, tokens: { total: 900 } }), unset), "About $0.42 used · No usage limit set");
  assert.equal(chipText(spendFrom({ cost: 0, tokens: { total: 900 }, assistantMessages: 12 }), view({ stopCents: null, warnCents: null, stopRequests: 50 })), "12 of 50 requests");
  assert.equal(chipText(spendFrom({ cost: 0, tokens: { total: 900 }, assistantMessages: 1 }), unset), "1 request · No usage limit set");
  assert.equal(chipText(spendFrom({ cost: 0, tokens: { total: 0 } }), unset), "No usage limit set");
  assert.equal(chipText(spendFrom({ cost: 0, tokens: { total: 0 } }), view()), null, "nothing used and a limit is set: no chip");
  const html = renderToStaticMarkup(createElement(UsageChip, { projectId: "p", sessionId: "s", tick: 1, initial: { view: unset, spend: spendFrom({ cost: 1.05, tokens: { total: 5 } }) } }));
  assert.match(html, /data-testid="usage-chip" title="About \$1\.05 used · No usage limit set\./);
  assert.equal(html.replace(/<[^>]+>/g, ""), "About $1.05 used · No usage limit set");
  const text = html.replace(/<[^>]+>/g, " ");
  assert.equal(whyNotPlain(text.replace(/\$/g, "").replace(/\s+/g, " ")), null, text);
});

test("an advisor's reviews are in the chat's cost and requests", () => {
  const s = spendFrom({ cost: 0.4, assistantMessages: 2, tokens: { total: 9 }, advisorCost: 0.3, advisorRequests: 1 });
  assert.equal(s.costUsd?.toFixed(2), "0.70");
  assert.equal(s.requests, 3);
});

test("the request limit's stop line names its basis in plain words and offers the raise", () => {
  const v = view({ stopCents: null, warnCents: null, stopRequests: 40 });
  assert.match(stopLine(v, "requests"), /^Usage limit based on requests: this chat made its 40 requests, so the AI stopped\. Nothing you asked for was lost\. Raise the limit for this chat/);
  const html = renderToStaticMarkup(createElement(UsageLimitLine, { kind: "stopRequests", projectId: "p", sessionId: "s", onRaised: noop, initial: { view: v, spend: { costUsd: 0, tokens: 9, requests: 40 } } }));
  assert.match(html, /Raise the limit for this chat/);
  const text = html.replace(/<[^>]+>/g, " ");
  assert.equal(whyNotPlain(text.replace(/\s+/g, " ")), null, text);
  assert.match(stopLine(view({ stopRequests: 40, canRaise: false, limitedByAdmin: true }), "requests"), /administrator/);
});

test("the stop line offers the button only when a raise is possible, and none of it names the engine, a flag or a tool", () => {
  const spend = { costUsd: 2.4, tokens: 3000, requests: 3 };
  const can = renderToStaticMarkup(createElement(UsageLimitLine, { kind: "stop", projectId: "p", sessionId: "s", onRaised: noop, initial: { view: view(), spend } }));
  assert.match(can, /Raise the limit for this chat/);
  assert.match(can, /role="alert"/);
  const cannot = renderToStaticMarkup(createElement(UsageLimitLine, { kind: "stop", projectId: "p", sessionId: "s", onRaised: noop, initial: { view: view({ canRaise: false, limitedByAdmin: true }), spend } }));
  assert.doesNotMatch(cannot, /<button/);
  const warn = renderToStaticMarkup(createElement(UsageLimitLine, { kind: "warn", projectId: "p", sessionId: "s", onRaised: noop, initial: { view: view(), spend } }));
  assert.match(warn, /This chat has used about \$2\.40 of your \$3\.00 limit\./);
  for (const html of [can, cannot, warn]) {
    const text = html.replace(/<[^>]+>/g, " ");
    assert.equal(whyNotPlain(text.replace(/\$/g, "").replace(/\s+/g, " ")), null, text);
    assert.doesNotMatch(text, /max-cost|warn-cost|cost_cap|maxCost|token|API/i);
  }
});

test("a raise restarts the chat and says in plain words what happened to work in flight", () => {
  assert.deepEqual(restartNotes(false, 0), []);
  assert.deepEqual(restartNotes(true, 0), ["Work that was still running was stopped so the chat could restart."]);
  assert.deepEqual(restartNotes(false, 1), ["A message that was still waiting to be sent was not sent. Send it again."]);
  assert.deepEqual(restartNotes(true, 3), ["Work that was still running was stopped so the chat could restart.", "3 messages that were still waiting to be sent were not sent. Send them again."]);
  for (const note of restartNotes(true, 3)) assert.equal(whyNotPlain(note), null, note);
});

test("when the signed settings file cannot be checked the person is told why, in the chat chip, the stop line and Settings", () => {
  const sentence = "Your administrator's settings file could not be checked, so a safe limit is in place: about $3 or 200 requests per chat. Ask your administrator to fix the file.";
  assert.equal(ux.usagePolicyProblem, sentence);
  const bad = view({ stopCents: 300, stopRequests: 200, canRaise: false, policyProblem: "x" });
  const chip = renderToStaticMarkup(createElement(UsageChip, { projectId: "p", sessionId: "s", tick: 1, initial: { view: bad, spend: spendFrom({ cost: 0.5, tokens: { total: 5 } }) } }));
  assert.match(chip.replace(/&#x27;/g, "'"), /data-testid="usage-policy-problem"[^>]*>Your administrator's settings file could not be checked/);
  assert.match(stopLine(bad).replace(/&#x27;/g, "'"), /could not be checked, so a safe limit is in place/);
  const text = sentence.replace(/\$/g, "");
  assert.equal(whyNotPlain(text), null, text);
  const quiet = renderToStaticMarkup(createElement(UsageChip, { projectId: "p", sessionId: "s", tick: 1, initial: { view: view(), spend: spendFrom({ cost: 0.5, tokens: { total: 5 } }) } }));
  assert.doesNotMatch(quiet, /usage-policy-problem/);
});

test("the limit's honest guarantee is written where the limit is set", () => {
  assert.match(ux.usageGuarantee, /already started can finish/);
  assert.equal(whyNotPlain(ux.usageGuarantee), null, ux.usageGuarantee);
});

test("the late-report caveat is written where the limit is set", () => {
  assert.match(ux.usageHelpersLate, /reports late/);
  assert.equal(whyNotPlain(ux.usageHelpersLate), null, ux.usageHelpersLate);
  assert.match(readFileSync(join(process.cwd(), "src/UsageLimit.tsx"), "utf8"), /usage-guarantee">\{ux\.usageGuarantee\} \{ux\.usageHelpersLate\}/, "Settings shows it beside the guarantee");
});

test("minutes for one run: whole ones up to a day, empty is no limit", () => {
  assert.deepEqual(["", " 45 ", "1440"].map(parseMinutes), [{ ok: true, minutes: null }, { ok: true, minutes: 45 }, { ok: true, minutes: 1440 }]);
  for (const bad of ["0", "1441", "1.5", "-3", "ten"]) assert.equal(parseMinutes(bad).ok, false, bad);
});
