import assert from "node:assert/strict";
import { test } from "node:test";
import catalog from "../../engineering/settings-catalog.json";
import { stepped, ticked } from "./settingsLogic";
import { FIRST, KEYED, OFFERED, REST, USUAL, orderShown, reorder, searchText, secondsOf, webAddress } from "./webLogic";

const T = "web/tavily", D = "web/duckduckgo", around = { keys: [], address: false, free: true, exa: true };

test("the order is read as the engine takes it: the first, then the rest, and its usual ones where nothing is said", () => {
  assert.deepEqual(orderShown({}), USUAL);
  assert.deepEqual(orderShown({ [FIRST]: { web: T } }), [T, ...USUAL]);
  assert.deepEqual(orderShown({ [FIRST]: { web: D } }), [D, ...USUAL.filter((x) => x !== D)]);
  assert.deepEqual(orderShown({ [FIRST]: { web: T }, [REST]: { web: [] } }), [T]);
  assert.deepEqual(orderShown({ [REST]: { web: [D, USUAL[0]] } }), [USUAL[0], D]);
});

test("a change writes the first and the rest, and leaves every other work and list as it is", () => {
  const all = { [FIRST]: { default: "openai/gpt", web: T }, [REST]: { default: ["a/b"], "x/*": { later: 1 }, web: [D, { odd: 1 }] } };
  assert.deepEqual(reorder(all, (l) => stepped(l, null, D, -1)), { [REST]: { default: ["a/b"], "x/*": { later: 1 }, web: [T, { odd: 1 }] }, [FIRST]: { default: "openai/gpt", web: D } });
  assert.deepEqual(reorder({ [FIRST]: { web: T }, [REST]: { web: [D] } }, (l) => ticked(l, null, D, false, 1)), { [REST]: { web: [] }, [FIRST]: { web: T } }, "an empty rest is written");
  assert.deepEqual(reorder(all, (l) => l), {}, "nothing changed, nothing written");
});

test("back at the usual order both are taken away again", () => {
  const moved = reorder({}, (l) => stepped(l, null, USUAL[1], -1));
  assert.deepEqual(moved, { [REST]: { web: [USUAL[0], ...USUAL.slice(2)] }, [FIRST]: { web: USUAL[1] } });
  assert.deepEqual(reorder(moved, (l) => stepped(l, null, USUAL[0], -1)), { [REST]: null, [FIRST]: null });
});

test("one service stays, and what is not understood is neither written over nor put first", () => {
  assert.throws(() => reorder({ [FIRST]: { web: T }, [REST]: { web: [] } }, (l) => ticked(l, null, T, false, 1)));
  for (const all of [{ [FIRST]: ["x"] }, { [FIRST]: { web: 3 } }, { [REST]: { web: "x" } }]) assert.throws(() => reorder(all, (l) => [...l, T]));
  assert.throws(() => reorder({ [FIRST]: { web: T }, [REST]: { web: [{ odd: 1 }] } }, (l) => stepped(l, null, { odd: 1 }, -1)));
  assert.equal(searchText({ odd: 1 }, around), null);
});

test("a service says why it is left out", () => {
  const says = (id: string, more = {}) => searchText(`web/${id}`, { ...around, ...more })!.says ?? "";
  assert.match(says("tavily"), /key/); assert.equal(says("tavily", { keys: ["tavily"] }), ""); assert.equal(says("tavily", { keys: null }), "", "not known yet");
  assert.equal(says("exa"), ""); assert.match(says("exa", { free: false }), /Left out/); assert.equal(says("exa", { free: false, keys: ["exa"] }), "");
  assert.match(says("searxng"), /address/); assert.equal(says("searxng", { address: true, free: false }), "");
  assert.match(says("google", { free: false }), /Left out/);
  for (const id of KEYED) assert.ok(OFFERED.includes(`web/${id}`));
});

test("an address and the seconds are taken only when they are one", () => {
  assert.equal(webAddress(" https://search.example.com/ "), "https://search.example.com"); assert.equal(webAddress(""), null);
  for (const bad of ["search.example.com", "file:///etc", "https://me:secret@example.com", "https://search.example.com/?token=secret", "javascript:1"]) assert.equal(webAddress(bad), undefined, bad);
  assert.equal(secondsOf("60"), 60); for (const bad of ["0", "301", "", "1.5", "x"]) assert.equal(secondsOf(bad), undefined, bad);
  const known = (catalog as { settings?: Record<string, unknown> }).settings ?? (catalog as Record<string, unknown>);
  for (const key of [FIRST, REST, "web_search.enabled", "fetch.enabled", "providers.webKeyless", "providers.webSearchProviderChoice", "providers.webSearchTimeoutSeconds", "searxng.endpoint", "exa.enabled"]) assert.ok(JSON.stringify(known).includes(`"${key}"`), key);
});
