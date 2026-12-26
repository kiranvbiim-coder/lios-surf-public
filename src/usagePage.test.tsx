import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { appCommandFor } from "./appCommands";
import type { UsedOnDay } from "./ipc";
import { AllChats, YearBack } from "./UsagePage";
import { billed, firstDay, lookBack, money, sums, total, years } from "./usageDaysLogic";

const used = (day: string, folder: string, model: string, micro: number, unpriced = 0): UsedOnDay => ({ day, folder, model, provider: "openrouter", signIn: null, side: 0, calls: 2, input: 100, output: 20, cached: 30, micro, unpriced });
const NOW = new Date(2026, 11, 24, 0, 30);
const LIST = [used("2026-12-24", "notes", "a", 1_250_000), used("2026-12-18", "notes", "b", 0, 2), used("2026-12-17", "shop", "a", 500_000, 1), used("2025-01-01", "shop", "a", 4_000)];

test("seven days are today and the six before it, and every sum has the same total", () => {
  assert.deepEqual([firstDay("7", NOW), firstDay("30", NOW), firstDay("all", NOW)], ["2026-12-18", "2026-11-25", ""]);
  assert.deepEqual(sums(LIST, "day", firstDay("7", NOW), {}).map((s) => s.name), ["2026-12-24", "2026-12-18"]);
  for (const by of ["day", "model", "folder"] as const) assert.deepEqual(total(sums(LIST, by, "", {})), { name: "All", calls: 8, side: 0, tokens: 600, paid: 1_754_000, plan: 0, unsure: 0, unpriced: 3 });
  assert.deepEqual(sums(LIST, "model", "", {}).map((s) => [s.name, s.tokens]), [["a", 450], ["b", 150]]);
});

test("money is what was written: no price is no price, and never nothing to pay", () => {
  const at = (paid: number, unpriced: number) => money({ paid, plan: 0, unsure: 0, unpriced });
  assert.deepEqual([at(0, 3), at(4_000, 0), at(1_250_000, 0), at(1_250_000, 2)], ["No price", "Under $0.01 spent", "$1.25 spent", "$1.25 spent, 2 without a price"]);
  const html = renderToStaticMarkup(<AllChats used={LIST} accounts={{}} now={NOW} />);
  assert.ok(html.includes("$1.75") && html.includes("Thu 24 Dec") && !html.includes("2025"), html);
  assert.ok(renderToStaticMarkup(<AllChats used={[]} accounts={{}} now={NOW} />).includes("Nothing was used"));
});

test("a typed /usage opens this page, though the AI program has a command of that name", () => {
  assert.deepEqual(appCommandFor("usage", [{ name: "usage", source: "builtin" }]), { kind: "screen", tab: "usage" });
});

test("what a subscription covers is never called money and never stands in one sum with it", () => {
  const with_ = (provider: string, signIn: number | null, micro: number): UsedOnDay => ({ ...used("2026-12-24", "notes", "a", micro), provider, signIn });
  const list = [with_("openai-codex", 3, 4_000_000), with_("openrouter", null, 1_000_000), with_("anthropic", 7, 2_000_000), with_("anthropic", 8, 500_000), with_("anthropic", 9, 250_000)];
  const accounts = { anthropic: [{ id: 7, key: false }, { id: 8, key: true }] };
  assert.deepEqual(list.map((u) => billed(u, accounts)), ["plan", "paid", "plan", "paid", "unsure"]);
  assert.deepEqual([billed(with_("anthropic", null, 1), { anthropic: [{ id: 7, key: false }] }), billed(with_("anthropic", null, 1), {})], ["plan", "unsure"]);
  const all = total(sums(list, "day", "", accounts));
  assert.deepEqual([all.paid, all.plan, all.unsure], [1_500_000, 6_000_000, 250_000]);
  assert.equal(money(all), "$1.50 spent, $6.00 worth at list price, not a bill, $0.25 at list price, by a subscription or as a bill");
  const html = renderToStaticMarkup(<AllChats used={[list[0]]} accounts={{}} now={NOW} />);
  assert.ok(html.includes("$4.00 worth at list price, not a bill") && !html.includes("spent.") && !html.includes("usually writes no price"), html);
});

test("what deleted chats used stands together, without a folder or a model", () => {
  const all = [used("2026-12-24", "alpha", "m", 0), used("2026-12-24", "", "", 0), used("2026-12-23", "", "", 0), used("2026-12-24", "", "m", 0)];
  assert.deepEqual(sums(all, "folder", "", {}).map((s) => [s.name, s.calls]), [["Deleted chats", 4], ["alpha", 2], ["No folder", 2]]);
  assert.deepEqual(sums(all, "model", "", {}).map((s) => [s.name, s.calls]), [["Deleted chats", 4], ["m", 4]]);
});
test("naming a chat is no answer", () => {
  const html = renderToStaticMarkup(<AllChats used={[{ ...used("2026-12-24", "notes", "a", 0), side: 3 }]} accounts={{}} now={NOW} />);
  assert.ok(html.includes("2 answers and 3 small jobs"), html);
});

test("a look back counts the days, the longest row of them and what was used most, of one year only", () => {
  const many = (day: string, model: string, calls: number, folder = "notes") => ({ ...used(day, folder, model, 0), calls });
  const list = [many("2026-12-31", "a", 9), many("2026-03-01", "b", 1), many("2026-02-28", "b", 4), many("2026-02-28", "a", 1, "shop"), many("2026-02-27", "b", 2), many("2025-12-31", "c", 99), { ...many("2026-06-01", "d", 0), side: 7 }];
  const back = lookBack(list, 2026)!;
  assert.deepEqual([back.days, back.row, back.fullest.name, back.fullest.calls, back.model.name, back.folder?.name, back.sum.calls], [4, 3, "2026-12-31", 9, "a", "notes", 17]);
  assert.deepEqual(years(list), [2026, 2025]);
  assert.equal(lookBack(list, 2024), null);
  assert.equal(lookBack([many("2026-01-01", "a", 1, "")], 2026)?.folder, null);
  const html = renderToStaticMarkup(<YearBack used={list} now={NOW} />);
  assert.ok(html.includes("4 days") && html.includes("17 answers") && html.includes("3 days"), html);
  assert.ok(renderToStaticMarkup(<YearBack used={[]} now={NOW} />).includes("Nothing to look back on yet"));
});
