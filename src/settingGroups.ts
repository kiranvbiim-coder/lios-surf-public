import { brand } from "./brand";

/** The settings a person is most likely to want, with plain names, in the order shown first. Every other setting of the engine is still listed (nothing is hidden). */
export const CURATED: Record<string, string[]> = {
  "Chat": ["defaultThinkingLevel", "tui.vimMode", "autoResume", "steeringMode", "followUpMode", "hideThinkingBlock", "expandThinkingBlocks", "retry.enabled", "retry.maxRetries"],
  "Look": ["theme.dark", "theme.light", "colorBlindMode", "display.toolActivity", "display.usage.enabled", "display.smoothStreaming"],
  "Memory & context": ["compaction.enabled", "compaction.thresholdPercent", "compaction.autoContinue", "memories.enabled", "recap.enabled"],
  "Tools & planning": ["plan.enabled", "plan.autosave", "goal.enabled", "git.enabled", "web_search.enabled", "skills.enabled", "images.blockImages"],
  "Voice": ["speech.enabled", "speech.voice", "speech.speed", "stt.enabled", "stt.language", "tts.localVoice", "tts.localSpeed"],
  "Cost": ["session.warnCost", "session.maxCost"],
  "Writing style": ["personality", "temperature", "topP"],
};
const CURATED_OF: Record<string, string> = Object.fromEntries(Object.entries(CURATED).flatMap(([s, l]) => l.map((k) => [k, s])));

/** The first part of a setting's name, in plain headings. Anything not listed gets its own name with capitals ("Hindsight"). */
const HEADING: Record<string, string> = {
  auth: "Sign-in and accounts", usage: "Cost", judgment: "Tools & planning", git: "Tools & planning", theme: "Look", composer: "Message box", statusLine: "Look", terminal: "Terminal", images: "Images",
  tui: "Look", display: "Look", btw: "Chat", loop: "Tools & planning", input: "Message box", spelling: "Message box", paste: "Message box", startup: "Starting up", update: "Updates", marketplace: "Extensions",
  magicKeywords: "Message box", completion: "Chat", error: "Chat", ask: "Chat", pty: "Terminal", recap: "Memory & context", session: "Chat", power: "Starting up", prewalk: "Starting up",
  providers: "Models", model: "Models", models: "Models", tier: "Models", retry: "Chat", features: "Tools & planning", live: "Voice", tts: "Voice", speech: "Voice", stt: "Voice", speechgen: "Voice",
  codexResets: "Cost", claudeResets: "Cost", thinkingBudgets: "Models", telemetry: "Privacy", advisor: "Tools & planning", workspace: "Files", contextFiles: "Memory & context", context: "Memory & context",
  contextPromotion: "Memory & context", compaction: "Memory & context", snapcompact: "Memory & context", tools: "Tools & planning", branchSummary: "Memory & context", memory: "Memory & context",
  memories: "Memory & context", sharpshooter: "Memory & context", autolearn: "Memory & context", mnemopi: "Memory & context", hindsight: "Memory & context", ttsr: "Tools & planning",
  edit: "Files", read: "Files", toolInterceptor: "Tools & planning", todo: "Tools & planning", tasks: "Helpers", task: "Helpers", glob: "Files", grep: "Files", astGrep: "Files", astEdit: "Files", find: "Files",
  act: "Tools & planning", debug: "Developer", launch: "Starting up", generate_image: "Images", computer: "Computer control", ratchet: "Tools & planning", archive: "Files", commit: "Git", checkpoint: "Tools & planning",
  fetch: "Web", vault: "Files", github: "Git", gitlab: "Git", web_search: "Web", security: "Privacy", async: "Tools & planning", wait: "Tools & planning", dev: "Developer", ssh: "Remote computers",
  lsp: "Code help", bash: "Commands", bashInterceptor: "Commands", shellMinimizer: "Commands", eval: "Commands", python: "Commands", isolation: "Helpers", worktree: "Git", skills: "Tools & planning",
  commands: "Extensions", extensionHandlers: "Extensions", extensionRenderers: "Extensions", exa: "Web", searxng: "Web", browser: "Browser", disassembler: "Code help", ida: "Code help", ghidra: "Code help",
  binja: "Code help", mcp: "Extensions", secrets: "Privacy", collab: "Helpers", share: "Privacy", stream: "Chat", gc: "Starting up", spotlight: "Tools & planning", plan: "Tools & planning", goal: "Tools & planning",
  title: "Chat", ovnfs: "Files", extensions: "Extensions", cycleOrder: "Models", enabledModels: "Models", disabledProviders: "Models", modelRoleStorage: "Models", modelRoles: "Models", modelPresets: "Models", modelPreset: "Models",
  modelTags: "Models", modelProviderOrder: "Models", setupVersion: "Starting up", symbolPreset: "Look", colorBlindMode: "Look", showHardwareCursor: "Look", steeringMode: "Chat", followUpMode: "Chat",
  interruptMode: "Chat", steeringTarget: "Chat", doubleEscapeAction: "Message box", treeFilterMode: "Chat", autocompleteMaxVisible: "Message box", emojiAutocomplete: "Message box",
};
export const OTHER = "Other settings";
const pretty = (p: string) => p.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

