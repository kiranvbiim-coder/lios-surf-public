// Built by scripts/vendor-session-tree.mjs from the engine's source, v19.8.14 b5d5c0788df0edc83b960a1765eae2158de9b53e (MIT, licence in src/vendor/omp-tool-view/LICENSE).
// shims e4a0216b8d03e0d1d97e35bd0bf6a996d962675f68df65c67b41ecff186caa41 body 409ed1bc2cd2867db2c15c3057bfdc62c728ab7a4c64a083b334f38f5ab30077
// Do not edit: build it again.
// shims/index.ts
var clock = 0;
var held = 0;
var effects = [];
function settle() {
  if (held > 0) return;
  held++;
  try {
    for (let before = -1, rounds = 0; before !== clock && rounds < 10; rounds++) {
      before = clock;
      for (const run of effects) run();
    }
  } finally {
    held--;
  }
}
function open(build) {
  effects = [];
  return build();
}
function signal(value) {
  let now = value;
  const read = () => now;
  read.peek = read;
  read.set = (next) => {
    if (!Object.is(next, now)) {
      now = next;
      clock++;
      settle();
    }
  };
  return read;
}
function computed(work) {
  let at = -1;
  let value;
  return () => {
    if (at !== clock) {
      const started = clock;
      value = work();
      at = started;
    }
    return value;
  };
}
function batch(work) {
  held++;
  try {
    return work();
  } finally {
    held--;
    settle();
  }
}
function effect(run) {
  effects.push(run);
  run();
}
var untrack = (work) => work();
var getOwner = () => null;
var runWithOwner = (_, work) => work();
var onCleanup = () => {
};
var jsx = (type, props) => typeof type === "function" ? type(props) : { type, props };
var jsxs = jsx;
var ConversationGraph = () => null;
var conversationGraphShown = () => false;
var currentTheme = () => ({ symbols: { symbol: () => "" } });
var KEYS = {
  "app.interrupt": ["escape"],
  "app.tree.previousBranch": [],
  "app.tree.nextBranch": [],
  "app.tree.graph": ["alt+b"],
  "tui.input.submit": ["enter"],
  "tui.select.up": ["up"],
  "tui.select.down": ["down"],
  "tui.select.pageUp": ["pageUp"],
  "tui.select.pageDown": ["pageDown"],
  "tui.select.confirm": ["enter"],
  "tui.select.cancel": ["escape", "ctrl+c"],
  "tui.editor.cursorLeft": ["left", "ctrl+b"],
  "tui.editor.cursorRight": ["right", "ctrl+f"],
  "tui.editor.cursorWordLeft": ["alt+left", "ctrl+left", "alt+b"],
  "tui.editor.cursorWordRight": ["alt+right", "ctrl+right", "alt+f"],
  "tui.editor.cursorLineStart": ["home", "ctrl+a"],
  "tui.editor.cursorLineEnd": ["end", "ctrl+e"],
  "tui.editor.deleteCharBackward": ["backspace"],
  "tui.editor.deleteCharForward": ["delete", "ctrl+d"],
  "tui.editor.deleteWordBackward": ["ctrl+w", "alt+backspace", "ctrl+backspace", "super+alt+backspace"],
  "tui.editor.deleteWordForward": ["alt+delete", "alt+d", "ctrl+delete"],
  "tui.editor.deleteToLineStart": ["ctrl+u"],
  "tui.editor.deleteToLineEnd": ["ctrl+k"]
};
var idOf = (key) => typeof key === "string" ? key : key.id;
var bindings = {
  keysFor: (action) => KEYS[action] ?? [],
  matches: (key, action) => (KEYS[action] ?? []).includes(idOf(key)),
  matchesId: (id, action) => (KEYS[action] ?? []).includes(id)
};
var getKeybindings = () => bindings;
var matchesAppInterrupt = (key) => bindings.matches(key, "app.interrupt");
var matchesSelectCancel = (key) => bindings.matches(key, "tui.select.cancel");
var selectKeyId = (key) => idOf(key);
var appToolsExpandKeys = () => ["ctrl+o"];
var matchesAnyKey = (key, keys) => keys.includes(idOf(key));
var canonicalKeyId = (id) => id;
var kbdKeys = (id) => id.split("+");
var ActionButton = (props) => ({ type: "button", props });
var keyTitle = (id) => id;
var ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;
var CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
var sanitizeText = (text) => text.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(ANSI, "").replace(CONTROL, "");
var stripControl = sanitizeText;
var DEFAULT_TAB_WIDTH = 3;
var flattenLine = (text) => text.replace(/\s+/g, " ").trim();
var singleLine = (text) => text.replace(/\t/g, " ".repeat(DEFAULT_TAB_WIDTH)).replace(/[\r\n]+/g, " ");
var replaceTabs = (text) => text.replaceAll("	", " ".repeat(DEFAULT_TAB_WIDTH));
var normalizeLineEndings = (text) => text.replaceAll("\r\n", "\n").replace(/\r+/g, " ");
var shortenHomeIn = (text) => text;
var isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
function* segmentGraphemes(text) {
  yield* new Intl.Segmenter(void 0, { granularity: "grapheme" }).segment(text);
}
var Ellipsis = { Unicode: 0, Ascii: 1, None: 2, Omit: 2 };
var truncateToWidth = (text, width) => text.length > width ? `${text.slice(0, Math.max(0, width - 1))}…` : text;
var Bun = { stringWidth: (text) => text.length, stripANSI: (text) => text.replace(ANSI, ""), env: {} };
var homedir = () => "";
var expandWindowsLongPath = (p) => p;
var getWindowsShortPath = (p) => p;
var Flag = { SilentAbort: 33554432, UserInterrupt: 67108864, Abort: 134217728 };
var is = (id, flag) => ((id ?? 0) & 4096) !== 0 && ((id ?? 0) & flag) !== 0;
var createCustomMessage = (customType, content, display, details, timestamp, attribution) => ({ role: "custom", customType, content, display, details, attribution, timestamp: Date.parse(timestamp) });
var providerDisplayName = (provider) => provider;
var lexMarkdown = () => [];
var TurnViews = class {
  blocks(_, messages) {
    return messages;
  }
  toggleExpanded() {
  }
};
function showsAnything(message) {
  if (typeof message.content === "string") return message.content.trim() !== "";
  return Array.isArray(message.content) && message.content.some((b) => b.type !== "text" || !!b.text?.trim());
}
var COLLAB_PROMPT_MESSAGE_TYPE = "collab-prompt";
var never = () => {
  throw new Error("the session tree does not use this");
};

