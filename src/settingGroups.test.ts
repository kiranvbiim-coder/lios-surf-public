import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CURATED, OTHER, describe, effectHere, groupOf, headingOrder, isSecret, prettyName } from "./settingGroups";
const PRODUCT_WORD = /(?<![\w./-])(?:OMP|oh-my-pi)(?![\w-])|(?<![\w./'"-])omp(?![\w/'"-]|\.\w)/;

const catalog = JSON.parse(readFileSync("engineering/settings-catalog.json", "utf8")).settings as Record<string, { type: string; description?: string }>;
const keys = Object.keys(catalog);

test("every setting of the engine's catalogue is listed under exactly one heading (nothing is hidden)", () => {
  assert.ok(keys.length >= 700);
  const headings = new Map<string, number>();
  for (const k of keys) headings.set(groupOf(k), (headings.get(groupOf(k)) ?? 0) + 1);
  assert.equal([...headings.values()].reduce((a, b) => a + b, 0), keys.length);
  assert.ok(headings.size >= 15 && headings.size <= 45, `headings: ${headings.size}`);
  for (const h of headings.keys()) assert.ok(/^[A-Z][A-Za-z &-]+$/.test(h) && !PRODUCT_WORD.test(h), `heading: ${h}`);
  assert.deepEqual(headingOrder([...headings.keys()]).slice(0, 3), ["Chat", "Look", "Memory & context"]);
  assert.equal(headingOrder([...headings.keys()]).includes(OTHER) ? headingOrder([...headings.keys()]).at(-1) : OTHER, OTHER);
});

test("names and descriptions shown for every setting are plain, and secrets are masked", () => {
  for (const k of keys) {
    assert.ok(prettyName(k).length > 0, k);
    assert.equal(PRODUCT_WORD.test(describe(catalog[k])), false, `${k}: ${describe(catalog[k])}`);
    assert.ok(describe(catalog[k]).length > 0);
  }
  for (const k of ["auth.broker.token", "live.apiKey", "mnemopi.llmApiKey", "hindsight.apiToken", "searxng.basicPassword", "dev.autoqaPush.token"]) assert.equal(isSecret(k), true, k);
  for (const k of ["composer.tokenRate", "compaction.thresholdTokens", "retry.maxRetries", "secrets.enabled"]) assert.equal(isSecret(k), false, k);
  assert.equal(prettyName("retry.maxRetries"), "Max retries");
});

test("a setting that does something in this window is never said to have no effect", () => {
  // Read in the engine: questions are spoken in every mode, a chat with a name gets a better one when the plan changes, folders below are looked through for the prompt, and notices of tools are told.
  for (const k of ["speech.enabled", "speech.voice", "speech.speed", "speech.cloud", "speech.enhanced", "title.refreshOnReplan", "title.generator", "git.childRepoDiscovery", "startup.quiet", "tui.vimMode", "tui.reactions", "input.continueShortcuts"]) { assert.ok(k in catalog, k); assert.doesNotMatch(effectHere(k) ?? "", /no effect/, k); }
  for (const k of ["speech.mode", "title.refreshAfterPrompts", "statusLine.preset", "startup.showSplash", "git.enabled", "theme.dark"]) { assert.ok(k in catalog, k); assert.ok(effectHere(k), k); }
});

test("a setting a person is likely to change says from when on it holds, and one without proof keeps the general sentence", () => {
  const NONE = "This has no effect in this window.", ONCE = "Holds at once, in the open chat too.", CHAT = "Holds from the next chat on; the open chat may take it up sooner.";
  const COST = "Holds at once. A limit set under Usage and limits can take its place.";
  const lines: Record<string, string[]> = {
    [ONCE]: ["tui.vimMode", "doubleEscapeAction", "treeFilterMode", "branchSummary.enabled", "steeringMode", "followUpMode", "goal.enabled", "images.blockImages", "secrets.enabled", "tools.approval",
      "retry.enabled", "retry.maxRetries", "retry.maxDelayMs", "retry.waitForUsageReset", "retry.fallbackOn", "retry.rateLimitWalksChain", "retry.fallbackChains", "retry.fallbackRevertPolicy",
      "retry.usageAwareFallback", "retry.usageReservePct", "retry.usageReservePolicy",
      "compaction.enabled", "compaction.thresholdPercent", "compaction.autoContinue", "compaction.methodOrder", "compaction.idleMethodOrder", "compaction.modelThresholds",
      "images.urls.enabled", "images.urls.backends", "images.urls.options", "tier.openai", "tier.anthropic", "tier.google", "tier.devin",
      "speech.voice", "speech.speed", "stt.enabled", "stt.language", "tts.localVoice", "tts.localSpeed"],
    "Holds from the next message.": ["temperature", "topP", "interruptMode"],
    "Holds from the next helper that starts.": ["tier.subagent"],
    [CHAT]: ["web_search.enabled", "skills.enabled", "personality"],
    [COST]: ["session.warnCost", "session.maxCost"],
    "Until you choose, the AI decides for each task (auto). Holds from the next chat you start; the open chat keeps its level.": ["defaultThinkingLevel"],
    "LiOS-Surf decides this itself: it opens the chat you had open last.": ["autoResume"],
    "An old switch: it does nothing while memory.backend is set, and LiOS-Surf sets that.": ["memories.enabled"],
    "Holds at once. In this window only the questions of the AI are read aloud.": ["speech.enabled"],
    [NONE]: ["steeringTarget", "loop.mode", "loop.conditionTimeoutMs", "input.bareExitOnEmptySession", "input.confirmExit", "input.confirmClear", "input.confirmInterrupt", "input.bareSlashCommands",
      "spelling.typoDetection", "spelling.autocorrect", "spelling.autocomplete", "emojiAutocomplete", "autocompleteMaxVisible", "proseOnlyThinking", "worktree.onStart", "worktree.onExit", "btw.inject",
      "collab.relayUrl", "collab.webUrl", "collab.displayName", "collab.autoStart"],
  };
  for (const [line, named] of Object.entries(lines)) for (const k of named) { assert.ok(k in catalog, k); assert.equal(effectHere(k), line, k); }
  for (const k of Object.values(CURATED).flat()) { assert.ok(k in catalog, k); assert.ok(effectHere(k), `${k}: says nothing`); }
  for (const k of ["memory.backend", "enabledModels", "includeWorkspaceTree", "worktree.clone", "cycleOrder"]) { assert.ok(k in catalog, k); assert.equal(effectHere(k), null, k); }
});