/** The heading a setting is listed under. */
export function groupOf(key: string): string {
  if (CURATED_OF[key]) return CURATED_OF[key];
  const p = key.includes(".") ? key.slice(0, key.indexOf(".")) : key;
  return HEADING[p] ?? (key.includes(".") ? pretty(p) : OTHER);
}

/** Last part of the name, spaced: "retry.maxRetries" -> "Max retries". */
export const prettyName = (k: string): string => pretty(k.includes(".") ? k.slice(k.lastIndexOf(".") + 1) : k).replace(/\b(\w+)\b/g, (w, _a, i) => (i === 0 ? w : w.toLowerCase()));

/** A setting that holds a secret (a key, token, password): shown as dots, never in the clear. */
export const isSecret = (k: string): boolean => /(key|token|password|secret|credentials)$/i.test(k.slice(k.lastIndexOf(".") + 1));

/** What the person reads for one setting: engine text with the engine's product name swapped for ours. */
export const describe = (d: { description?: string }): string => brand(d.description?.trim() || "No description is available for this setting.");

/** Settings of the engine's own terminal screen: over our connection nothing reads them (run mode `rpc-ui`: no screen, no recap). Left out, because they do hold here: speech
 *  (questions are spoken in every mode; only `speech.mode` is the screen's), the better title of a named chat, notices of tools (`startup.quiet`), folders below (`git.childRepoDiscovery`),
 *  the words that mean go on (`input.continueShortcuts`). The next word (`spelling.autocomplete`) is not built here and the app switches it off. */
const TERMINAL = /^(theme|statusLine|terminal|display|recap|plan|update|paste)\.|^speech\.mode$|^startup\.(?!quiet$)|^(completion|error|ask|pty)\.notify$|^tui\.(?!vimMode$|reactions$)|^title\.refreshAfterPrompts$|^composer\.(shape|tokenRate|providerIcon|bar|recallClearedDrafts|prediction(s|Alternatives|TimeoutMs))$|^git\.enabled$|^(symbolPreset|colorBlindMode|showHardwareCursor|hideThinkingBlock|expandThinkingBlocks)$|^(loop|collab)\.|^input\.(?!continueShortcuts$)|^spelling\.(typoDetection|autocorrect|autocomplete)$|^worktree\.on(Start|Exit)$|^btw\.inject$|^(steeringTarget|emojiAutocomplete|autocompleteMaxVisible|proseOnlyThinking)$/;
/** Settings the app gives the engine itself at every start (engine.rs, profile.rs), so what is chosen here is not what holds. */
const OURS: Record<string, string> = {
  "tools.approvalMode": "LiOS-Surf asks for you, whatever is chosen here. Choose it in Your settings, under What the AI may do.",
  "tools.commands": "LiOS-Surf keeps this off, so that every tool is seen by its own name.", "mcp.namespaceThreshold": "LiOS-Surf keeps this at 0, so that no tool of a server is hidden.",
  "goal.continuationModes": "LiOS-Surf sets this, so that a goal goes on by itself.", "dev.autoqa": "LiOS-Surf keeps this off.", "telemetry.otlpExportEnabled": "LiOS-Surf keeps this off: nothing is reported to anybody.",
};
const AT_ONCE = "Holds at once, in the open chat too.", NEXT_MESSAGE = "Holds from the next message.", NEXT_HELPER = "Holds from the next helper that starts.";
/** What stands in the instructions or the list of tools: a new chat is given it, an open one when the engine may send them anew (pin session-tools.ts, `proposeHeadRefresh`). */
const NEXT_CHAT = "Holds from the next chat on; the open chat may take it up sooner.";
const COST = "Holds at once. A limit set under Usage and limits can take its place.";
/** From when on a change holds, for the settings a person most likely changes. Only what was read in the pinned engine or in our own code; every other setting keeps the
 *  general sentence of the page. The engine reads its settings file again while a chat is open (pin main.ts, `startWatching`), so the place that reads a setting decides. */
