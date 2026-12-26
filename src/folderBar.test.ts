import assert from "node:assert/strict";
import { test } from "node:test";
import { barSays } from "./FolderTrust";
import type { FolderLine, FolderSettings } from "./ipc";

const line = (kind: FolderLine["kind"]): FolderLine => ({ kind, count: 1, words: "", files: [] });
const folder = (kinds: FolderLine["kind"][], more: Partial<FolderSettings> = {}): FolderSettings => ({ lines: kinds.map(line), fingerprint: "f", choice: null, changed: false, ask: true, once: false, tooMuch: false, ...more });

test("a folder with only instructions for the AI is spoken of as that, on or off", () => {
  assert.equal(barSays(folder(["words"]), false), "This folder has its own instructions for the AI. They are off.");
  assert.equal(barSays(folder(["words"], { changed: true }), false), "This folder's instructions for the AI changed since you chose. They are off.");
  assert.equal(barSays(folder(["words"], { ask: false, choice: "trust" }), true), "This folder's own instructions are on.");
  assert.equal(barSays(folder(["programs", "words"]), false), "This folder brings its own settings. They are off.");
});