// utils/src/format.ts
var SEC = 1e3;
var MIN = 60 * SEC;
var HOUR = 60 * MIN;
var DAY = 24 * HOUR;
function formatNumber(n, maxFractionDigits) {
  if (n < 1e3) {
    if (maxFractionDigits === void 0 || Number.isInteger(n)) return n.toString();
    return Number(n.toFixed(maxFractionDigits)).toString();
  }
  if (n < 1e4) return `${trim1(n / 1e3)}K`;
  if (n < 999500) return `${Math.round(n / 1e3)}K`;
  if (n < 1e7) return `${trim1(n / 1e6)}M`;
  if (n < 9995e5) return `${Math.round(n / 1e6)}M`;
  if (n < 1e10) return `${trim1(n / 1e9)}B`;
  return `${Math.round(n / 1e9)}B`;
}
function trim1(n) {
  const s = n.toFixed(1);
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

// coding-agent/src/session/compaction/labels.ts
var COMPACTION_LABELS = {
  remote: { pending: "Server compaction", running: "Server compacting", done: "Server compacted" },
  snapcompact: { pending: "Snapcompact", running: "Snapcompacting", done: "Snapcompacted" },
  handoff: { pending: "Handoff", running: "Handing off", done: "Handed off" },
  soft: { pending: "Soft compaction", running: "Soft compacting", done: "Soft compacted" },
  spotlight: { pending: "Spotlight", running: "Spotlighting", done: "Spotlit" },
  shake: { pending: "Shake", running: "Shaking", done: "Shaken" },
  smolscan: { pending: "Smolscan", running: "Smolscanning", done: "Smolscanned" }
};
var GENERIC = { pending: "Compaction", running: "Compacting", done: "Compacted" };
function isCompactionMethod(value) {
  return typeof value === "string" && Object.hasOwn(COMPACTION_LABELS, value);
}
var IDLE_COMPACTION_MARKER_MESSAGE_TYPE = "idle-compaction-marker";
function isTokenCount(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function isIdleCompactionMarkerInfo(value) {
  if (typeof value !== "object" || !value) return false;
  return "method" in value && isCompactionMethod(value.method) && "trigger" in value && (value.trigger === "idle-timer" || value.trigger === "cold-resume" || value.trigger === "model-switch" || value.trigger === "shake") && "tokensBefore" in value && isTokenCount(value.tokensBefore) && (!("tokensAfter" in value) || value.tokensAfter === void 0 || isTokenCount(value.tokensAfter)) && (!("tokensFreed" in value) || value.tokensFreed === void 0 || isTokenCount(value.tokensFreed)) && (!("fallbackFrom" in value) || value.fallbackFrom === void 0 || isCompactionMethod(value.fallbackFrom));
}
function compactionLabel(method, phase, symbols, trigger) {
  const known = isCompactionMethod(method);
  const name = (known ? COMPACTION_LABELS[method] : GENERIC)[phase];
  const glyph = symbols?.symbol(`icon.compact.${known ? method : "generic"}`);
  const label = glyph ? `${glyph} ${name}` : name;
  switch (trigger) {
    case "cold-resume":
      return `${label} ${symbols?.symbol("icon.compact.cold") || "[cold]"}`;
    case "idle-timer":
      return `${label} · while idle`;
    case "model-switch":
      return `${label} · on model switch`;
    default:
      return label;
  }
}
function fallbackLabel(method, fallbackFrom) {
  return isCompactionMethod(fallbackFrom) && fallbackFrom !== method ? ` · fallback from ${COMPACTION_LABELS[fallbackFrom].pending}` : "";
}
function compactionSummaryLabel(summary, symbols) {
  const { method, idle } = summary;
  return compactionLabel(method, "done", symbols, idle?.trigger) + fallbackLabel(method, idle?.fallbackFrom);
}
function formatIdleCompactionLabel(info, symbols) {
  const { trigger, method, fallbackFrom, tokensBefore, tokensAfter, tokensFreed } = info;
  const action = compactionLabel(method, "done", symbols, trigger);
  let delta;
  if (tokensAfter !== void 0 && tokensBefore > 0)
    delta = `${formatNumber(tokensBefore)} → ${formatNumber(tokensAfter)} tokens`;
  else if (tokensFreed !== void 0 && tokensFreed > 0) delta = `${formatNumber(tokensFreed)} tokens freed`;
  else delta = `${formatNumber(tokensBefore)} tokens`;
  return `${action} · ${delta}${fallbackLabel(method, fallbackFrom)}`;
}

// coding-agent/src/session/compaction/types.ts
var SHAKE_DELTA_TYPE = "shake-delta-v1";

// coding-agent/src/session/compaction/transcript-label.ts
function compactionMarkerLabel(details, symbols) {
  return isIdleCompactionMarkerInfo(details) ? formatIdleCompactionLabel(details, symbols) : compactionLabel(void 0, "done", symbols);
}
function shakeDeltaMarker(entry) {
  if (entry.type !== "custom" || entry.customType !== SHAKE_DELTA_TYPE) return void 0;
  const data = entry.data;
  return data && typeof data === "object" && "marker" in data && isIdleCompactionMarkerInfo(data.marker) ? data.marker : void 0;
}
function compactionEntryLabel(entry, symbols) {
  if (entry.type === "compaction") return compactionSummaryLabel(entry, symbols);
  if (entry.type === "custom_message") {
    if (entry.customType === "handoff") return compactionLabel("handoff", "done", symbols);
    if (entry.customType === IDLE_COMPACTION_MARKER_MESSAGE_TYPE)
      return compactionMarkerLabel(entry.details, symbols);
  }
  const marker = shakeDeltaMarker(entry);
  return marker ? formatIdleCompactionLabel(marker, symbols) : void 0;
}

// coding-agent/src/utils/text-width.ts
var SGR_SEQUENCE = /\x1b\[([0-9:;]*)m/g;
var SGR_RESET = "\x1B[0m";
var PRINTABLE_ASCII = /^[\x20-\x7e]*$/;
function ellipsisText(kind) {
  switch (kind) {
    case Ellipsis.Ascii:
      return "...";
    case Ellipsis.Omit:
      return "";
    default:
      return "…";
  }
}
function activeBackground(prefix) {
  let background;
  for (const match of prefix.matchAll(SGR_SEQUENCE)) {
    const params = match[1].split(";");
    for (let i = 0; i < params.length; i++) {
      const raw = params[i];
      if (raw.includes(":")) {
        if (raw.startsWith("48:")) background = `\x1B[${raw}m`;
        continue;
      }
      const code = Number(raw);
      if (raw === "" || code === 0 || code === 49) {
        background = void 0;
      } else if (code === 38 || code === 48) {
        const mode = params[i + 1];
        const extra = mode === "5" ? 2 : mode === "2" ? 4 : 0;
        if (extra > 0 && i + extra < params.length) {
          if (code === 48) {
            background = `\x1B[${params.slice(i, i + extra + 1).join(";")}m`;
          }
          i += extra;
        }
      } else if (code >= 40 && code <= 47 || code >= 100 && code <= 107) {
        background = `\x1B[${code}m`;
      }
    }
  }
  return background;
}
function preserveTruncatedBackground(text, truncated, kind) {
  if (truncated.startsWith(text) || !text.includes("\x1B")) return truncated;
  const ellipsis = ellipsisText(kind);
  const marker = `${SGR_RESET}${ellipsis}`;
  const at = truncated.lastIndexOf(marker);
  if (at < 0) return truncated;
  const suffix = truncated.slice(at + marker.length);
  if (!/^ *$/.test(suffix)) return truncated;
  const prefix = truncated.slice(0, at);
  const background = activeBackground(prefix);
  if (background === void 0) return truncated;
  return `${prefix}${SGR_RESET}${background}${ellipsis}${suffix}\x1B[49m`;
}
function truncateToWidth2(text, maxWidth, ellipsisKind, pad) {
  maxWidth = Math.max(0, maxWidth | 0);
  if (!pad && !text.includes("\x1B]66") && text.length * 3 <= maxWidth) {
    return text;
  }
  if (!pad && text.length <= maxWidth && PRINTABLE_ASCII.test(text)) return text;
  const kind = (typeof ellipsisKind === "string" ? Ellipsis.Omit : ellipsisKind) ?? Ellipsis.Unicode;
  const truncated = truncateToWidth(text, maxWidth, kind, pad ?? false, DEFAULT_TAB_WIDTH);
  return preserveTruncatedBackground(text, truncated, kind);
}

// coding-agent/src/utils/render-utils.ts
var TRUNCATE_LENGTHS = {
  /** Short titles, labels */
  TITLE: 60,
  /** Medium-length content (messages, previews) */
  CONTENT: 80,
  /** Longer content (code, explanations) */
  LONG: 100,
  /** Full line content */
  LINE: 110,
  /** Very short (task previews, badges) */
  SHORT: 40,
  /** Idle recap status line (~40-word LLM reply) */
  RECAP: 280
};
function previewLine(text, maxWidth, ellipsis) {
  return truncateToWidth2(flattenLine(text), maxWidth, ellipsis);
}
var cachedHomeDir;
var cachedHomedir;
function defaultHomeDir() {
  const homedir2 = homedir;
  if (cachedHomeDir === void 0 || cachedHomedir !== homedir2) {
    cachedHomedir = homedir2;
    cachedHomeDir = homedir2();
  }
  return cachedHomeDir;
}
var homePatternCache = /* @__PURE__ */ new Map();
var lastHomePattern;
function homePatternFor(homeDir) {
  if (lastHomePattern?.home === homeDir) return lastHomePattern.pattern;
  const windowsStyle = /^[A-Za-z]:[\\/]/.test(homeDir) || homeDir.startsWith("\\\\");
  const key = `${windowsStyle ? 1 : 0} ${homeDir}`;
  let pattern = homePatternCache.get(key);
  if (pattern === void 0) {
    const home = homeDir.replace(/(?<=[^\\/:])[\\/]+$/, "");
    let escapedHome = RegExp.escape(home);
    if (windowsStyle) {
      const parts = home.replaceAll("/", "\\").split("\\");
      const longHome = expandWindowsLongPath(home);
      const aliases = [longHome, getWindowsShortPath(longHome)].map((alias) => alias.replaceAll("/", "\\").split("\\")).filter((alias) => alias.length === parts.length);
      escapedHome = parts.map((part, index) => {
        const names = [.../* @__PURE__ */ new Set([part, ...aliases.map((alias) => alias[index])])].map(
          (name) => RegExp.escape(name)
        );
        return names.length === 1 ? names[0] : `(?:${names.join("|")})`;
      }).join("[\\\\/]");
    }
    const end = `[\\\\/\\s"'\\x60)\\]},;:<>&|]`;
    pattern = {
      leading: new RegExp(`^${escapedHome}(?=$|[\\\\/])`, windowsStyle ? "i" : ""),
      embedded: new RegExp(
        `[a-zA-Z][a-zA-Z0-9+.-]*://[^\\s"'<>]+|(^|[\\s"'\\x60([{=,:<>&|])(${escapedHome})(?=$|${end})|((?:^|\\s)[*_]{1,3})(${escapedHome})(?=$|${end}|[*_]{1,3}(?=$|[\\s.,;:!?)\\]}"'\\x60]))`,
        windowsStyle ? "gi" : "g"
      ),
      present: new RegExp(escapedHome, windowsStyle ? "i" : ""),
      at: new RegExp(escapedHome, windowsStyle ? "iy" : "y")
    };
    if (homePatternCache.size >= 16) homePatternCache.clear();
    homePatternCache.set(key, pattern);
  }
  lastHomePattern = { home: homeDir, pattern };
  return pattern;
}
function shortenLeadingHome(filePath, pattern) {
  const match = pattern.leading.exec(filePath);
  if (!match) return filePath;
  return `~${filePath.slice(match[0].length).replaceAll((void 0).sep, (void 0).sep)}`;
}
var SEGMENT_OPENERS = "(\"'`[";
function shortenSegment(segment, pattern) {
  const leading = segment.match(/^[("'`[]*/)?.[0] ?? "";
  const trailing = segment.match(/[)"'`,.;:\]]*$/)?.[0] ?? "";
  const end = segment.length - trailing.length;
  if (leading.length >= end) return segment;
  const shortened = shortenLeadingHome(segment.slice(leading.length, end), pattern);
  const normalized = shortened.startsWith("~") ? shortened.replaceAll((void 0).sep, (void 0).sep) : shortened;
  return `${leading}${normalized}${trailing}`;
}
function shortenSegments(text, pattern) {
  const at = pattern.at;
  let out;
  let copied = 0;
  for (let start = 0; start <= text.length; ) {
    let stop = text.indexOf(" ", start);
    if (stop < 0) stop = text.length;
    let i = start;
    while (i < stop && SEGMENT_OPENERS.includes(text[i])) i++;
    if (i < stop) {
      at.lastIndex = i;
      if (text.charCodeAt(i) === 126 || at.test(text)) {
        const segment = text.slice(start, stop);
        const rewritten = shortenSegment(segment, pattern);
        if (rewritten !== segment) {
          out = `${out ?? ""}${text.slice(copied, start)}${rewritten}`;
          copied = stop;
        }
      }
    }
    start = stop + 1;
  }
  return out === void 0 ? text : out + text.slice(copied);
}
var HOME_TEXT_MEMO_LIMIT = 4096;
var HOME_TEXT_MEMO_CHARS = 1 << 22;
var HomeTextMemo = class {
  #derive;
  #entries = /* @__PURE__ */ new Map();
  #chars = 0;
  #home;
  constructor(derive) {
    this.#derive = derive;
  }
  /** The derived text for `source`. */
  get(source) {
    const home = defaultHomeDir();
    if (home !== this.#home) {
      this.#entries.clear();
      this.#chars = 0;
      this.#home = home;
    }
    let text = this.#entries.get(source);
    if (text === void 0) {
      text = this.#derive(source);
      const chars = source.length + text.length;
      if (this.#entries.size >= HOME_TEXT_MEMO_LIMIT || this.#chars + chars > HOME_TEXT_MEMO_CHARS) {
        this.#entries.clear();
        this.#chars = 0;
      }
      this.#entries.set(source, text);
      this.#chars += chars;
    }
    return text;
  }
};
function shortenPath(filePath, homeDir) {
  if (typeof filePath !== "string") {
    return "";
  }
  const home = homeDir ?? defaultHomeDir();
  if (!home) return filePath;
  return shortenLeadingHome(filePath, homePatternFor(home));
}
function shortenEmbeddedPaths(text, homeDir, preserveSeparators = false) {
  const resolvedHome = homeDir ?? defaultHomeDir();
  if (!resolvedHome || resolvedHome.length <= 1) return text;
  const homePattern = homePatternFor(resolvedHome);
  if (!homePattern.present.test(text)) return preserveSeparators ? text : shortenSegments(text, homePattern);
  const textWithShortenedHome = text.replace(
    homePattern.embedded,
    (match, boundary, candidate, emphasis, emphasized) => candidate !== void 0 ? `${boundary}~` : emphasized !== void 0 ? `${emphasis}~` : match
  );
  if (preserveSeparators) return textWithShortenedHome;
  return shortenSegments(textWithShortenedHome, homePattern);
}
function parseStringEncodedPathArray(input) {
  const trimmed = input.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return null;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== "string")) {
    return null;
  }
  return parsed;
}
function toPathList(input) {
  if (typeof input === "string") return parseStringEncodedPathArray(input) ?? [input];
  return input ?? [];
}
function cardLine(value, width) {
  return previewLine(shortenEmbeddedPaths(replaceTabs(sanitizeText(value))), width);
}
var plainLineTexts = new HomeTextMemo((text) => cardLine(text, TRUNCATE_LENGTHS.CONTENT));

// coding-agent/src/modes/view-model/overlays/tree-entry-labels.ts
var SEARCH_TEXT_LIMIT = 200;
function collectToolCalls(roots) {
  const calls = /* @__PURE__ */ new Map();
  const stack = [...roots];
  for (let node = stack.pop(); node; node = stack.pop()) {
    const entry = node.entry;
    const message = entry.type === "message" && isRecord(entry.message) ? entry.message : void 0;
    if (message?.role === "assistant" && Array.isArray(message.content)) {
      for (const block of message.content) {
        if (isRecord(block) && block.type === "toolCall" && typeof block.id === "string") {
          calls.set(block.id, {
            name: String(block.name),
            arguments: isRecord(block.arguments) ? block.arguments : {}
          });
        }
      }
    }
    stack.push(...node.children);
  }
  return calls;
}
function joinTextContent(content, limit = Number.POSITIVE_INFINITY) {
  if (typeof content === "string") return content.length > limit ? content.slice(0, limit) : content;
  if (!Array.isArray(content)) return "";
  let result = "";
  for (const block of content) {
    if (isRecord(block) && block.type === "text" && typeof block.text === "string") {
      result += block.text;
      if (result.length >= limit) return result.slice(0, limit);
    }
  }
  return result;
}
function sanitizeTreeField(value) {
  return sanitizeText(value).replace(/[\r\n\t\u2028\u2029]/g, " ").trim();
}
function advisorTreeDisplay(details) {
  if (!isRecord(details) || !Array.isArray(details.notes)) return { qualifier: "", text: "" };
  const notes = [];
  const advisors = [];
  const severities = [];
  for (const note of details.notes) {
    if (!isRecord(note)) continue;
    if (typeof note.note === "string") notes.push(note.note);
    if (typeof note.advisor === "string") {
      const name = sanitizeTreeField(note.advisor);
      if (name && name !== "default" && !advisors.includes(name)) advisors.push(name);
    }
    if (typeof note.severity === "string") {
      const severity = sanitizeTreeField(note.severity);
      if (severity && !severities.includes(severity)) severities.push(severity);
    }
  }
  return { qualifier: [...advisors, ...severities].join(", "), text: notes.join(" ") };
}
function advisorLabel(qualifier) {
  return qualifier ? `advisor (${qualifier}): ` : "advisor: ";
}
function stripSystemWrapperTags(content) {
  const trimmed = content.trim();
  const opening = /^<(system-[\w-]+)/i.exec(trimmed);
  if (!opening) return content;
  const attributeStart = opening[0].length;
  const firstAttributeCharacter = trimmed[attributeStart];
  if (firstAttributeCharacter !== ">" && !/\s/.test(firstAttributeCharacter ?? "")) return content;
  let quote;
  let openingEnd = -1;
  for (let index = attributeStart; index < trimmed.length; index++) {
    const character = trimmed[index];
    if (quote) {
      if (character === quote) quote = void 0;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === "<") {
      return content;
    } else if (character === ">") {
      openingEnd = index;
      break;
    }
  }
  if (openingEnd === -1 || quote) return content;
  const closingTag = `</${opening[1]}>`;
  const closingStart = trimmed.length - closingTag.length;
  if (closingStart <= openingEnd || trimmed.slice(closingStart).toLowerCase() !== closingTag.toLowerCase()) {
    return content;
  }
  return trimmed.slice(openingEnd + 1, closingStart).trim();
}
function formatToolCall(name, args) {
  switch (name) {
    case "read": {
      const path = shortenPath(String(args.path || args.file_path || ""));
      const offset = args.offset;
      const limit = args.limit;
      let display = path;
      if (offset !== void 0 || limit !== void 0) {
        const start = offset ?? 1;
        const end = limit !== void 0 ? start + limit - 1 : "";
        display += `:${start}${end ? `-${end}` : ""}`;
      }
      return `[read: ${display}]`;
    }
    case "write":
      return `[write: ${shortenPath(String(args.path || args.file_path || ""))}]`;
    case "edit":
      return `[edit: ${shortenPath(String(args.path || args.file_path || ""))}]`;
    case "bash": {
      const rawCmd = String(args.command || "");
      const cmd = rawCmd.replace(/[\n\t]/g, " ").trim().slice(0, 50);
      return `[bash: ${cmd}${rawCmd.length > 50 ? "..." : ""}]`;
    }
    case "grep": {
      const pattern = String(args.pattern || "");
      const input = typeof args.paths === "string" || Array.isArray(args.paths) ? args.paths : typeof args.path === "string" ? args.path : void 0;
      const paths = toPathList(input);
      return `[grep: /${pattern}/ in ${shortenPath(paths.length > 0 ? paths.join(", ") : ".")}]`;
    }
    case "glob": {
      const input = typeof args.path === "string" ? args.path : typeof args.paths === "string" || Array.isArray(args.paths) ? args.paths : void 0;
      const paths = toPathList(input);
      return `[glob: ${shortenPath(paths.length > 0 ? paths.join(", ") : ".")}]`;
    }
    case "ls":
      return `[ls: ${shortenPath(String(args.path || "."))}]`;
    default: {
      const json = JSON.stringify(args);
      return `[${name}: ${json.slice(0, 40)}${json.length > 40 ? "..." : ""}]`;
    }
  }
}
function modelUsageLabel(entry) {
  const purpose = sanitizeTreeField(String(entry.purpose ?? ""));
  const role = sanitizeTreeField(typeof entry.role === "string" ? entry.role : "");
  const provider = sanitizeTreeField(String(entry.provider ?? ""));
  const model = sanitizeTreeField(String(entry.model ?? ""));
  return `[model usage: ${purpose} ${role ? `${role} ` : ""}${provider}/${model}]`;
}
function serviceTierLabel(serviceTier) {
  const tiers = isRecord(serviceTier) ? Object.entries(serviceTier).map(([family, tier]) => `${family}:${tier}`).join(" ") : "(default)";
  return `[service tier: ${tiers}]`;
}
function entrySearchText(entry, label) {
  const record = entry;
  const parts = [];
  if (label) parts.push(label);
  const marker = shakeDeltaMarker(record);
  if (marker) parts.push(marker.method, formatIdleCompactionLabel(marker));
  else {
    const action = compactionEntryLabel(record);
    if (action) parts.push(action);
  }
  switch (record.type) {
    case "message": {
      const message = isRecord(record.message) ? record.message : {};
      parts.push(String(message.role));
      if (message.content) parts.push(joinTextContent(message.content, SEARCH_TEXT_LIMIT));
      if (message.role === "bashExecution" && typeof message.command === "string" && message.command) {
        parts.push(message.command);
      }
      break;
    }
    case "custom_message": {
      parts.push(String(record.customType));
      if (record.customType === "advisor") {
        const { qualifier, text } = advisorTreeDisplay(record.details);
        if (qualifier) parts.push(qualifier);
        if (text) parts.push(text);
      } else {
        const content = stripSystemWrapperTags(joinTextContent(record.content)).slice(0, SEARCH_TEXT_LIMIT);
        if (content) parts.push(content);
      }
      break;
    }
    case "compaction":
      parts.push("compaction");
      break;
    case "branch_summary":
      parts.push("branch summary", String(record.summary));
      break;
    case "model_change":
      parts.push("model", String(record.model));
      break;
    case "model_usage":
      parts.push(
        "model usage",
        sanitizeTreeField(String(record.purpose ?? "")),
        sanitizeTreeField(typeof record.role === "string" ? record.role : ""),
        sanitizeTreeField(String(record.provider ?? "")),
        sanitizeTreeField(String(record.model ?? ""))
      );
      break;
    case "thinking_level_change":
      parts.push("thinking", String(record.thinkingLevel ?? "off"));
      break;
    case "model_preset":
      parts.push("model preset", sanitizeTreeField(String(record.preset ?? "none")));
      break;
    case "custom":
      parts.push("custom", String(record.customType));
      break;
    case "label":
      parts.push("label", typeof record.label === "string" ? record.label : "");
      break;
    case "sampling_change":
      parts.push("sampling change");
      break;
    case "service_tier_change":
      parts.push("service tier");
      if (isRecord(record.serviceTier)) {
        const serviceTier = record.serviceTier;
        for (const family in serviceTier) {
          const tier = serviceTier[family];
          if (tier) parts.push(family, String(tier));
        }
      }
      break;
    case "title_change":
      parts.push("title", String(record.title));
      break;
    case "mode_change":
      parts.push("mode", String(record.mode));
      break;
    case "credential_pin":
      parts.push("credential pin", String(record.provider));
      break;
    case "ttsr_injection":
      parts.push("ttsr injection", ...Array.isArray(record.injectedRules) ? record.injectedRules.map(String) : []);
      break;
    case "reset_boundary":
      parts.push("reset boundary");
      break;
    case "session_init":
      parts.push("session init");
      break;
  }
  return parts.join(" ");
}

// coding-agent/src/session/transcript/messages.ts
var SKILL_PROMPT_MESSAGE_TYPE = "skill-prompt";
var BTW_INJECT_MESSAGE_TYPE = "btw-inject";
var DEFAULT_CUSTOM_MESSAGE_TYPE = "custom-message";
var SILENT_ABORT_MARKER = "__omp.silent_abort__";
function isSilentAbort(message) {
  return is(message.errorId, Flag.SilentAbort) || message.errorMessage === SILENT_ABORT_MARKER;
}
var USER_INTERRUPT_LABEL = "Interrupted by user";
var AGENT_KILL_LABEL = "Stopped by parent agent";
function isInterruptReason(reason) {
  return reason === USER_INTERRUPT_LABEL || reason === AGENT_KILL_LABEL;
}
function isUserInterruptAbort(message) {
  return is(message.errorId, Flag.UserInterrupt) || isInterruptReason(message.errorMessage);
}
function shouldRenderAbortReason(message) {
  return !isSilentAbort(message) && !isUserInterruptAbort(message);
}
var GENERIC_ABORT_SENTINEL = "Request was aborted";
function resolveAbortLabel(message, retryAttempt = 0) {
  const genericAbort = is(message.errorId, Flag.Abort) || !message.errorMessage || message.errorMessage === GENERIC_ABORT_SENTINEL || isSilentAbort(message);
  if (!genericAbort) {
    return message.errorMessage;
  }
  if (retryAttempt > 0) {
    return `Aborted after ${retryAttempt} retry attempt${retryAttempt > 1 ? "s" : ""}`;
  }
  return "Operation aborted";
}
function isCustomMessageContent(content) {
  return typeof content === "string" || Array.isArray(content);
}
function normalizeCustomMessageContent(content) {
  return isCustomMessageContent(content) ? content : "";
}
function normalizeCustomMessageType(customType) {
  return typeof customType === "string" && customType.length > 0 ? customType : DEFAULT_CUSTOM_MESSAGE_TYPE;
}
function normalizeCustomMessageAttribution(attribution) {
  return attribution === "user" ? "user" : "agent";
}
function isCustomMessagePayloadObject(payload) {
  return payload !== null && typeof payload === "object" && !Array.isArray(payload);
}
function normalizeCustomMessagePayload(payload) {
  if (typeof payload === "string") {
    return {
      customType: DEFAULT_CUSTOM_MESSAGE_TYPE,
      content: payload,
      display: true,
      attribution: "agent"
    };
  }
  if (!isCustomMessagePayloadObject(payload)) {
    const content = payload === void 0 || payload === null ? "" : String(payload);
    return {
      customType: DEFAULT_CUSTOM_MESSAGE_TYPE,
      content,
      display: content.length > 0,
      attribution: "agent"
    };
  }
  return {
    customType: normalizeCustomMessageType(payload.customType),
    content: normalizeCustomMessageContent(payload.content),
    display: typeof payload.display === "boolean" ? payload.display : false,
    details: payload.details,
    attribution: normalizeCustomMessageAttribution(payload.attribution),
    ...payload.excludeFromContext === true ? { excludeFromContext: true } : {}
  };
}
function isUserInvokedSkillPrompt(message) {
  return message.customType === SKILL_PROMPT_MESSAGE_TYPE && message.attribution === "user";
}
function isUserTurnInitiator(message) {
  return isUserInvokedSkillPrompt(message) || (message.customType === COLLAB_PROMPT_MESSAGE_TYPE || message.customType === BTW_INJECT_MESSAGE_TYPE) && message.attribution === "user";
}

// coding-agent/src/session/transcript/skill-title-input.ts
function skillPromptTitleInput(input) {
  const chip = input.queueChipText?.trim();
  if (chip) return chip;
  const prompt = input.prompt?.trim();
  if (prompt) return prompt;
  const name = input.name?.trim();
  const args = input.args?.trim();
  if (name && args) return `/skill:${name} ${args}`;
  if (name) return `/skill:${name}`;
  return args ?? "";
}
function titleTextFromSkillPrompt(message) {
  if (message.role !== "custom" || message.customType !== "skill-prompt" || message.attribution !== "user") {
    return void 0;
  }
  let name;
  let args;
  let prompt;
  let queueChipText;
  if (message.details && typeof message.details === "object") {
    const details = message.details;
    if (typeof details.name === "string") name = details.name;
    if (typeof details.args === "string") args = details.args;
    if (typeof details.prompt === "string") prompt = details.prompt;
    if (typeof details.__queueChipText === "string") queueChipText = details.__queueChipText;
  }
  return skillPromptTitleInput({ name, args, prompt, queueChipText }) || void 0;
}

// coding-agent/src/session/transcript/transcript-entry.ts
function customMessageEntryMessage(entry) {
  if (!isCustomMessageContent(entry.content)) return void 0;
  const normalized = normalizeCustomMessagePayload(entry);
  const attribution = entry.attribution === void 0 ? void 0 : normalized.attribution;
  const message = createCustomMessage(
    normalized.customType,
    normalized.content,
    normalized.display,
    normalized.details,
    entry.timestamp,
    attribution,
    normalized.excludeFromContext
  );
  if (entry.shakeRewriteAt !== void 0) message.shakeRewriteAt = entry.shakeRewriteAt;
  return message;
}
function transcriptEntryMessage(entry) {
  return entry.type === "message" ? entry.message : customMessageEntryMessage(entry);
}
function isUserRequestEntry(entry) {
  if (entry.type === "message" && "message" in entry) {
    if (entry.message.role === "user") return true;
    return entry.message.role === "custom" && isUserTurnInitiator(entry.message);
  }
  if (entry.type === "custom_message" && "content" in entry) {
    const message = customMessageEntryMessage(entry);
    return message !== void 0 && isUserTurnInitiator(message);
  }
  return false;
}
var RECENT_ENTRIES = 600;
function opensTurn(entry) {
  return entry.type === "message" ? entry.message.role !== "toolResult" : isCustomMessageContent(entry.content);
}
function recentTranscriptEntries(entries) {
  if (entries.length <= RECENT_ENTRIES) return entries;
  const cut = entries.length - RECENT_ENTRIES;
  for (let index = cut; index < entries.length; index++) {
    if (opensTurn(entries[index])) return entries.slice(index);
  }
  for (let index = cut - 1; index > 0; index--) {
    if (opensTurn(entries[index])) return entries.slice(index);
  }
  return entries;
}
function isUserTurnEntry(entry) {
  if (entry.type === "message" && entry.message.role === "user") {
    const content = entry.message.content;
    return typeof content === "string" ? content.trim().length > 0 : content.some((block) => block.type === "text" && block.text.trim().length > 0);
  }
  return isUserRequestEntry(entry);
}
function userTurnLabel(entry) {
  const draft = entry.type === "message" && entry.message.role === "user" ? textContent(entry.message.content, " ") : userTurnDraft(entry);
  return draft?.replace(/\s+/g, " ").trim();
}
function userTurnDraft(entry) {
  const message = transcriptEntryMessage(entry);
  if (!message) return void 0;
  if (message.role === "user") return textContent(message.content);
  if (message.role !== "custom" || !isUserTurnInitiator(message)) return void 0;
  return titleTextFromSkillPrompt(message) ?? textContent(message.content);
}
function textContent(content, separator = "") {
  if (typeof content === "string") return content;
  let text = "";
  let boundary = "";
  for (const block of content) {
    if (block.type !== "text") continue;
    text += boundary + (block.text ?? "");
    boundary = separator;
  }
  return text;
}

// coding-agent/src/session/conversation-tree.ts
var CONVERSATION_EXCERPT_CHARS = 240;
function recordText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return textContent(
    content.filter(
      (block) => block?.type === "text" && typeof block.text === "string"
    ),
    " "
  );
}
function excerpt(text) {
  return singleLine(stripControl(text)).trim().slice(0, CONVERSATION_EXCERPT_CHARS) || void 0;
}
function conversationStep(entry) {
  const message = entry.type === "message" && "message" in entry ? entry.message : void 0;
  const content = (holder) => "content" in holder ? holder.content : void 0;
  const prompt = isUserRequestEntry(entry) ? excerpt(recordText(content(message ?? entry))) : void 0;
  const reply = message?.role === "assistant" ? excerpt(recordText(content(message))) : void 0;
  return {
    id: entry.id,
    parentId: entry.parentId,
    ...prompt !== void 0 ? { prompt } : {},
    ...reply !== void 0 ? { reply } : {},
    midTurn: message?.role === "toolResult" || message?.role === "assistant" && message.stopReason === "toolUse"
  };
}
function sessionConversationTree(roots, currentLeafId) {
  return buildConversationTree(sessionConversationPaths(roots, currentLeafId));
}
var BOOKKEEPING_ENTRIES = { model_usage: true, custom: true, sampling_change: true };
function walkEntryTree(roots, currentLeafId) {
  const parentOf = /* @__PURE__ */ new Map();
  const entryOf = /* @__PURE__ */ new Map();
  const order = [];
  const unvisited = roots.map((root) => ({ node: root, parent: null }));
  for (let next = unvisited.pop(); next; next = unvisited.pop()) {
    const { node, parent } = next;
    parentOf.set(node.entry.id, parent);
    entryOf.set(node.entry.id, node.entry);
    order.push(node);
    for (let index = node.children.length - 1; index >= 0; index--)
      unvisited.push({ node: node.children[index], parent: node.entry.id });
  }
  const live = /* @__PURE__ */ new Set();
  for (let index = order.length - 1; index >= 0; index--) {
    const node = order[index];
    if (!BOOKKEEPING_ENTRIES[node.entry.type] || node.entry.id === currentLeafId || node.children.some((child) => live.has(child)))
      live.add(node);
  }
  const leaves = [];
  for (const node of order) {
    if (!live.has(node) || node.children.some((child) => live.has(child))) continue;
    let end = node;
    if (node.entry.id !== currentLeafId)
      for (let tail = end.children.findLast((child) => child.entry.activeLeafId === void 0); tail; tail = end.children.findLast((child) => child.entry.activeLeafId === void 0))
        end = tail;
    leaves.push(end.entry.id);
  }
  return { parentOf, entryOf, leaves };
}
function sessionLeafCounts(roots, currentLeafId) {
  const { parentOf, leaves } = walkEntryTree(roots, currentLeafId);
  if (currentLeafId !== null && parentOf.has(currentLeafId) && !leaves.includes(currentLeafId))
    leaves.push(currentLeafId);
  const counts = /* @__PURE__ */ new Map();
  for (const leaf of leaves)
    for (let id = leaf; id; id = parentOf.get(id))
      counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}
function sessionConversationPaths(roots, currentLeafId) {
  const { parentOf, entryOf, leaves } = walkEntryTree(roots, currentLeafId);
  if (currentLeafId !== null && entryOf.has(currentLeafId) && !leaves.includes(currentLeafId))
    leaves.push(currentLeafId);
  const current = /* @__PURE__ */ new Set();
  for (let id = currentLeafId; id; id = parentOf.get(id)) current.add(id);
  leaves.sort((a, b) => Number(current.has(b)) - Number(current.has(a)));
  const steps = /* @__PURE__ */ new Map();
  return leaves.map((leaf) => {
    const path = [];
    for (let id = leaf; id; id = parentOf.get(id)) {
      let step = steps.get(id);
      if (!step) steps.set(id, step = conversationStep(entryOf.get(id)));
      path.push(step);
    }
    return { key: leaf, steps: path.reverse() };
  });
}
function buildConversationTree(paths) {
  const nodes = /* @__PURE__ */ new Map();
  const roots = [];
  const empty = [];
  for (const path of paths) {
    if (path.steps.length === 0) {
      empty.push(path.key);
      continue;
    }
    let parent;
    for (const step of path.steps) {
      let node = nodes.get(step.id);
      if (!node) {
        node = { ...step, children: [], ends: [] };
        nodes.set(step.id, node);
        if (!parent) roots.push(step.id);
      }
      if (parent && !parent.children.includes(step.id)) parent.children.push(step.id);
      parent = node;
    }
    parent?.ends.push(path.key);
  }
  const exchangeAt = (id) => {
    let reply;
    for (let at = id; at !== null; ) {
      const node = nodes.get(at);
      if (!node) break;
      if (node.prompt !== void 0) return { prompt: node.prompt, ...reply !== void 0 ? { reply } : {} };
      reply ??= node.reply;
      at = node.parentId;
    }
    return reply !== void 0 ? { reply } : {};
  };
  const follow = (start) => {
    let first;
    let ownReply;
    for (let id = start; ; ) {
      const node = nodes.get(id);
      first ??= node.prompt;
      if (node.reply !== void 0) ownReply = node.reply;
      if (node.children.length !== 1 || node.ends.length > 0) return { end: id, first, ownReply };
      id = node.children[0];
    }
  };
  const leafAt = (id, branch, midTurn) => {
    const last = exchangeAt(id);
    return {
      kind: "leaf",
      at: id,
      keys: nodes.get(id).ends,
      ...branch.first !== void 0 ? { first: branch.first } : {},
      ...branch.ownReply !== void 0 ? { ownReply: branch.ownReply } : {},
      ...last.prompt !== void 0 ? { lastPrompt: last.prompt } : {},
      ...last.reply !== void 0 ? { reply: last.reply } : {},
      midTurn
    };
  };
  const firstPath = new Set(paths[0]?.steps.map((step) => step.id));
  const sizes = /* @__PURE__ */ new Map();
  const sizeOf = (node) => {
    let size = sizes.get(node);
    if (size === void 0) {
      size = node.kind === "leaf" ? 1 : node.children.reduce((sum, child) => sum + sizeOf(child), 1);
      sizes.set(node, size);
    }
    return size;
  };
  const branches = (id) => {
    const out = parting(id);
    if (firstPath.has(nodes.get(id).children[0]) || out.length < 2) return out;
    let main2 = 0;
    for (let at = 1; at < out.length; at++) if (sizeOf(out[at]) >= sizeOf(out[main2])) main2 = at;
    return main2 === 0 ? out : [out[main2], ...out.slice(0, main2), ...out.slice(main2 + 1)];
  };
  const parting = (id) => {
    const node = nodes.get(id);
    const out = [];
    for (const child of node.children) {
      const branch = follow(child);
      const end = nodes.get(branch.end);
      if (end.children.length === 0) out.push(leafAt(branch.end, branch, node.midTurn));
      else if (branch.first === void 0) out.push(...branches(branch.end));
      else {
        const prompt = exchangeAt(branch.end).prompt;
        out.push({
          kind: "split",
          at: branch.end,
          ...prompt !== void 0 ? { prompt } : {},
          ...branch.first !== prompt ? { from: branch.first } : {},
          children: branches(branch.end)
        });
      }
    }
    if (node.ends.length > 0) out.push(leafAt(id, {}, node.midTurn));
    return out;
  };
  const top = (root) => {
    const branch = follow(root);
    if (nodes.get(branch.end).children.length === 0) return leafAt(branch.end, branch, false);
    const prompt = exchangeAt(branch.end).prompt;
    return {
      kind: "split",
      at: branch.end,
      ...prompt !== void 0 ? { prompt } : {},
      children: branches(branch.end)
    };
  };
  const [main, ...others] = [
    ...roots.map(top),
    ...empty.length > 0 ? [{ kind: "leaf", keys: empty, midTurn: false }] : []
  ];
  if (!main) return void 0;
  return others.length === 0 ? main : { kind: "split", children: [main, ...others] };
}

// coding-agent/src/modes/view-model/overlays/session-families.ts
function layoutForkTree(root, children) {
  const order = [];
  const shapes = /* @__PURE__ */ new Map();
  const lanes = [];
  const walk = (node, depth, top) => {
    if (shapes.has(node)) return;
    order.push(node);
    const forks = children(node).filter((fork) => !shapes.has(fork) && fork !== node);
    let column = lanes.indexOf(node);
    if (column < 0) {
      column = lanes.indexOf(null);
      if (column < 0) column = lanes.push(null) - 1;
    }
    const opened = [];
    lanes[column] = forks[0] ?? null;
    for (const fork of forks.slice(1)) {
      let lane = lanes.indexOf(null, column + 1);
      if (lane < 0) lane = lanes.push(null) - 1;
      lanes[lane] = fork;
      opened.push(lane);
    }
    const reach = opened.at(-1) ?? column;
    const cells = [];
    for (let lane = 0; lane < Math.max(lanes.length, reach + 1); lane++) {
      const running = lanes[lane] != null;
      if (lane === column) cells.push("node");
      else if (opened.includes(lane)) cells.push(lane === reach ? "corner" : "tee");
      else if (lane > column && lane < reach) cells.push(running ? "cross" : "across");
      else cells.push(running ? "rail" : "blank");
    }
    while (lanes.length > 0 && lanes.at(-1) == null) lanes.pop();
    while (cells.at(-1) === "blank") cells.pop();
    shapes.set(node, { depth, top, parent: forks.length > 0, cells, below: lanes.map((lane) => lane != null) });
    for (const fork of forks.slice(1)) walk(fork, depth + 1, true);
    if (forks[0] !== void 0) walk(forks[0], depth, true);
  };
  walk(root, 0, false);
  return { order, shapes };
}

// coding-agent/src/modes/view-model/overlays/conversation-rows.ts
function conversationRows(tree, foldEnds = false) {
  const childrenOf = /* @__PURE__ */ new Map();
  const endKeys = /* @__PURE__ */ new Map();
  const siblingsOf = /* @__PURE__ */ new Map();
  const collect = (node) => {
    if (node.kind !== "split") return;
    const ends = foldEnds ? node.children.filter((child) => child.kind === "leaf" && node.at !== void 0 && child.at === node.at) : [];
    const children = ends.length > 0 ? node.children.filter((child) => !ends.includes(child)) : node.children;
    childrenOf.set(node, children);
    if (ends.length > 0)
      endKeys.set(
        node,
        ends.flatMap((end) => end.kind === "leaf" ? end.keys : [])
      );
    for (const child of children) {
      siblingsOf.set(child, children);
      collect(child);
    }
  };
  collect(tree);
  const layout = layoutForkTree(tree, (node) => childrenOf.get(node) ?? []);
  return layout.order.map((node) => {
    const shape = layout.shapes.get(node);
    if (node.kind === "split") {
      const text2 = conversationSplitText(node);
      return {
        kind: "split",
        ...node.at !== void 0 ? { at: node.at } : {},
        keys: endKeys.get(node) ?? [],
        shape,
        label: text2.label,
        ...text2.detail ? { detail: text2.detail } : {}
      };
    }
    const text = conversationLeafText(node, siblingsOf.get(node) ?? [node], node.keys.length);
    return {
      kind: "leaf",
      ...node.at !== void 0 ? { at: node.at } : {},
      keys: node.keys,
      shape,
      label: text.name,
      ...text.detail ? { detail: text.detail } : {}
    };
  });
}
var EXCHANGE_SEPARATOR = " → ";
var DETAIL_SEPARATOR = " · ";
function line(text) {
  return flattenLine(sanitizeText(text));
}
function leafOwnName(leaf) {
  return leaf.first ?? (leaf.ownReply !== void 0 ? `→ ${leaf.ownReply}` : "nothing new yet");
}
function conversationLeafText(leaf, siblings, copies = 1) {
  const own = leafOwnName(leaf);
  const clash = siblings.some((other) => other !== leaf && other.kind === "leaf" && leafOwnName(other) === own);
  const name = clash && leaf.reply !== void 0 ? `→ ${leaf.reply}` : own;
  const reply = leaf.reply !== void 0 && name !== `→ ${leaf.reply}` ? leaf.reply : void 0;
  const prompt = leaf.lastPrompt !== void 0 && leaf.lastPrompt !== leaf.first ? leaf.lastPrompt : void 0;
  const exchange = prompt && reply ? `${prompt}${EXCHANGE_SEPARATOR}${reply}` : prompt ?? (reply && `→ ${reply}`);
  const detail = [exchange, leaf.midTurn ? "from mid-turn" : "", copies > 1 ? `${copies} copies` : ""].filter(Boolean).join(DETAIL_SEPARATOR);
  return { name: line(name), detail: line(detail) };
}
function conversationSplitText(split) {
  return {
    label: split.prompt !== void 0 ? `after “${line(split.prompt)}”` : "from the start",
    ...split.from !== void 0 ? { detail: `branched with “${line(split.from)}”` } : {}
  };
}

// coding-agent/src/modes/view-model/overlays/tree-selector.ts
var TREE_FILTER_MODES = ["branches", "default", "no-tools", "user-only", "labeled-only", "all"];

// coding-agent/src/session/transcript/transcript-render-helpers.ts
function resolveAssistantErrorPresentation(message, retryAttempt = 0) {
  if (message.retryRecovery?.status === "superseded") return { kind: "none" };
  if (message.retryRecovery?.status === "recovered") {
    const { note, recovery, supersededBy } = message.retryRecovery;
    const model = recovery === "model" ? supersededBy : void 0;
    const savedNote = flattenLine(sanitizeText(note));
    const outcome = model ? flattenLine(sanitizeText(`recovered on ${model.provider}/${model.model}`)) : savedNote || "retried";
    const error = message.errorMessage ? replaceTabs(shortenHomeIn(sanitizeText(normalizeLineEndings(message.errorMessage)))).trim() : "";
    const detail = error || (model ? savedNote : "");
    const separator = " — ";
    const remaining = TRUNCATE_LENGTHS.CONTENT - Bun.stringWidth(outcome) - Bun.stringWidth(separator);
    const reasonWidth = remaining > 0 ? Math.min(remaining, TRUNCATE_LENGTHS.SHORT) : TRUNCATE_LENGTHS.SHORT;
    const reason = detail && detail !== outcome ? previewLine(detail, reasonWidth) : "";
    return {
      kind: "compact-recovered",
      text: previewLine(reason ? `${reason}${separator}${outcome}` : outcome, TRUNCATE_LENGTHS.CONTENT),
      outcome,
      detail,
      isError: false
    };
  }
  if (message.stopReason === "aborted") {
    if (!shouldRenderAbortReason(message)) return { kind: "none" };
    return { kind: "full", text: resolveAbortLabel(message, retryAttempt), isError: true };
  }
  if (message.stopReason === "error") {
    return { kind: "full", text: message.errorMessage || "Error", isError: true };
  }
  if (message.errorMessage && shouldRenderAbortReason(message)) {
    return { kind: "full", text: message.errorMessage, isError: true };
  }
  return { kind: "none" };
}

// coding-agent/src/utils/fuzzy.ts
var ALPHANUMERIC_SWAP_PENALTY = 5;
var COMPACT_PHRASE_BONUS = 1200;
var PHRASE_BONUS = 1e3;
var MIN_SHADOW_RESCAN_LENGTH = 3;
function normalizeForSearch(value) {
  return value.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^\p{Letter}\p{Mark}\p{Number}]+/gu, " ").trim().replace(/\s+/g, " ");
}
var INDEX_CACHE_MAX = 4096;
var MAX_CACHED_TEXT_LEN = 4096;
var indexCache = /* @__PURE__ */ new Map();
function buildSearchIndex(text, admit = true) {
  if (text.length > MAX_CACHED_TEXT_LEN) return buildUncachedSearchIndex(text);
  const cached = indexCache.get(text);
  if (cached !== void 0) {
    if (admit) {
      indexCache.delete(text);
      indexCache.set(text, cached);
    }
    return cached;
  }
  const result = buildUncachedSearchIndex(text);
  if (!admit) return result;
  if (indexCache.size >= INDEX_CACHE_MAX) {
    const oldest = indexCache.keys().next().value;
    if (oldest !== void 0) indexCache.delete(oldest);
  }
  indexCache.set(text, result);
  return result;
}
function buildUncachedSearchIndex(text) {
  const normalized = normalizeForSearch(text);
  if (normalized.length === 0) {
    return { normalized, compact: "", compactWordStarts: /* @__PURE__ */ new Set(), words: [] };
  }
  const words = [];
  const compactWordStarts = /* @__PURE__ */ new Set();
  let index = 0;
  let compactIndex = 0;
  let ordinal = 0;
  for (const word of normalized.split(" ")) {
    words.push({ text: word, index, ordinal });
    compactWordStarts.add(compactIndex);
    index += word.length + 1;
    compactIndex += word.length;
    ordinal++;
  }
  return { normalized, compact: normalized.replaceAll(" ", ""), compactWordStarts, words };
}
function scoreCharacters(queryLower, textLower) {
  if (queryLower.length === 0) {
    return { matches: true, score: 0, span: 0 };
  }
  if (queryLower.length > textLower.length) {
    return { matches: false, score: 0, span: 0 };
  }
  let queryIndex = 0;
  let score = 0;
  let firstMatchIndex = -1;
  let lastMatchIndex = -1;
  let consecutiveMatches = 0;
  for (let i = 0; i < textLower.length && queryIndex < queryLower.length; i++) {
    if (textLower[i] === queryLower[queryIndex]) {
      if (firstMatchIndex < 0) firstMatchIndex = i;
      if (lastMatchIndex === i - 1) {
        consecutiveMatches++;
        score -= consecutiveMatches * 5;
      } else {
        consecutiveMatches = 0;
        if (lastMatchIndex >= 0) {
          score += (i - lastMatchIndex - 1) * 2;
        }
      }
      score += i * 0.1;
      lastMatchIndex = i;
      queryIndex++;
    }
  }
  if (queryIndex < queryLower.length) {
    return { matches: false, score: 0, span: 0 };
  }
  return { matches: true, score, span: lastMatchIndex - firstMatchIndex + 1 };
}
function buildAlphanumericSwapQueries(queryLower) {
  const variants = /* @__PURE__ */ new Set();
  for (let i = 0; i < queryLower.length - 1; i++) {
    const current = queryLower[i];
    const next = queryLower[i + 1];
    const isAlphaNumSwap = current && /[a-z]/.test(current) && next && /\d/.test(next) || current && /\d/.test(current) && next && /[a-z]/.test(next);
    if (!isAlphaNumSwap) continue;
    const swapped = queryLower.slice(0, i) + next + current + queryLower.slice(i + 2);
    variants.add(swapped);
  }
  return [...variants];
}
function withPosition(score, index) {
  return score + index * 0.01;
}
function isWordBoundaryPhrase(normalized, index, length) {
  const before = index === 0 || normalized[index - 1] === " ";
  const afterIndex = index + length;
  const after = afterIndex === normalized.length || normalized[afterIndex] === " ";
  return before && after;
}
function findWordBoundaryPhrase(normalized, phrase) {
  if (phrase.length === 0) return -1;
  const first = normalized.indexOf(phrase);
  if (first < 0) return -1;
  if (isWordBoundaryPhrase(normalized, first, phrase.length)) return first;
  if (first === 0 || normalized[first - 1] === " ") return -1;
  if (phrase.length < MIN_SHADOW_RESCAN_LENGTH) return -1;
  for (let at = normalized.indexOf(phrase, first + 1); at >= 0; at = normalized.indexOf(phrase, at + 1)) {
    if (isWordBoundaryPhrase(normalized, at, phrase.length)) return at;
  }
  return -1;
}
function findCompactWordStart(index, needle) {
  if (needle.length === 0) return -1;
  const { compact, compactWordStarts } = index;
  const first = compact.indexOf(needle);
  if (first < 0) return -1;
  if (compactWordStarts.has(first)) return first;
  if (needle.length < MIN_SHADOW_RESCAN_LENGTH) return -1;
  for (let at = compact.indexOf(needle, first + 1); at >= 0; at = compact.indexOf(needle, at + 1)) {
    if (compactWordStarts.has(at)) return at;
  }
  return -1;
}
function scoreTokenAgainstWord(token, word) {
  if (word.text === token) {
    return { matches: true, score: withPosition(-200, word.index) };
  }
  if (word.text.startsWith(token)) {
    return { matches: true, score: withPosition(-170 + (word.text.length - token.length) * 0.5, word.index) };
  }
  if (token.startsWith(word.text) && token.length - word.text.length <= 2) {
    return { matches: true, score: withPosition(-150 + token.length - word.text.length, word.index) };
  }
  const substringIndex = word.text.indexOf(token);
  if (substringIndex >= 0) {
    return { matches: true, score: withPosition(-20 + substringIndex, word.index) };
  }
  const characterMatch = scoreCharacters(token, word.text);
  if (!characterMatch.matches) return null;
  const maxSpan = Math.max(token.length + 2, Math.ceil(token.length * 1.8));
  if (characterMatch.span > maxSpan) return null;
  return { matches: true, score: withPosition(-40 + characterMatch.score, word.index) };
}
function scoreAcronym(token, index) {
  if (token.length < 2 || token.length > 4 || index.words.length === 0) return null;
  let queryIndex = 0;
  let firstOrdinal = -1;
  let lastOrdinal = -1;
  let firstTextIndex = 0;
  for (const word of index.words) {
    if (word.text[0] !== token[queryIndex]) continue;
    if (firstOrdinal < 0) {
      firstOrdinal = word.ordinal;
      firstTextIndex = word.index;
    }
    lastOrdinal = word.ordinal;
    queryIndex++;
    if (queryIndex === token.length) break;
  }
  if (queryIndex < token.length || firstOrdinal < 0 || lastOrdinal < 0) return null;
  const wordSpan = lastOrdinal - firstOrdinal + 1;
  if (wordSpan > token.length + 2) return null;
  return { matches: true, score: withPosition(-30 + wordSpan * 4 - token.length * 2, firstTextIndex) };
}
function scoreTokenDirect(token, index) {
  if (token.length === 0) return { matches: true, score: 0 };
  let best = null;
  const compactIndex = findCompactWordStart(index, token);
  if (compactIndex >= 0) {
    best = { matches: true, score: withPosition(-140, compactIndex) };
  }
  for (const word of index.words) {
    const match = scoreTokenAgainstWord(token, word);
    if (match && (!best || match.score < best.score)) {
      best = match;
    }
  }
  const acronym = scoreAcronym(token, index);
  if (acronym && (!best || acronym.score < best.score)) {
    best = acronym;
  }
  return best ?? { matches: false, score: 0 };
}
function scoreToken(token, swapVariants, index) {
  let best = scoreTokenDirect(token, index);
  if (best.matches) return best;
  for (const variant of swapVariants) {
    const match = scoreTokenDirect(variant, index);
    if (!match.matches) continue;
    const score = match.score + ALPHANUMERIC_SWAP_PENALTY;
    if (!best.matches || score < best.score) {
      best = { matches: true, score };
    }
  }
  return best;
}
function prepareQuery(query) {
  const normalized = normalizeForSearch(query);
  if (normalized.length === 0) return null;
  const tokens = normalized.split(" ");
  return {
    normalized,
    tokens,
    tokenSwaps: tokens.map(buildAlphanumericSwapQueries),
    compact: normalized.replaceAll(" ", "")
  };
}
function fuzzyMatchCore(pq, index) {
  if (pq === null) {
    return { matches: true, score: 0 };
  }
  if (index.words.length === 0) {
    return { matches: false, score: 0 };
  }
  let totalScore = 0;
  const phraseIndex = findWordBoundaryPhrase(index.normalized, pq.normalized);
  if (phraseIndex >= 0) {
    totalScore -= PHRASE_BONUS;
    totalScore += phraseIndex * 0.01;
  }
  const compactPhraseIndex = findCompactWordStart(index, pq.compact);
  if (compactPhraseIndex >= 0) {
    totalScore -= COMPACT_PHRASE_BONUS;
    totalScore += compactPhraseIndex * 0.01;
  }
  for (let i = 0; i < pq.tokens.length; i++) {
    const match = scoreToken(pq.tokens[i], pq.tokenSwaps[i], index);
    if (!match.matches) {
      return { matches: false, score: 0 };
    }
    totalScore += match.score;
  }
  return { matches: true, score: totalScore };
}
function fuzzyMatch(query, text) {
  const pq = prepareQuery(query);
  if (pq === null) return { matches: true, score: 0 };
  return fuzzyMatchCore(pq, buildSearchIndex(text));
}
var fuzzyTextIndex;
var FuzzyText = class {
  #index;
  constructor(text) {
    this.#index = buildUncachedSearchIndex(text);
  }
  static {
    fuzzyTextIndex = (text) => text.#index;
  }
  /** Match `query` (space-separated tokens; all must match) against the prepared text. */
  match(query) {
    return typeof query === "string" ? fuzzyMatchCore(prepareQuery(query), this.#index) : query.match(this);
  }
};

// coding-agent/src/ui/overlays/settings/line-edit.ts
function graphemeBefore(text, at) {
  let previous = 0;
  for (const { index } of segmentGraphemes(text)) {
    if (index >= at) break;
    previous = index;
  }
  return previous;
}
function graphemeAfter(text, at) {
  for (const { index, segment } of segmentGraphemes(text)) if (index >= at) return index + segment.length;
  return text.length;
}
function wordBefore(text, at) {
  let i = at;
  while (i > 0 && /\s/.test(text[i - 1])) i--;
  while (i > 0 && !/\s/.test(text[i - 1])) i--;
  return i;
}
function deleteBack(text, cursor, from) {
  return { text: text.slice(0, from) + text.slice(cursor), cursor: from };
}
function deleteAhead(text, cursor, to) {
  return { text: text.slice(0, cursor) + text.slice(to), cursor };
}
function wordAfter(text, at) {
  let i = at;
  while (i < text.length && /\s/.test(text[i])) i++;
  while (i < text.length && !/\s/.test(text[i])) i++;
  return i;
}
var LINE_EDITS = [
  ["tui.editor.cursorLeft", (text, cursor) => ({ text, cursor: graphemeBefore(text, cursor) })],
  ["tui.editor.cursorRight", (text, cursor) => ({ text, cursor: graphemeAfter(text, cursor) })],
  ["tui.editor.cursorLineStart", (text) => ({ text, cursor: 0 })],
  ["tui.editor.cursorLineEnd", (text) => ({ text, cursor: text.length })],
  ["tui.editor.cursorWordLeft", (text, cursor) => ({ text, cursor: wordBefore(text, cursor) })],
  ["tui.editor.cursorWordRight", (text, cursor) => ({ text, cursor: wordAfter(text, cursor) })],
  [
    "tui.editor.deleteCharBackward",
    (text, cursor, line2) => cursor === 0 ? line2 : deleteBack(text, cursor, graphemeBefore(text, cursor))
  ],
  [
    "tui.editor.deleteCharForward",
    (text, cursor, line2) => cursor >= text.length ? line2 : deleteAhead(text, cursor, graphemeAfter(text, cursor))
  ],
  ["tui.editor.deleteWordBackward", (text, cursor) => deleteBack(text, cursor, wordBefore(text, cursor))],
  ["tui.editor.deleteWordForward", (text, cursor) => deleteAhead(text, cursor, wordAfter(text, cursor))],
  ["tui.editor.deleteToLineStart", (text, cursor) => deleteBack(text, cursor, 0)],
  ["tui.editor.deleteToLineEnd", (text, cursor) => deleteAhead(text, cursor, text.length)]
];
function editLine(line2, key) {
  const { text, cursor } = line2;
  const keybindings = getKeybindings();
  const edit = LINE_EDITS.find(([action]) => keybindings.matches(key, action));
  if (edit) return edit[1](text, cursor, line2);
  const typed = key.text;
  if (typed === void 0 || typed === "" || /[\x00-\x1f\x7f]/.test(typed)) return void 0;
  return { text: text.slice(0, cursor) + typed + text.slice(cursor), cursor: cursor + typed.length };
}

// coding-agent/src/ui/keys/hints.ts
function kbdOf(key) {
  return kbdKeys(canonicalKeyId(key));
}
function actionKbd(action, fallback, keybindings = getKeybindings()) {
  return kbdOf(keybindings.keysFor(action)[0] ?? fallback);
}
function cancelKbd(keybindings = getKeybindings()) {
  return actionKbd("tui.select.cancel", "escape", keybindings);
}
function confirmKbd(keybindings = getKeybindings()) {
  return actionKbd("tui.select.confirm", "enter", keybindings);
}

// coding-agent/src/modes/view-model/overlays/copy-targets.ts
function extractEvalCode(args) {
  if (!args || typeof args !== "object") return void 0;
  const argsObj = args;
  const cells = Array.isArray(argsObj.cells) ? argsObj.cells : typeof argsObj.code === "string" ? [argsObj] : void 0;
  if (!cells) return void 0;
  const codeBlocks = [];
  let language = "python";
  let languageResolved = false;
  for (const cell of cells) {
    if (!cell || typeof cell !== "object") continue;
    const code = cell.code;
    if (typeof code !== "string" || code.length === 0) continue;
    codeBlocks.push(code);
    if (!languageResolved) {
      const lang = cell.language;
      language = lang === "js" ? "javascript" : "python";
      languageResolved = true;
    }
  }
  return codeBlocks.length > 0 ? { code: codeBlocks.join("\n\n"), language } : void 0;
}
function commandFromToolCall(tc) {
  if (tc.name === "bash" && typeof tc.arguments.command === "string") {
    return { kind: "bash", code: tc.arguments.command, language: "bash" };
  }
  if (tc.name === "eval") {
    const evalResult = extractEvalCode(tc.arguments);
    if (evalResult) return { kind: "eval", code: evalResult.code, language: evalResult.language };
  }
  return void 0;
}

// coding-agent/src/ui/overlays/pickers/select-sheet.tsx
var PICKER_KEY = "picker";
function pickerKeys(keys) {
  return keys.map((key) => key === "escape" ? "esc" : key);
}
function pickerAction(id, label, key, extra) {
  const keys = key === void 0 ? void 0 : pickerKeys(typeof key === "string" ? [key] : key);
  return { id, label, ...keys ? { keys } : {}, ...extra };
}
function closeAction(label = "Close") {
  return pickerAction("close", label, cancelKbd(), { end: true });
}

// coding-agent/src/ui/overlays/pickers/copy-selector.tsx
function assistantText(entry) {
  const message = transcriptEntryMessage(entry);
  if (message?.role !== "assistant") return "";
  let text = "";
  for (const part of message.content) if (part.type === "text") text += part.text;
  return text.trim();
}
function toolResultText(entry) {
  const message = transcriptEntryMessage(entry);
  if (message?.role !== "toolResult") return "";
  return textContent(message.content, "\n").trim();
}
function markdownBlocks(text, entry) {
  const blocks = [];
  const links = [];
  const seen = /* @__PURE__ */ new Set();
  const walk = (tokens, top) => {
    for (const token of tokens ?? []) {
      if (top && token.type === "code" && token.codeBlockStyle !== "indented") {
        const lang = (token.lang ?? "").trim();
        blocks.push({
          label: lang ? `${lang} code` : "code",
          content: token.text ?? "",
          entry,
          kind: "code",
          language: lang || void 0
        });
        continue;
      }
      if (top && token.type === "blockquote") {
        blocks.push({ label: "quote", content: (token.text ?? "").replace(/\n+$/, ""), entry, kind: "quote" });
        walk(token.tokens, false);
        continue;
      }
      if (token.type === "link" && token.href && /^https?:\/\//i.test(token.href) && !seen.has(token.href)) {
        seen.add(token.href);
        const label = (token.text ?? "").replace(/\s+/g, " ").trim() || token.href;
        links.push({
          label: label !== token.href ? `link · ${label}` : "link",
          content: token.href,
          entry,
          href: token.href
        });
      }
      if (token.type === "list") walk(token.items, top);
      else if (token.type === "list_item") walk(token.tokens, top);
      else if (token.type === "directive") {
        walk(token.titleTokens, false);
        walk(token.tokens, top);
      } else walk(token.tokens, false);
    }
  };
  walk(lexMarkdown(text), true);
  return [...blocks, ...links];
}
function collectBlocks(target) {
  const blocks = [];
  for (const entry of target.entries) {
    const message = transcriptEntryMessage(entry);
    if (!message) continue;
    if (message.role === "user") blocks.push(...markdownBlocks(textContent(message.content), entry));
    else if (message.role === "assistant") {
      blocks.push(...markdownBlocks(assistantText(entry), entry));
      for (const part of message.content) {
        if (part.type !== "toolCall") continue;
        const command = commandFromToolCall(part);
        if (command)
          blocks.push({
            label: command.kind === "bash" ? "bash command" : "eval code",
            content: command.code,
            entry,
            kind: "command",
            language: command.language
          });
      }
    } else if (message.role === "toolResult") {
      const text = toolResultText(entry);
      if (text) blocks.push({ label: `${message.toolName} result`, content: text, entry });
    } else if (message.role === "bashExecution") {
      blocks.push({ label: "command", content: message.command, entry, language: "bash" });
      if (message.output.trim()) blocks.push({ label: "output", content: message.output, entry });
    } else if (message.role === "pythonExecution") {
      blocks.push({ label: "eval code", content: message.code, entry, language: "python" });
      if (message.output.trim()) blocks.push({ label: "output", content: message.output, entry });
    }
  }
  return blocks;
}
function targetCopy(target, blocks) {
  const entry = target.entries[0];
  const message = transcriptEntryMessage(entry);
  switch (message?.role) {
    case "user":
      return { content: textContent(message.content, "\n"), label: "user message" };
    case "assistant": {
      const text = assistantText(target.entries[0]);
      if (text) return { content: text, label: "assistant message" };
      break;
    }
    case "toolResult": {
      const content = toolResultText(entry);
      if (content) return { content, label: `${message.toolName} result` };
      break;
    }
    case "bashExecution":
      return {
        content: [message.command, message.output].filter((part) => part.trim()).join("\n"),
        label: "bash execution"
      };
    case "pythonExecution":
      return {
        content: [message.code, message.output].filter((part) => part.trim()).join("\n"),
        label: "eval execution"
      };
    case "compactionSummary":
    case "branchSummary":
      return { content: message.summary, label: "summary" };
    case "custom":
    case "hookMessage": {
      const draft = message.role === "custom" ? userTurnDraft(entry) : void 0;
      if (draft?.trim()) return { content: draft, label: "user message" };
      const content = textContent(message.content, "\n");
      if (content.trim()) return { content, label: "message" };
      break;
    }
  }
  return { content: blocks.map((block) => block.content).join("\n\n"), label: "turn content" };
}
function turnSearchText(entries) {
  const target = { turnId: entries[0]?.id ?? "", isUserTurn: false, entries };
  const blocks = collectBlocks(target);
  return [targetCopy(target, blocks).content, ...blocks.map((block) => block.content)].join("\n").toLowerCase();
}
function turnPreview(target, content) {
  if (!content.trim()) return /* @__PURE__ */ jsx("text", { spans: [{ t: "(no text)", s: "muted" }] });
  const message = transcriptEntryMessage(target.entries[0]);
  switch (message?.role) {
    case "assistant":
      return assistantText(target.entries[0]) ? /* @__PURE__ */ jsx("md", { text: content }) : /* @__PURE__ */ jsx("code", { text: content, wrap: true });
    case "user":
    case "custom":
    case "hookMessage":
    case "compactionSummary":
    case "branchSummary":
      return /* @__PURE__ */ jsx("md", { text: content });
    default:
      return /* @__PURE__ */ jsx("code", { text: content, wrap: true });
  }
}

// coding-agent/src/ui/overlays/pickers/tree-selector.tsx
var FILTER_TABS = [
  { id: "branches", label: "Branches" },
  { id: "default", label: "Default" },
  { id: "no-tools", label: "No tools" },
  { id: "user-only", label: "User only" },
  { id: "labeled-only", label: "Labeled" },
  { id: "all", label: "All" }
];
var FILTER_LABELS = {
  branches: "[branches]",
  default: "[default]",
  "no-tools": "[no-tools]",
  "user-only": "[user]",
  "labeled-only": "[labeled]",
  all: "[all]"
};
var FILTER_KEYS = {
  "alt+d": "default",
  "alt+t": "no-tools",
  "alt+u": "user-only",
  "alt+l": "labeled-only",
  "alt+a": "all"
};
var SETTINGS_ENTRIES = {
  label: true,
  custom: true,
  model_change: true,
  model_usage: true,
  thinking_level_change: true,
  service_tier_change: true,
  model_preset: true,
  sampling_change: true,
  title_change: true,
  credential_pin: true,
  session_init: true,
  ttsr_injection: true,
  mode_change: true,
  reset_boundary: true
};
function messageOf(entry) {
  return entry.type === "message" && "message" in entry ? entry.message : void 0;
}
var normalize2 = (text) => text.replace(/[\n\t]/g, " ").trim();
var rowText = (text) => replaceTabs(sanitizeText(text.replace(/[\r\n\u2028\u2029]/g, " ")));
function entryParts(entry, toolCalls) {
  const message = messageOf(entry);
  if (message) {
    const content = normalize2(joinTextContent(message.content, SEARCH_TEXT_LIMIT));
    switch (message.role) {
      case "user":
        return [
          { t: "user: ", s: "accent", strong: true },
          { t: content, s: "accent", strong: true }
        ];
      case "developer":
        return [
          { t: "developer: ", s: "dim" },
          { t: content, s: "muted" }
        ];
      case "assistant": {
        const head = { t: "assistant: ", s: "success" };
        const presentation = resolveAssistantErrorPresentation(
          message
        );
        if (presentation.kind === "compact-recovered") return [head, { t: presentation.text, s: "dim" }];
        if (content) return [head, { t: content }];
        if (presentation.kind === "full") {
          return [head, { t: normalize2(presentation.text).slice(0, 80), s: "error" }];
        }
        if (message.stopReason === "aborted") return [head, { t: "(aborted)", s: "muted" }];
        return [head, { t: "(no content)", s: "muted" }];
      }
      case "toolResult": {
        const call = message.toolCallId ? toolCalls.get(message.toolCallId) : void 0;
        if (call) return [{ t: formatToolCall(call.name, call.arguments), s: "muted" }];
        return [{ t: `[${message.toolName ?? "tool"}]`, s: "muted" }];
      }
      case "bashExecution":
        return [{ t: `[bash]: ${normalize2(message.command ?? "")}`, s: "dim" }];
      default:
        return [{ t: `[${message.role}]`, s: "dim" }];
    }
  }
  const record = entry;
  switch (record.type) {
    case "custom_message": {
      const action = compactionEntryLabel(record, currentTheme().symbols);
      if (action && record.customType !== "handoff") return [{ t: action, s: "borderAccent" }];
      if (record.customType === "advisor") {
        const { qualifier, text } = advisorTreeDisplay(record.details);
        return [
          { t: advisorLabel(qualifier), s: "customMessageLabel" },
          { t: normalize2(text), s: "muted" }
        ];
      }
      return [
        { t: `[${action ?? String(record.customType)}]: `, s: "customMessageLabel" },
        { t: normalize2(stripSystemWrapperTags(joinTextContent(record.content))), s: "muted" }
      ];
    }
    case "compaction":
      return [
        {
          t: `[${compactionEntryLabel(record, currentTheme().symbols)}: ${Math.round(Number(record.tokensBefore) / 1e3)}k tokens]`,
          s: "borderAccent"
        }
      ];
    case "branch_summary":
      return [{ t: "[branch summary]: ", s: "warning" }, { t: normalize2(String(record.summary)) }];
    case "model_change":
      return [{ t: `[model: ${String(record.model)}]`, s: "dim" }];
    case "model_usage":
      return [{ t: modelUsageLabel(record), s: "dim" }];
    case "thinking_level_change":
      return [{ t: `[thinking: ${String(record.thinkingLevel ?? "off")}]`, s: "dim" }];
    case "model_preset": {
      if (record.preset === null) return [{ t: "[model preset: none]", s: "dim" }];
      const name = sanitizeTreeField(String(record.preset));
      const modified = record.roles !== void 0 || record.defaultThinkingLevel !== void 0;
      return [{ t: `[model preset: ${name}${modified ? " (modified)" : ""}]`, s: "dim" }];
    }
    case "custom": {
      const action = compactionEntryLabel(record, currentTheme().symbols);
      return action ? [{ t: action, s: "borderAccent" }] : [{ t: `[custom: ${String(record.customType)}]`, s: "dim" }];
    }
    case "label":
      return [{ t: `[label: ${String(record.label ?? "(cleared)")}]`, s: "dim" }];
    case "title_change":
      return [{ t: `[title: ${normalize2(String(record.title))}]`, s: "dim" }];
    case "mode_change":
      return [{ t: `[mode: ${String(record.mode)}]`, s: "dim" }];
    case "service_tier_change":
      return [{ t: serviceTierLabel(record.serviceTier), s: "dim" }];
    case "credential_pin":
      return [
        { t: `[credential pin: ${sanitizeTreeField(providerDisplayName(String(record.provider)))}]`, s: "dim" }
      ];
    default:
      return [{ t: `[${record.type.replaceAll("_", " ")}]`, s: "dim" }];
  }
}
function partSpan(part) {
  const tokens = [part.s, part.strong ? "strong" : void 0].filter(Boolean).join(" ");
  return tokens ? { t: rowText(part.t), s: tokens } : { t: rowText(part.t) };
}
function branchRows(roots, nodeById, leafId) {
  const tree = sessionConversationTree(roots, leafId);
  const rows = [];
  const placed = /* @__PURE__ */ new Set();
  for (const row of tree ? conversationRows(tree, true) : []) {
    const node = row.at === void 0 ? void 0 : nodeById.get(row.at);
    if (!node || placed.has(node.entry.id)) continue;
    placed.add(node.entry.id);
    rows.push({
      node,
      depth: row.shape.depth,
      parent: void 0,
      siblings: 1,
      lastSibling: true,
      guides: [],
      branch: row
    });
  }
  return rows;
}
function TreeSelector(props) {
  const leafId = props.currentLeafId;
  const toolCalls = collectToolCalls(props.roots);
  const partsCache = /* @__PURE__ */ new Map();
  const partsOf = (entry) => {
    let parts = partsCache.get(entry);
    if (!parts) partsCache.set(entry, parts = entryParts(entry, toolCalls));
    return parts;
  };
  const parentOf = /* @__PURE__ */ new Map();
  for (const root of props.roots) parentOf.set(root.entry.id, null);
  const visited = [];
  const unvisited = [...props.roots];
  for (let node = unvisited.pop(); node; node = unvisited.pop()) {
    visited.push(node);
    for (const child of node.children) {
      parentOf.set(child.entry.id, node.entry.id);
      unvisited.push(child);
    }
  }
  const sizeOf = /* @__PURE__ */ new Map();
  for (let at = visited.length - 1; at >= 0; at--) {
    const node = visited[at];
    let size = 1;
    for (const child of node.children) size += sizeOf.get(child);
    sizeOf.set(node, size);
  }
  const activePath = /* @__PURE__ */ new Set();
  for (let id = leafId; id; id = parentOf.get(id)) activePath.add(id);
  const continuingFirst = (nodes) => {
    if (nodes.length < 2) return nodes;
    let main = nodes.findIndex((node) => activePath.has(node.entry.id));
    if (main < 0) {
      for (let at = 0; at < nodes.length; at++)
        if (main < 0 || sizeOf.get(nodes[at]) >= sizeOf.get(nodes[main])) main = at;
    }
    return main === 0 ? nodes : [nodes[main], ...nodes.slice(0, main), ...nodes.slice(main + 1)];
  };
  const layout = (live, shown) => {
    const out = [];
    const forks = /* @__PURE__ */ new Set();
    const pending = [];
    const pushSiblings = (nodes, depth, parent, guides, siblings = nodes.length) => {
      for (let index2 = nodes.length - 1; index2 >= 0; index2--) {
        const lastSibling = index2 === nodes.length - 1;
        pending.push({ node: nodes[index2], depth, parent, siblings, lastSibling, guides });
      }
    };
    const roots = props.roots.filter(live);
    const activeRoot = roots.findIndex((root) => activePath.has(root.entry.id));
    if (activeRoot > 0) roots.unshift(...roots.splice(activeRoot, 1));
    pushSiblings(roots, 0, void 0, []);
    for (let row = pending.pop(); row; row = pending.pop()) {
      if (shown(row.node)) out.push(row);
      const { node, depth, parent, siblings, lastSibling, guides } = row;
      const below = siblings > 1 && depth > 0 ? guides.with(depth - 1, !lastSibling) : guides;
      const children = continuingFirst(node.children.filter(live));
      if (children.length > 1) forks.add(node.entry.id);
      if (roots.length > 1 && parent === void 0) {
        pushSiblings(children, depth + 1, node.entry.id, [...below, false]);
        continue;
      }
      if (children[0])
        pending.push({
          node: children[0],
          depth,
          parent: node.entry.id,
          siblings: 1,
          lastSibling: true,
          guides: below
        });
      if (children.length > 1)
        pushSiblings(children.slice(1), depth + 1, node.entry.id, [...below, false], children.length);
    }
    return { rows: out, forks };
  };
  const everyNode = () => true;
  const { rows } = layout(everyNode, everyNode);
  const nodeById = new Map(rows.map((row) => [row.node.entry.id, row.node]));
  const branches = branchRows(props.roots, nodeById, leafId);
  const childOrder = /* @__PURE__ */ new Map();
  const orderedChildren = (node) => {
    let ordered = childOrder.get(node);
    if (!ordered) childOrder.set(node, ordered = continuingFirst(node.children));
    return ordered;
  };
  const maxVisible = Math.max(
    1,
    Math.min(Math.max(5, Math.floor(props.terminalHeight / 2)), props.terminalHeight - 8)
  );
  let entryFilter = props.initialFilterMode && props.initialFilterMode !== "branches" ? props.initialFilterMode : "default";
  const filter = signal(
    props.initialFilterMode === "branches" && branches.length < 2 ? entryFilter : props.initialFilterMode ?? "default"
  );
  const search = signal({ text: "", cursor: 0 });
  const labels = signal(new Map(rows.filter((row) => row.node.label).map((row) => [row.node.entry.id, row.node.label])));
  const labelEditor = signal(null);
  const passes = (row) => {
    const node = row.node;
    const entry = node.entry;
    const message = messageOf(entry);
    if (message?.role === "assistant" && entry.id !== leafId) {
      const stopped = message.stopReason && message.stopReason !== "stop" && message.stopReason !== "toolUse";
      if (!joinTextContent(message.content).trim() && !stopped) return false;
    }
    const settings = SETTINGS_ENTRIES[entry.type] === true && !shakeDeltaMarker(entry);
    switch (filter()) {
      case "user-only":
        if (!isUserRequestEntry(entry)) return false;
        break;
      case "no-tools":
        if (settings || message?.role === "toolResult") return false;
        break;
      case "labeled-only":
        if (!labels().has(entry.id)) return false;
        break;
      case "all":
        break;
      default:
        if (settings) return false;
    }
    const tokens = search().text.toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return true;
    const text = entrySearchText(entry, labels().get(entry.id));
    return tokens.every((token) => fuzzyMatch(token, text).matches);
  };
  const passesBranch = (row) => {
    const tokens = search().text.toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return true;
    const text = `${row.branch.label} ${row.branch.detail ?? ""} ${labels().get(row.node.entry.id) ?? ""}`;
    return tokens.every((token) => fuzzyMatch(token, text.toLowerCase()).matches);
  };
  const entryLayout = computed(() => {
    const shown = /* @__PURE__ */ new Set();
    const live = /* @__PURE__ */ new Set();
    for (let at = rows.length - 1; at >= 0; at--) {
      const node = rows[at].node;
      if (passes(rows[at])) shown.add(node.entry.id);
      if (shown.has(node.entry.id) || node.children.some((child) => live.has(child.entry.id))) live.add(node.entry.id);
    }
    return layout(
      (node) => live.has(node.entry.id),
      (node) => shown.has(node.entry.id)
    );
  });
  const visible = computed(() => filter() === "branches" ? branches.filter(passesBranch) : entryLayout().rows);
  const nearestVisible = (id) => {
    const shown = new Set(visible().map((row) => row.node.entry.id));
    for (let at = id; at; at = parentOf.get(at)) if (shown.has(at)) return at;
    return visible()[0]?.node.entry.id ?? null;
  };
  const anchor = signal(leafId ?? rows.at(-1)?.node.entry.id ?? null);
  const selected = computed(() => nearestVisible(anchor()));
  const index = () => visible().findIndex((row) => row.node.entry.id === selected());
  const selectAt = (at) => {
    const row = visible()[at];
    if (row) anchor.set(row.node.entry.id);
  };
  const move = (delta, wrap) => {
    const total = visible().length;
    if (total === 0) return;
    let next = index() + delta;
    if (next < 0 || next >= total)
      next = wrap && Math.abs(delta) === 1 ? (next + total) % total : Math.max(0, Math.min(total - 1, next));
    selectAt(next);
  };
  const moveTurn = (direction) => {
    const shown = visible();
    for (let at = index() + direction; at >= 0 && at < shown.length; at += direction) {
      const role = messageOf(shown[at].node.entry)?.role;
      if (role === "user" || role === "assistant") return selectAt(at);
    }
  };
  const settle2 = () => {
    if (visible().length > 0) anchor.set(nearestVisible(anchor()));
  };
  const branchRowOf = /* @__PURE__ */ new Map();
  for (const row of branches)
    for (let id = row.node.entry.id; id && !branchRowOf.has(id); id = parentOf.get(id))
      branchRowOf.set(id, row.node.entry.id);
  const rowOf = (id) => {
    for (let at = id; at; at = parentOf.get(at)) {
      const row = branchRowOf.get(at);
      if (row) return row;
    }
    return void 0;
  };
  const setFilter = (mode) => {
    batch(() => {
      if (mode === "branches" && filter() !== "branches") anchor.set(rowOf(anchor()) ?? anchor());
      if (mode !== "branches") entryFilter = mode;
      filter.set(mode);
    });
    settle2();
  };
  const swapGraph = () => setFilter(filter() === "branches" ? entryFilter : "branches");
  const setSearch = (line2) => {
    search.set(line2);
    settle2();
  };
  const confirm = (summarize) => {
    const id = selected();
    if (id) props.onSelect(id, { summarize });
  };
  const escape = () => {
    if (search().text) setSearch({ text: "", cursor: 0 });
    else props.onCancel();
  };
  const editLabel = () => {
    const id = selected();
    if (!id) return;
    const current = labels().get(id) ?? "";
    labelEditor.set({ entryId: id, line: { text: current, cursor: current.length } });
  };
  const saveLabel = () => {
    const editor = labelEditor();
    if (!editor) return;
    const value = editor.line.text.trim() || void 0;
    batch(() => {
      const next = new Map(labels());
      if (value) next.set(editor.entryId, value);
      else next.delete(editor.entryId);
      labels.set(next);
      labelEditor.set(null);
    });
    props.onLabelChange?.(editor.entryId, value);
  };
  const cycleFilter = (delta) => {
    const at = TREE_FILTER_MODES.indexOf(filter());
    setFilter(TREE_FILTER_MODES[(at + delta + TREE_FILTER_MODES.length) % TREE_FILTER_MODES.length]);
  };
  const branchTargets = computed(() => {
    const shown = visible();
    const visibleIndex = /* @__PURE__ */ new Map();
    for (let at = 0; at < shown.length; at++) visibleIndex.set(shown[at].node.entry.id, at);
    const firstVisible = /* @__PURE__ */ new Map();
    for (let at = rows.length - 1; at >= 0; at--) {
      const node = rows[at].node;
      let target = visibleIndex.has(node.entry.id) ? node : void 0;
      for (const child of target ? [] : orderedChildren(node)) {
        target = firstVisible.get(child.entry.id);
        if (target) break;
      }
      if (target) firstVisible.set(node.entry.id, target);
    }
    const byTarget = /* @__PURE__ */ new Map();
    const addFork = (branches2) => {
      if (branches2.length < 2) return;
      for (const branch of branches2) {
        const target = firstVisible.get(branch.entry.id);
        if (!target) continue;
        const existing = byTarget.get(target.entry.id);
        if (existing) existing.heads.push(branch.entry.id);
        else byTarget.set(target.entry.id, { heads: [branch.entry.id], target });
      }
    };
    addFork(continuingFirst(props.roots));
    for (const row of rows) addFork(orderedChildren(row.node));
    const ordered = [...byTarget.values()].sort(
      (a, b) => visibleIndex.get(a.target.entry.id) - visibleIndex.get(b.target.entry.id)
    );
    const indexByHead = /* @__PURE__ */ new Map();
    for (let at = 0; at < ordered.length; at++) for (const head of ordered[at].heads) indexByHead.set(head, at);
    return { targets: ordered.map((entry) => entry.target.entry.id), indexByHead };
  });
  const branchHeadOf = (id) => {
    let head = id;
    for (let parent = parentOf.get(head); parent !== void 0; parent = parentOf.get(head)) {
      const siblings = parent === null ? props.roots.length : nodeById.get(parent)?.children.length ?? 0;
      if (siblings > 1) return head;
      if (parent === null) return void 0;
      head = parent;
    }
    return void 0;
  };
  const moveBranch = (direction) => {
    if (filter() === "branches") return move(direction, true);
    const id = selected();
    if (!id) return;
    const { targets, indexByHead } = branchTargets();
    if (targets.length === 0) return;
    const head = branchHeadOf(id);
    const at = head === void 0 ? -1 : indexByHead.get(head) ?? -1;
    const next = at < 0 ? direction > 0 ? 0 : targets.length - 1 : (at + direction + targets.length) % targets.length;
    anchor.set(targets[next]);
  };
  const onKey = (key) => {
    if (key.kind === "release") return false;
    const keybindings = getKeybindings();
    const editor = labelEditor();
    if (editor) {
      if (keybindings.matches(key, "tui.input.submit")) saveLabel();
      else if (matchesSelectCancel(key, keybindings)) labelEditor.set(null);
      else {
        const next2 = editLine(editor.line, key);
        if (next2) labelEditor.set({ ...editor, line: next2 });
      }
      return true;
    }
    const id = selectKeyId(key, keybindings);
    switch (id) {
      case "up":
        move(-1, true);
        return true;
      case "down":
        move(1, true);
        return true;
      case "alt+up":
        moveTurn(-1);
        return true;
      case "alt+down":
        moveTurn(1);
        return true;
    }
    if (keybindings.matches(key, "app.tree.previousBranch")) {
      moveBranch(-1);
      return true;
    }
    if (keybindings.matches(key, "app.tree.nextBranch")) {
      moveBranch(1);
      return true;
    }
    if (matchesAppInterrupt(key, keybindings)) {
      escape();
      return true;
    }
    switch (id) {
      case "home":
        selectAt(0);
        return true;
      case "end":
        selectAt(visible().length - 1);
        return true;
      case "pageUp":
      case "left":
        move(-maxVisible, false);
        return true;
      case "pageDown":
      case "right":
        move(maxVisible, false);
        return true;
      case "shift+enter":
        confirm(true);
        return true;
      case "enter":
        confirm(key.raw === "\n");
        return true;
      case "ctrl+c":
        props.onCancel();
        return true;
      case "ctrl+shift+o":
        cycleFilter(-1);
        return true;
      case "ctrl+o":
        cycleFilter(1);
        return true;
    }
    if (keybindings.matches(key, "app.tree.graph")) {
      swapGraph();
      return true;
    }
    const mode = FILTER_KEYS[key.id];
    if (mode) {
      setFilter(mode);
      return true;
    }
    if (key.id === "shift+l" && !search().text) {
      editLabel();
      return true;
    }
    const next = editLine(search(), key);
    if (next && next.text !== search().text) setSearch(next);
    else if (next) search.set(next);
    return true;
  };
  const entryItems = () => {
    const { rows: shown, forks } = entryLayout();
    const depthOf = new Map(shown.map((row) => [row.node.entry.id, row.depth]));
    return rows.map((row) => {
      const entry = row.node.entry;
      const message = messageOf(entry);
      let kind = "marker";
      let role;
      if (isUserRequestEntry(entry)) kind = "user";
      else if (message?.role === "assistant") kind = "assistant";
      else if (message?.role === "toolResult") [kind, role] = ["tool", `omp.tool.${message.toolName}`];
      else if (message?.role === "bashExecution") [kind, role] = ["tool", "omp.tool.bash"];
      else if (message?.role === "pythonExecution") [kind, role] = ["tool", "omp.tool.eval"];
      const label = labels().get(entry.id);
      return {
        id: entry.id,
        label: partsOf(entry).map(partSpan),
        depth: depthOf.get(entry.id) ?? row.depth,
        node: kind,
        ...role ? { role } : {},
        ...forks.has(entry.id) ? { open: true } : {},
        ...label ? { badges: [{ text: rowText(label), tone: "warning" }] } : {},
        ...activePath.has(entry.id) ? { dot: "accent" } : {}
      };
    });
  };
  const items = computed(
    () => filter() === "branches" ? branches.map((row) => {
      const facts = row.branch;
      const label = labels().get(row.node.entry.id);
      return {
        id: row.node.entry.id,
        label: [
          { t: rowText(facts.label), ...facts.kind === "leaf" ? { s: "strong" } : { s: "muted" } },
          ...facts.detail ? [{ t: rowText(` · ${facts.detail}`), s: "dim" }] : []
        ],
        depth: row.depth,
        node: facts.kind === "leaf" ? "user" : "marker",
        ...facts.shape.parent ? { open: true } : {},
        ...label ? { badges: [{ text: rowText(label), tone: "warning" }] } : {},
        ...activePath.has(row.node.entry.id) ? { dot: "accent" } : {}
      };
    }) : entryItems()
  );
  const empty = () => {
    if (rows.length === 0) return [{ t: "No entries found", s: "muted" }];
    const query = search().text;
    if (query.length > 0)
      return [
        { t: `No entries match search "${query}". Press `, s: "muted" },
        { t: "backspace", s: "key" },
        { t: " to clear the search", s: "muted" }
      ];
    return [
      { t: `${rows.length} entries hidden by the current filter ${FILTER_LABELS[filter()]}. Press `, s: "muted" },
      { t: "alt+a", s: "key" },
      { t: " to show all, ", s: "muted" },
      { t: "alt+d", s: "key" },
      { t: " for default", s: "muted" }
    ];
  };
  const actions = () => labelEditor() ? [pickerAction("label-save", "Save label", confirmKbd(), { primary: true }), closeAction("Cancel")] : [
    pickerAction("switch", "Switch", confirmKbd(), { primary: true }),
    pickerAction("summarize", "Summarize & switch", ["shift", "enter"]),
    pickerAction("label", "Label", ["shift", "l"]),
    pickerAction("filter", "Filter", ["ctrl", "o"]),
    closeAction()
  ];
  const onAction = (act, value) => {
    if (labelEditor()) {
      if (act === "label-save") saveLabel();
      else if (act === "close") labelEditor.set(null);
      return;
    }
    switch (act) {
      case "tab": {
        const mode = TREE_FILTER_MODES.find((m) => m === value);
        if (mode && mode !== filter()) setFilter(mode);
        return;
      }
      case "switch":
        return confirm(false);
      case "summarize":
        return confirm(true);
      case "label":
        if (!search().text) editLabel();
        return;
      case "filter":
        return cycleFilter(1);
      case "close":
        return escape();
      case "clear":
        return setSearch({ text: "", cursor: 0 });
    }
  };
  const term = () => {
    const shown = visible();
    const lookRows = shown.map((row) => {
      const id = row.node.entry.id;
      const facts = row.branch;
      return {
        id,
        depth: row.depth,
        branch: row.siblings > 1,
        last: row.lastSibling,
        guides: row.guides,
        active: activePath.has(id),
        label: labels().get(id),
        ...facts ? {
          graph: { cells: facts.shape.cells, split: facts.kind === "split" },
          parts: [
            facts.kind === "leaf" ? { t: rowText(facts.label), strong: true } : { t: rowText(facts.label) },
            ...facts.detail ? [{ t: rowText(` · ${facts.detail}`), s: "dim" }] : []
          ]
        } : { parts: partsOf(row.node.entry) }
      };
    });
    const editor = labelEditor();
    return {
      look: "omp.tree",
      entries: lookRows,
      field: search(),
      maxRows: maxVisible,
      label: editor ? editor.line : void 0,
      filterLabel: filter() === "default" ? "" : ` ${FILTER_LABELS[filter()]}`,
      total: rows.length
    };
  };
  return /* @__PURE__ */ jsx("col", { children: /* @__PURE__ */ jsxs(
    "picker",
    {
      title: "Session tree",
      subtitle: props.sessionName,
      icon: "git-branch",
      noun: "entries",
      size: "lg",
      layout: "tree",
      preview: "side",
      query: () => search().text,
      cursor: () => search().cursor,
      placeholder: "Search entries…",
      tabs: FILTER_TABS,
      tab: filter,
      items,
      order: () => visible().map((row) => row.node.entry.id),
      selected,
      current: leafId === null ? [] : [leafId],
      total: rows.length,
      empty,
      focus: () => labelEditor() ? "preview" : "list",
      actions,
      term,
      onKey,
      onSelect: (id) => {
        if (!labelEditor() && visible().some((row) => row.node.entry.id === id)) anchor.set(id);
      },
      onActivate: (id) => {
        if (labelEditor() || !visible().some((row) => row.node.entry.id === id)) return;
        anchor.set(id);
        confirm(false);
      },
      onAction: (act, event) => onAction(act, event.value),
      children: [
        graphPane,
        preview
      ]
    },
    PICKER_KEY
  ) });
  function graphPane() {
    if (branches.length === 0 || !conversationGraphShown()) return null;
    return /* @__PURE__ */ jsx(
      ConversationGraph,
      {
        rows: () => branches.map((row) => row.branch),
        currentLeaf: leafId ?? void 0,
        selected: () => rowOf(selected()),
        onPick: (id, activate) => {
          if (labelEditor()) return;
          anchor.set(id);
          if (activate) props.onSelect(id, { summarize: false });
        }
      }
    );
  }
  function preview() {
    const editor = labelEditor();
    if (editor)
      return [
        /* @__PURE__ */ jsx("text", { text: "Label", role: "omp.picker.title" }),
        /* @__PURE__ */ jsx("text", { spans: [{ t: "Empty to remove", s: "muted" }] }),
        /* @__PURE__ */ jsx("input", { text: editor.line.text, cursor: editor.line.cursor, prompt: "> ", sendable: false })
      ];
    const id = selected();
    const row = rows.find((r) => r.node.entry.id === id);
    if (!row) return null;
    const entry = row.node.entry;
    const label = labels().get(entry.id);
    const parts = partsOf(entry).map((part) => rowText(part.t)).join("");
    const out = [];
    const action = entry.type === "custom_message" ? compactionEntryLabel(entry, currentTheme().symbols) : void 0;
    const isHandoff = "customType" in entry && entry.customType === "handoff";
    if (entry.type === "message" || entry.type === "custom_message" && (!action || isHandoff)) {
      const target = {
        turnId: entry.id,
        isUserTurn: isUserRequestEntry(entry),
        entries: [entry]
      };
      const copy = targetCopy(target, collectBlocks(target));
      out.push(
        /* @__PURE__ */ jsx(
          "text",
          {
            text: rowText(action ?? `${copy.label[0].toUpperCase()}${copy.label.slice(1)}`),
            role: "omp.picker.title"
          }
        )
      );
      if (label) out.push(/* @__PURE__ */ jsx("text", { spans: [{ t: rowText(label), s: "warning" }] }));
      out.push(turnPreview(target, copy.content || parts));
    } else {
      out.push(/* @__PURE__ */ jsx("text", { text: parts, role: "omp.picker.title" }));
      if (label) out.push(/* @__PURE__ */ jsx("text", { spans: [{ t: rowText(label), s: "warning" }] }));
    }
    return out;
  }
}

// coding-agent/src/ui/overlays/pickers/rewind-selector.tsx
function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const block of content) {
    if (!block || typeof block !== "object" || !("type" in block)) continue;
    if (block.type === "text" && "text" in block && typeof block.text === "string") parts.push(block.text);
    else if (block.type === "toolCall" && "name" in block && "arguments" in block)
      parts.push(`${String(block.name)} ${Object.values(block.arguments).join(" ")}`);
  }
  return parts.join("\n");
}
function isRewindPoint(entry) {
  return entry.type === "message" && (entry.message.role === "user" || entry.message.role === "assistant");
}
function hasRewindPoint(entries) {
  return entries.some(isRewindPoint);
}
function rewindTargets(entries) {
  const targets = [];
  for (const entry of entries) {
    if (isRewindPoint(entry)) {
      const message = entry.message;
      targets.push({
        entryId: entry.id,
        turnId: entry.id,
        isUserTurn: message.role === "user",
        text: textOf(message.content),
        messages: [message]
      });
    } else if (entry.type === "message" && entry.message.role === "toolResult" && targets.length > 0) {
      const message = entry.message;
      const last = targets.pop();
      targets.push({
        ...last,
        entryId: entry.id,
        text: `${last.text}
${textOf(message.content)}`,
        messages: [...last.messages, message]
      });
    }
  }
  return targets;
}
function termTail(entries) {
  const tail = recentTranscriptEntries(entries);
  if (tail.some(isRewindPoint)) return tail;
  const newest = entries.findLastIndex(isRewindPoint);
  return newest < 0 ? tail : entries.slice(newest);
}
function filterPatterns(query) {
  return query.toLowerCase().split(/\s+/).filter(Boolean).map((word) => {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return /^[\p{Script=Latin}\p{N}_]+$/u.test(word) ? new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "u") : new RegExp(escaped, "u");
  });
}
function termLane(targets, views) {
  const texts = targets.map((target) => target.text.toLowerCase());
  return {
    turns: targets,
    targets,
    shows: (index) => {
      const target = targets[index];
      return target !== void 0 && views.blocks(target.entryId, target.messages).some(showsAnything);
    },
    text: (index) => texts[index] ?? "",
    holds: (index, entryId) => targets[index]?.entryId === entryId || targets[index]?.turnId === entryId
  };
}
var PART_KEY = /^([kt])(\d+)$/;
function meaningfulPart(part) {
  if (part.type === "toolCall") return true;
  if (part.type === "thinking") return part.thinking.trim() !== "";
  return part.type === "text" && part.text.trim() !== "";
}
function pageItems(replica) {
  const items = [];
  const owners = /* @__PURE__ */ new Map();
  const parts = /* @__PURE__ */ new Set();
  replica.turns.forEach((turn, index) => {
    const nodes = turn.blocks.flatMap((block) => block.native());
    const first = items.length;
    const head = turn.entries[0];
    const message = head?.type === "message" ? head.message : void 0;
    if (head && message?.role === "assistant") {
      const content = message.content;
      const lastPart = content.findLastIndex(meaningfulPart);
      const item = (node, top, part) => {
        owners.set(node, items.length);
        const whole = part >= lastPart;
        items.push({
          entryId: whole ? turn.entryId : head.id,
          turnId: turn.turnId,
          isUserTurn: false,
          ...whole ? {} : { part },
          node,
          top,
          turn: index
        });
      };
      let offset = 0;
      for (const node of nodes) {
        if (node.kind === "col" && String(node.props().role ?? "").startsWith("omp.assistant")) {
          for (const child of node.children()) {
            const slot = PART_KEY.exec(child.key() ?? "");
            if (!slot) continue;
            parts.add(child);
            item(child, node, offset + Number(slot[2]));
          }
          continue;
        }
        const key = node.props().key;
        const call = typeof key === "string" ? content.findIndex((part) => part.type === "toolCall" && part.id === key) : -1;
        if (call < 0) continue;
        item(node, node, call);
        offset = call + 1;
      }
    }
    if (items.length === first && nodes.length > 0) {
      owners.set(nodes[0], items.length);
      items.push({
        entryId: turn.entryId,
        turnId: turn.turnId,
        isUserTurn: turn.isUserTurn,
        node: nodes[0],
        top: nodes[0],
        turn: index
      });
    }
    let owner = first;
    for (const node of nodes) {
      const own = owners.get(node);
      if (own !== void 0) owner = own;
      else if (items.length > first) {
        const lastChild = node.children().findLast((child) => owners.has(child));
        owners.set(node, lastChild ? owners.get(lastChild) : owner);
      }
    }
  });
  return { items, owners, parts };
}
function pageLane(replica) {
  const page = computed(() => pageItems(replica));
  const texts = [];
  return {
    get turns() {
      return page().items;
    },
    replica,
    page,
    shows: (index) => {
      const item = page().items[index];
      return item !== void 0 && showsAnything(item.node);
    },
    text: (index) => {
      const item = page().items[index];
      const turn = item && replica.turns[item.turn];
      return turn ? texts[item.turn] ??= turnSearchText(turn.entries) : "";
    },
    holds: (index, entryId) => {
      const item = page().items[index];
      return item !== void 0 && replica.turns[item.turn]?.entries.some((entry) => entry.id === entryId) === true;
    }
  };
}
var NO_COLUMNS = [];
function nearestShown(lane, selected) {
  const count = lane.turns.length;
  if (selected < 0 || selected >= count) return lane.turns.findIndex((_, index) => lane.shows(index));
  if (lane.shows(selected)) return selected;
  for (let above = selected - 1; above >= 0; above--) if (lane.shows(above)) return above;
  for (let below = selected + 1; below < count; below++) if (lane.shows(below)) return below;
  return selected;
}
var PICK = "rewind-pick";
var FORK_PICK = "rewind-fork";
var NO_STRIP = [];
var kMarked = /* @__PURE__ */ Symbol("omp.rewind.marked");
function RewindSelector(props) {
  const owner = getOwner();
  const keep = (build) => runWithOwner(owner, () => untrack(build));
  const replay = props.replica;
  const replicas = /* @__PURE__ */ new Set();
  let expanded = false;
  onCleanup(() => {
    for (const replica of replicas) replica.dispose();
  });
  const views = new TurnViews(props.jobResults);
  const laneOf = (entries, clipped) => {
    if (!replay) return termLane(rewindTargets(entries), views);
    const replica = keep(() => replay(entries, clipped));
    replica.expanded.set(expanded);
    replicas.add(replica);
    return pageLane(replica);
  };
  const tail = replay ? recentTranscriptEntries(props.entries) : termTail(props.entries);
  const truncated = signal(tail.length < props.entries.length);
  const main = signal(laneOf(tail, truncated.peek()));
  const selected = signal(Math.max(0, main.peek().turns.length - 1));
  const variant = signal(0);
  const siblingSelected = signal(0);
  const filter = signal(void 0);
  const filtering = computed(() => filter() !== void 0);
  const loadFull = () => {
    if (!truncated.peek()) return;
    const previous = main.peek();
    const turnId = previous.turns[selected.peek()]?.turnId;
    const next = laneOf(props.entries, false);
    const restored = turnId === void 0 ? -1 : next.turns.findIndex((turn) => turn.turnId === turnId);
    batch(() => {
      main.set(next);
      truncated.set(false);
      selected.set(restored >= 0 ? restored : Math.max(0, next.turns.length - 1));
    });
    if (previous.replica) {
      replicas.delete(previous.replica);
      previous.replica.dispose();
    }
  };
  if (props.startAt !== void 0) {
    const startAt = props.startAt;
    const find = () => {
      const lane = main.peek();
      return lane.turns.findLastIndex((_, index2) => lane.holds(index2, startAt));
    };
    let index = find();
    if (index < 0 && truncated.peek()) {
      loadFull();
      index = find();
    }
    if (index >= 0) selected.set(index);
  }
  const counted = (label, rootId) => {
    const count = props.branchCount?.(rootId) ?? 1;
    return count > 1 ? `${label}${currentTheme().symbols.symbol("sep.dot")}${count} branches` : label;
  };
  const forks = /* @__PURE__ */ new Map();
  const columns = computed(() => {
    const turn = main().turns[selected()];
    const siblingPaths = props.siblingPaths;
    if (!turn || !siblingPaths) return NO_COLUMNS;
    let found = forks.get(turn.turnId);
    if (!found) {
      found = untrack(() => siblingPaths(turn.turnId)).filter((path) => path.entries.length > 0).map((path) => {
        const lane = laneOf(path.entries, path.entries[0].parentId !== null);
        const firstUser = path.entries.find(isUserTurnEntry);
        const label = replay ? firstUser && userTurnLabel(firstUser) || path.rootId : lane.targets?.[0]?.text.split("\n")[0] ?? "";
        return { rootId: path.rootId, label: counted(label, path.rootId), lane };
      });
      forks.set(turn.turnId, found);
    }
    return found;
  });
  const matches = computed(() => {
    const lane = main();
    const patterns = filterPatterns(filter()?.text ?? "");
    const shown = [];
    for (let index = 0; index < lane.turns.length; index++) {
      if (lane.shows(index) && patterns.every((pattern) => pattern.test(lane.text(index)))) shown.push(index);
    }
    return shown;
  });
  const outlined = () => variant() > 0 ? columns()[variant() - 1]?.lane.turns[siblingSelected()] : main().turns[selected()];
  const toMain = (index) => batch(() => {
    selected.set(index);
    variant.set(0);
    siblingSelected.set(0);
  });
  effect(() => {
    const at = selected();
    const next = nearestShown(main(), at);
    if (next !== at && next >= 0) untrack(() => toMain(next));
  });
  const move = (delta, accept) => {
    const lane = main();
    for (let at = selected() + delta; at >= 0 && at < lane.turns.length; at += delta) {
      if (lane.shows(at) && accept(lane.turns[at])) {
        toMain(at);
        return;
      }
    }
    if (delta < 0 && truncated()) {
      loadFull();
      move(delta, accept);
    }
  };
  const isUserTurn = (turn) => turn.isUserTurn;
  const anyTurn = () => true;
  const moveVertical = (delta) => {
    if (variant() === 0) {
      move(delta, anyTurn);
      return;
    }
    const lane = columns()[variant() - 1]?.lane;
    const count = lane?.turns.length ?? 0;
    let at = siblingSelected() + delta;
    while (lane && at >= 0 && at < count && !lane.shows(at)) at += delta;
    if (at >= 0 && at < count) siblingSelected.set(at);
    else if (delta === -1) {
      batch(() => {
        variant.set(0);
        siblingSelected.set(0);
      });
      move(-1, anyTurn);
    }
  };
  const stepFiltered = (delta, userTurnsOnly) => {
    const turns = main().turns;
    const shown = matches().filter((index) => !userTurnsOnly || turns[index].isUserTurn);
    const next = delta < 0 ? shown.findLast((index) => index < selected()) : shown.find((index) => index > selected());
    if (next !== void 0) selected.set(next);
    else if (delta < 0 && truncated()) {
      loadFull();
      stepFiltered(delta, userTurnsOnly);
    }
  };
  const rewind = () => {
    const target = filter() ? matches().includes(selected()) ? main().turns[selected()] : void 0 : outlined();
    if (target) props.onSelect(target.entryId, target.part);
  };
  const openFilter = () => batch(() => {
    filter.set({ text: "", cursor: 0 });
    variant.set(0);
    siblingSelected.set(0);
  });
  const setFilter = (line2) => {
    if (line2.text.trim()) loadFull();
    batch(() => {
      const changed = line2.text !== filter()?.text;
      filter.set(line2);
      if (!changed) return;
      const shown = matches();
      if (!shown.includes(selected()))
        selected.set(shown.findLast((index) => index < selected()) ?? shown.at(-1) ?? selected());
    });
  };
  const toggleExpanded = () => {
    views.toggleExpanded();
    expanded = !expanded;
    for (const replica of replicas) replica.expanded.set(expanded);
  };
  const pick = (place) => {
    if (place.turn < 0) return;
    if (place.column === "main") {
      if (variant() !== 0 || selected() !== place.turn) toMain(place.turn);
      return;
    }
    const at = columns().findIndex((column) => column.rootId === place.column) + 1;
    if (at === 0) return;
    batch(() => {
      variant.set(at);
      siblingSelected.set(place.turn);
    });
  };
  let ignoreEscapeUntil = props.ignoreEscapeUntil;
  const onKey = (key) => {
    if (key.kind === "release") return false;
    const deadline = ignoreEscapeUntil;
    ignoreEscapeUntil = void 0;
    if (key.id === "escape" && deadline !== void 0 && Date.now() < deadline) return true;
    const line2 = filter();
    const cancel = matchesSelectCancel(key);
    const id = selectKeyId(key);
    if (line2) {
      if (cancel) {
        filter.set(void 0);
        return true;
      }
      if (matchesAnyKey(key, appToolsExpandKeys())) {
        toggleExpanded();
        return true;
      }
      switch (id) {
        case "enter":
          rewind();
          return true;
        case "up":
        case "left":
          stepFiltered(-1, id === "left");
          return true;
        case "down":
        case "right":
          stepFiltered(1, id === "right");
          return true;
        case "backspace":
          if (line2.text.length === 0) {
            filter.set(void 0);
            return true;
          }
      }
      const next = editLine(line2, key);
      if (next) setFilter(next);
      return true;
    }
    if (cancel) {
      props.onCancel();
      return true;
    }
    if (matchesAnyKey(key, appToolsExpandKeys())) {
      toggleExpanded();
      return true;
    }
    switch (id) {
      case "f":
        openFilter();
        return true;
      case "up":
        moveVertical(-1);
        return true;
      case "down":
        moveVertical(1);
        return true;
      // At a fork ←/→ slide between its branches only; elsewhere they jump between user turns.
      case "left":
        if (variant() > 0) variant.set(variant() - 1);
        else if (columns().length === 0) move(-1, isUserTurn);
        return true;
      case "right":
        if (variant() < columns().length) {
          batch(() => {
            siblingSelected.set(0);
            variant.set(variant() + 1);
          });
        } else if (columns().length === 0) move(1, isUserTurn);
        return true;
      case "a":
      case "shift+a":
        loadFull();
        return true;
      case "enter":
        rewind();
        return true;
    }
    return false;
  };
  const counter = () => {
    if (filter()) {
      const shown = matches();
      if (shown.length === 0) return { t: "no matches", s: "error" };
      const at = shown.indexOf(selected());
      return { t: `${at >= 0 ? at + 1 : "-"}/${shown.length}`, s: "dim" };
    }
    const column = columns()[variant() - 1];
    if (column) return { t: `${siblingSelected() + 1}/${column.lane.turns.length}`, s: "dim" };
    return { t: `${selected() + 1}/${main().turns.length}`, s: "dim" };
  };
  const term = () => {
    const line2 = filter();
    const targets = main().targets ?? [];
    const turnAt = (index) => ({
      blocks: views.blocks(targets[index].entryId, targets[index].messages),
      outlined: variant() === 0 && index === selected()
    });
    const base = {
      // The terminal counts the turns of the current path, also while a branch column is outlined.
      counter: line2 ? counter() : { t: `${selected() + 1}/${targets.length}`, s: "dim" },
      filter: line2,
      sideLabel: !line2 && columns().length > 0 ? "branches" : "user turns",
      truncated: truncated(),
      rows: props.terminalRows?.()
    };
    if (line2) {
      const shown = matches();
      if (shown.length === 0)
        return { ...base, turns: [], columns: [], empty: `No items match "${line2.text.trim()}"` };
      return { ...base, turns: shown.map(turnAt), columns: [] };
    }
    const siblings = columns();
    if (siblings.length === 0) return { ...base, turns: targets.map((_, index) => turnAt(index)), columns: [] };
    const at = selected();
    return {
      ...base,
      turns: targets.slice(0, at).map((_, index) => turnAt(index)),
      columns: [
        {
          label: counted("current", main().turns[selected()]?.turnId ?? ""),
          active: variant() === 0,
          turns: targets.slice(at).map((_, index) => turnAt(at + index))
        },
        ...siblings.map((column, index) => ({
          label: column.label,
          active: variant() === index + 1,
          turns: (column.lane.targets ?? []).map((target, row) => ({
            blocks: views.blocks(target.entryId, target.messages),
            outlined: variant() === index + 1 && row === siblingSelected()
          }))
        }))
      ]
    };
  };
  const one = (view) => keep(() => never(view())()[0]);
  const markedNode = (source) => source[kMarked] ??= keep(
    () => never(
      source,
      (props2) => {
        const place = layout().places.get(source);
        if (!place) return props2;
        const actions = props2.actions;
        const pickable = place.turn >= 0 && actions?.click === void 0;
        if (!place.mark && !pickable) return props2;
        return {
          ...props2,
          ...place.mark ? { mark: place.mark } : {},
          ...pickable ? { actions: { ...actions, click: PICK } } : {}
        };
      },
      {
        handlers: {
          ...source.handlers,
          onAction: (act, event) => {
            const place = act === PICK ? layout().places.get(source) : void 0;
            if (place) pick(place);
            else source.handlers.onAction?.(act, event);
          }
        },
        // The initial pick may be taller than the pane: show its end when opening at the tail.
        reveal: () => {
          if (layout().places.get(source)?.mark !== "pick") return void 0;
          return props.startAt === void 0 ? "end" : "start";
        },
        // A reply's parts are items of their own: marked, and picked by a click, each on its node.
        children: source.kind === "col" && String(source.props().role ?? "").startsWith("omp.assistant") ? computed(
          () => source.children().map((child) => PART_KEY.test(child.key() ?? "") ? markedNode(child) : child)
        ) : source.children
      }
    )
  );
  const forkMarkers = /* @__PURE__ */ new Map();
  const forkMarker = (turnId) => {
    let node = forkMarkers.get(turnId);
    if (node === void 0) {
      const count = props.branchesAt?.(turnId) ?? 1;
      node = count > 1 ? one(() => /* @__PURE__ */ jsx(
        "text",
        {
          role: "omp.rewind.fork",
          wrap: "none",
          title: `${count} branches here`,
          spans: [
            { t: currentTheme().symbols.symbol("icon.branch"), s: "icon" },
            { t: String(count), s: "dim" }
          ],
          actions: { click: FORK_PICK },
          onAction: () => {
            const turn = main().turns.findIndex((item) => item.turnId === turnId);
            if (turn >= 0) pick({ column: "main", turn });
          }
        },
        `fork:${turnId}`
      )) : null;
      forkMarkers.set(turnId, node);
    }
    return node;
  };
  let earlierRow;
  const earlier = () => earlierRow ??= one(() => /* @__PURE__ */ jsxs("row", { role: "omp.rewind.earlier", gap: "xs", align: "center", children: [
    /* @__PURE__ */ jsx("kbd", { keys: ["a"] }),
    /* @__PURE__ */ jsx("text", { spans: [{ t: "load earlier turns", s: "muted" }] })
  ] }, "earlier"));
  let emptyText;
  const empty = () => emptyText ??= one(() => /* @__PURE__ */ jsx("text", { role: "omp.rewind.empty", spans: () => [{ t: `No turns match "${filter()?.text ?? ""}"`, s: "muted" }] }));
  const branchColumns = /* @__PURE__ */ new Map();
  const branchColumn = (key) => {
    let node = branchColumns.get(key);
    if (!node) {
      const column = () => layout().strip.find((item) => item.key === key);
      node = one(() => /* @__PURE__ */ jsxs("col", { role: "omp.rewind.branch", gap: "lg", tone: () => column()?.active ? "accent" : void 0, children: [
        /* @__PURE__ */ jsx("text", { role: "omp.rewind.branch.head", wrap: "none", spans: () => column()?.head ?? [] }),
        () => column()?.nodes ?? []
      ] }, key));
      branchColumns.set(key, node);
    }
    return node;
  };
  let stripRow;
  const strip = () => stripRow ??= one(() => /* @__PURE__ */ jsx("row", { role: "omp.rewind.strip", gap: "lg", align: "start", children: () => layout().strip.map((column) => branchColumn(column.key)) }, "strip"));
  const layout = computed(() => {
    const lane = main();
    const replica = lane.replica;
    const places = /* @__PURE__ */ new Map();
    const nodes = [];
    if (!replica || !lane.page) return { nodes, strip: NO_STRIP, places };
    const run = (out, of, from, picked, column, to) => {
      const source = of.replica;
      if (!source || !of.page) return;
      const { items, owners } = of.page();
      const blocks = source.blocks();
      const target = items[picked];
      const forksAt = /* @__PURE__ */ new Map();
      if (column === "main" && props.branchesAt) {
        const stripped = columns().length > 0 ? of.turns[selected()]?.turnId : void 0;
        for (const turn of source.turns) {
          const head2 = turn.blocks[0];
          if (!head2 || turn.turnId === stripped) continue;
          const node = forkMarker(turn.turnId);
          if (node) forksAt.set(head2, node);
        }
      }
      let after = false;
      for (let index = from; index < (to ?? blocks.length); index++) {
        const block = blocks[index];
        const fork = forksAt.get(block);
        if (fork) out.push(fork);
        for (const node of block.native()) {
          const item = owners.get(node) ?? -1;
          if (node === target?.top) {
            if (target.node === node) places.set(node, { mark: "pick", column, turn: item });
            else {
              places.set(node, { column, turn: item });
              let below = false;
              for (const child of node.children()) {
                const part = owners.get(child);
                if (part === void 0) continue;
                if (child === target.node) places.set(child, { mark: "pick", column, turn: part });
                else places.set(child, below ? { mark: "drop", column, turn: part } : { column, turn: part });
                if (part === picked) below = true;
              }
            }
            after = true;
          } else {
            places.set(node, after ? { mark: "drop", column, turn: item } : { column, turn: item });
            for (const child of node.children()) {
              const part = owners.get(child);
              if (part !== void 0) places.set(child, { column, turn: part });
            }
          }
          out.push(markedNode(node));
        }
      }
    };
    if (filter()) {
      const shown = matches();
      const { items, owners } = lane.page();
      const target = shown.includes(selected()) ? items[selected()] : void 0;
      const place = (node, turn) => void places.set(
        node,
        node === target?.node ? { mark: "pick", column: "main", turn } : { column: "main", turn }
      );
      for (const turn of new Set(shown.map((index) => items[index].turn))) {
        for (const block of replica.turns[turn].blocks) {
          for (const node of block.native()) {
            place(node, owners.get(node) ?? -1);
            for (const child of node.children()) {
              const part = owners.get(child);
              if (part !== void 0) place(child, part);
            }
            nodes.push(markedNode(node));
          }
        }
      }
      if (shown.length === 0) nodes.push(empty());
      return { nodes, strip: NO_STRIP, places };
    }
    if (truncated()) nodes.push(earlier());
    const siblings = columns();
    const anchorItem = lane.page().items[selected()];
    const anchor = anchorItem && replica.turns[anchorItem.turn];
    if (siblings.length === 0 || !anchor?.blocks[0]) {
      run(nodes, lane, 0, selected(), "main");
      return { nodes, strip: NO_STRIP, places };
    }
    const start = replica.blocks().indexOf(anchor.blocks[0]);
    run(nodes, lane, 0, -1, "main", start);
    const symbols = currentTheme().symbols;
    const count = siblings.length + 1;
    const head = (index, label) => {
      const active = index === variant();
      return [
        { t: `${symbols.symbol("icon.branch")} `, s: active ? "accent" : "dim" },
        { t: `${index + 1}/${count}`, s: active ? "accent" : "dim" },
        { t: `${symbols.symbol("sep.dot")}${label}`, s: active ? "strong" : "dim" }
      ];
    };
    const current = [];
    run(current, lane, start, variant() === 0 ? selected() : -1, "main");
    const branches = [
      {
        key: "current",
        active: variant() === 0,
        head: head(0, counted("current", anchor.turnId)),
        nodes: current
      }
    ];
    siblings.forEach((column, index) => {
      const active = variant() === index + 1;
      const turns = [];
      run(turns, column.lane, 0, active ? siblingSelected() : -1, column.rootId);
      branches.push({ key: column.rootId, active, head: head(index + 1, column.label), nodes: turns });
    });
    nodes.push(strip());
    return { nodes, strip: branches, places };
  });
  const hint = (keys, label) => /* @__PURE__ */ jsxs("row", { align: "center", gap: "xs", children: [
    keys.map((key) => /* @__PURE__ */ jsx("kbd", { keys: key })),
    /* @__PURE__ */ jsx("text", { spans: () => [{ t: label(), s: "muted" }] })
  ] });
  const button = (key, act, label, action, tone) => {
    const [bound] = getKeybindings().keysFor(action);
    const keyName = bound ?? (action === "tui.select.confirm" ? "enter" : "escape");
    return /* @__PURE__ */ jsx(
      ActionButton,
      {
        nodeKey: key,
        id: act,
        label,
        title: () => `${label()}  ${keyTitle(keyName)}`,
        tone,
        keys: kbdOf(keyName)
      }
    );
  };
  const bar = /* @__PURE__ */ jsxs(
    "row",
    {
      role: "omp.rewind.bar",
      align: "center",
      gap: "md",
      wrap: true,
      term: replay ? void 0 : term,
      onKey,
      onAction: (act) => {
        if (act === "rewind") rewind();
        else if (act === "cancel") {
          if (filter()) filter.set(void 0);
          else props.onCancel();
        }
      },
      children: [
        /* @__PURE__ */ jsx(
          "text",
          {
            spans: () => [
              { t: `${currentTheme().symbols.symbol("icon.rewind")} `, s: "accent" },
              { t: "Rewind", s: "strong" }
            ],
            wrap: "none"
          }
        ),
        () => filtering() ? /* @__PURE__ */ jsx(
          "input",
          {
            text: () => filter()?.text ?? "",
            cursor: () => filter()?.cursor ?? 0,
            prompt: "filter: ",
            placeholder: "words…",
            sendable: false,
            onEdit: (edit) => {
              const line2 = filter.peek();
              const next = line2 && never(line2, edit);
              if (!next) return;
              if (next.text.trim()) loadFull();
              filter.set(next);
            }
          }
        ) : null,
        /* @__PURE__ */ jsx("text", { spans: () => [counter()], wrap: "none" }),
        /* @__PURE__ */ jsxs("row", { gap: "md", role: "omp.overlay.hints", wrap: true, children: [
          hint([actionKbd("tui.select.up", "up"), actionKbd("tui.select.down", "down")], () => "step"),
          hint(
            [["left"], ["right"]],
            () => filter() ? "user turns" : columns().length > 0 ? "branches" : "user turns"
          ),
          () => filter() ? null : hint([["f"]], () => "filter"),
          () => !filter() && truncated() ? hint([["a"]], () => "earlier turns") : null
        ] }, "hints"),
        /* @__PURE__ */ jsxs("row", { align: "center", gap: "sm", role: "omp.actions", children: [
          /* @__PURE__ */ jsx("spacer", { grow: 1 }),
          button("cancel", "cancel", () => filter() ? "Show all" : "Cancel", "tui.select.cancel"),
          button("rewind", "rewind", () => "Rewind here", "tui.select.confirm", "accent")
        ] }, "actions")
      ]
    }
  );
  return replay ? [() => layout().nodes, bar] : bar;
}