const WHEN: Record<string, string> = {
  "defaultThinkingLevel": "Until you choose, the AI decides for each task (auto). Holds from the next chat you start; the open chat keeps its level.",
  "autoResume": "LiOS-Surf decides this itself: it opens the chat you had open last.",
  "memories.enabled": "An old switch: it does nothing while memory.backend is set, and LiOS-Surf sets that.",
  "speech.enabled": "Holds at once. In this window only the questions of the AI are read aloud.",
  "session.warnCost": COST, "session.maxCost": COST,
  "temperature": NEXT_MESSAGE, "topP": NEXT_MESSAGE, "interruptMode": NEXT_MESSAGE,
  "tier.subagent": NEXT_HELPER,
  "web_search.enabled": NEXT_CHAT, "skills.enabled": NEXT_CHAT, "personality": NEXT_CHAT,
  ...Object.fromEntries([
    "tui.vimMode", "doubleEscapeAction", "treeFilterMode", "branchSummary.enabled", // read by our own window
    "steeringMode", "followUpMode", "goal.enabled", "images.blockImages", "secrets.enabled", "tools.approval",
    "retry.enabled", "retry.maxRetries", "retry.maxDelayMs", "retry.waitForUsageReset", "retry.fallbackOn", "retry.rateLimitWalksChain", "retry.fallbackChains", "retry.fallbackRevertPolicy", "retry.usageAwareFallback", "retry.usageReservePct", "retry.usageReservePolicy",
    "compaction.enabled", "compaction.thresholdPercent", "compaction.autoContinue", "compaction.methodOrder", "compaction.idleMethodOrder", "compaction.modelThresholds",
    "images.urls.enabled", "images.urls.backends", "images.urls.options", "tier.openai", "tier.anthropic", "tier.google", "tier.devin",
    "speech.voice", "speech.speed", "stt.enabled", "stt.language", "tts.localVoice", "tts.localSpeed",
  ].map((k) => [k, AT_ONCE])),
};
/** The line under a setting where the general sentence of the page is wrong or not enough; `null` for every other one. */
export const effectHere = (k: string): string | null => OURS[k] ?? WHEN[k] ?? (TERMINAL.test(k) ? "This has no effect in this window." : null);

/** What holds while a setting is untouched. Set by LiOS-Surf at the engine's start where the person chose nothing (engine.rs): pictures are on, the thinking
 *  level is auto, and the AI's reason for each step is on by its list and on here too, though the engine alone leaves it off without a screen of its own. */
const OUR_DEFAULTS: Record<string, unknown> = { "generate_image.enabled": true, "defaultThinkingLevel": "auto" };
export const defaultHere = (k: string, def: { default?: unknown }): unknown => (k in OUR_DEFAULTS ? OUR_DEFAULTS[k] : def.default);

/** Headings in display order: the plain ones first (as listed in CURATED), then the rest alphabetically, "Other settings" last. */
export function headingOrder(headings: string[]): string[] {
  const first = Object.keys(CURATED);
  return [...new Set(headings)].sort((a, b) => {
    const ia = first.indexOf(a), ib = first.indexOf(b);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    if (a === OTHER) return 1; if (b === OTHER) return -1;
    return a.localeCompare(b);
  });
}

/** The plain name shown for a setting: ours where we wrote one, otherwise its own name spaced out. */
const NAMES: Record<string, string> = { "tui.vimMode": "Vim keys in the message box", "retry.enabled": "Retry when the model errors", "retry.maxRetries": "Most retries", "compaction.enabled": "Shrink long chats automatically", "compaction.thresholdPercent": "Shrink at this % full", "compaction.autoContinue": "Carry on after shrinking", "memories.enabled": "Remember things between chats", "recap.enabled": "Recap after a break", "plan.enabled": "Plan mode", "plan.autosave": "Save plans", "goal.enabled": "Goals", "git.enabled": "Git help", "web_search.enabled": "Web search", "skills.enabled": "Skills", "images.blockImages": "Never send images", "speech.enabled": "Speech", "speech.voice": "Voice", "speech.speed": "Speaking speed", "stt.enabled": "Dictation", "stt.language": "Dictation language", "tts.localVoice": "Local voice", "tts.localSpeed": "Local speaking speed", "session.warnCost": "Warn when a chat costs more than", "session.maxCost": "Stop a chat at this cost", "theme.dark": "Dark theme", "theme.light": "Light theme", "display.toolActivity": "How much tool activity to show", "display.usage.enabled": "Show usage", "display.smoothStreaming": "Smooth streaming", topP: "Top P", personality: "Personality" };
export const label = (k: string) => NAMES[k] ?? prettyName(k);
