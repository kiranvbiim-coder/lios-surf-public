import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Control, found } from "./AllSettings";
import type { SettingDef } from "./ipc";
import { keptFor, keyHint, numberToSave, onScreen } from "./settingEdit";
import { defaultHere, effectHere } from "./settingGroups";

const cost: SettingDef = { type: "number", default: null, description: "" };
const box = (k: string, value: unknown) => renderToStaticMarkup(<Control k={k} def={cost} value={value} onChange={() => {}} />);

test("a number that is not set stands as an empty box, a cost as No limit, and never as 0", () => {
  for (const nothing of [null, undefined]) {
    assert.match(box("session.maxCost", nothing), /placeholder="No limit"/);
    assert.doesNotMatch(box("compaction.reserveTokens", nothing), /value="[^"]|No limit/);
  }
  assert.match(box("session.maxCost", 0), /value="0"/);
});

test("leaving a number box saves only what was typed; an emptied box puts the setting back", () => {
  assert.equal(numberToSave(null, ""), undefined, "in and out of an unset box");
  assert.equal(numberToSave(5, "5"), undefined);
  assert.equal(numberToSave(5, "7"), 7);
  assert.equal(numberToSave(null, "0"), 0);
  assert.equal(numberToSave(5, ""), null);
});

test("a saved key is said to be saved and is not in the page; also where one setting holds several keys", () => {
  const key: SettingDef = { type: "string", default: null, description: "" }, several: SettingDef = { type: "record", default: null, description: "" };
  const of = (k: string, def: SettingDef, value: unknown) => renderToStaticMarkup(<Control k={k} def={def} value={value} onChange={() => {}} />);
  assert.match(of("live.apiKey", key, { saved: true }), /Set \(hidden\)/);
  assert.match(of("live.apiKey", key, null), /Not set/);
  for (const k of ["auth.broker.token", "live.apiKey", "mnemopi.llmApiKey", "hindsight.apiToken", "searxng.token", "searxng.basicPassword", "dev.autoqaPush.token"]) assert.ok(!/<input|<textarea/.test(of(k, key, "planted") + of(k, key, null)), `${k} has a box to write a key in`);
  const shown = of("images.urls.credentials", several, { imgur: "planted-key" });
  assert.ok(!/<input|<textarea/.test(shown) && shown.includes("Set (hidden)") && !shown.includes("planted"));
});

test("the search finds a setting by the name that is shown, its own name or its words", () => {
  const def: SettingDef = { type: "boolean", default: false, description: "Speak to type" };
  for (const words of ["dictation", "STT.", "speak to"]) assert.ok(found("stt.enabled", def, words), words);
  assert.ok(!found("stt.enabled", def, "browser"));
});

test("a setting that changes nothing in this window says so, one that LiOS-Surf sets itself too, and the others never do", () => {
  for (const k of ["theme.dark", "statusLine.preset", "tui.mouse", "display.shimmer", "speech.mode", "recap.enabled", "update.auto", "colorBlindMode"]) assert.match(effectHere(k) ?? "", /no effect in this window/, k);
  for (const k of ["tools.approvalMode", "tools.commands", "mcp.namespaceThreshold", "goal.continuationModes", "dev.autoqa", "telemetry.otlpExportEnabled"]) assert.match(effectHere(k) ?? "", /LiOS-Surf/, k);
  for (const k of ["tui.vimMode", "title.icons", "ask.timeout", "composer.predictionsX", "retry.enabled", "doubleEscapeAction", "treeFilterMode", "goal.enabled", "stt.enabled"]) assert.doesNotMatch(effectHere(k) ?? "", /no effect|LiOS-Surf/, k);
});

test("a setting that is off here until it is chosen is not shown as on", () => {
  assert.equal(defaultHere("tools.intentTracing", { default: true }), true);
  assert.equal(defaultHere("retry.enabled", { default: true }), true);
  assert.equal(defaultHere("defaultThinkingLevel", { default: "high" }), "auto", "LiOS-Surf starts new chats at auto");
  assert.equal(defaultHere("generate_image.enabled", { default: false }), true, "pictures are on in LiOS-Surf");
});

test("a stored key is said to be stored, an empty one is not, and for services their names are told", () => {
  assert.deepEqual([keyHint({ saved: true }), keyHint(""), keyHint({}), keyHint(null)], ["Set (hidden)", "Not set", "Not set", "Not set"]);
  assert.equal(keptFor({ saved: true, names: ["imgur", "s3"] }), "Saved for imgur, s3. Remove takes away all of them.");
  assert.equal(keptFor({ saved: true }), null);
  assert.deepEqual(onScreen("images.urls.credentials", { imgur: "planted" }), { saved: true, names: ["imgur"] });
  assert.deepEqual([onScreen("live.apiKey", "planted"), onScreen("live.apiKey", ""), onScreen("retry.maxRetries", 3)], [{ saved: true }, "", 3]);
});