// coding-agent/src/pickers.ts
function isTranscriptEntry(entry) {
  return entry.type === "message" || entry.type === "custom_message";
}
function indexBranches(roots) {
  const byId = /* @__PURE__ */ new Map();
  const order = [];
  const stack = [...roots];
  while (stack.length > 0) {
    const node = stack.pop();
    byId.set(node.entry.id, node);
    order.push(node);
    stack.push(...node.children);
  }
  const carries = /* @__PURE__ */ new Set();
  for (let index = order.length - 1; index >= 0; index--) {
    const node = order[index];
    if (isTranscriptEntry(node.entry) || node.children.some((child) => carries.has(child))) carries.add(node);
  }
  return { roots, byId, carries };
}
function forkSiblings(index, entryId) {
  const siblings = [];
  let node = index.byId.get(entryId);
  while (node) {
    const parentId = node.entry.parentId;
    const parent = parentId === null ? void 0 : index.byId.get(parentId);
    const level = parentId === null ? index.roots : parent?.children ?? [];
    for (const child of level) if (child !== node && index.carries.has(child)) siblings.push(child);
    if (!parent || isTranscriptEntry(parent.entry)) break;
    node = parent;
  }
  return siblings;
}
function siblingBranchPaths(index, entryId) {
  return forkSiblings(index, entryId).map((sibling) => {
    const entries = [];
    let node = sibling;
    while (node) {
      if (isTranscriptEntry(node.entry)) entries.push(node.entry);
      node = node.children.findLast((child) => index.carries.has(child));
    }
    return { rootId: sibling.entry.id, entries };
  });
}
export {
  RewindSelector,
  TreeSelector,
  forkSiblings,
  hasRewindPoint,
  indexBranches,
  isTranscriptEntry,
  open,
  sessionLeafCounts,
  siblingBranchPaths
};
