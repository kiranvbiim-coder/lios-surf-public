import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AdviceCard, adviceSum } from "./AdviceCard";
import { chatEvent, NEW_CHAT, turnsFromHistory } from "./chatState";
import type { Advice, UiEvent } from "./ipc";

const some: Advice[] = [{ text: "Say the date.", severity: "nit" }, { text: "Is March in it?", severity: "concern" }, { text: "The total leaves out March.", severity: "blocker", advisor: "figures" }];
const html = (notes: Advice[]) => renderToStaticMarkup(createElement(AdviceCard, { notes }));

test("all that was said at once is one card, the heaviest first, with its words and who said it", () => {
  const card = html(some), at = (words: string) => card.indexOf(words);
  assert.equal(adviceSum(some), "1 to put right, 1 worth a look, 1 small point");
  assert.ok(at("The total leaves out March.") > 0 && at("The total leaves out March.") < at("Is March in it?") && at("Is March in it?") < at("Say the date."));
  assert.ok(card.includes("To put right · figures"));
});

test("small points alone stay closed, and say how many there are; a note without a weight is shown", () => {
  const small = html([{ text: "Say the date.", severity: "nit" }, { text: "Shorter.", severity: "nit" }]);
  assert.ok(small.includes('aria-expanded="false"') && small.includes("2 small points") && !small.includes("Say the date."));
  assert.ok(html([{ text: "Look again." }]).includes("Look again."));
});

test("live and in a chat opened again the same card stands, and nothing said makes no card", () => {
  const live = chatEvent(NEW_CHAT, { kind: "advice", notes: some } as UiEvent, []).turns, again = turnsFromHistory([{ role: "advice", text: "", view: { notes: some } as never }], true);
  assert.deepEqual([live.map((t) => [t.role, t.advice]), again.map((t) => [t.role, t.advice])], [[["advice", some]], [["advice", some]]]);
  assert.equal(chatEvent(NEW_CHAT, { kind: "advice", notes: [] } as UiEvent, []).turns.length, 0);
});
