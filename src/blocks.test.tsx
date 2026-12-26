import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Chat } from "./shell/ChatTools";
import { setDevAccess } from "./devView";
import { Advanced } from "./Advanced";
import { SupportFile } from "./SupportFile";
import { About } from "./About";
import { setShowsAll } from "./expandAll";
import { AnswerFooter } from "./Sources";
import { Markdown } from "./Markdown";
import { ThinkingBlock } from "./ThinkingBlock";
import { setShowsAll } from "./expandAll";
import { Memory, Ways } from "./Memory";
import { ChatSettingsView, SignOut } from "./Settings";

// Developer mode is on, the most a person can show.
(globalThis as unknown as { localStorage: object }).localStorage = { getItem: (k: string) => (k === "lios.dev" ? "1" : null), setItem: () => {} };

setDevAccess({ allowed: true, forbiddenByAdmin: false });
const noop = () => {};
/** What the part "Help" of the settings holds; its window stands over the page and cannot be drawn to a string. */
const Help = () => createElement("div", null, createElement(SupportFile), createElement(Advanced), createElement(About));
// The closed look is what these tests are about; a new window starts with the work shown.
setShowsAll(false);
// With __SUPPORT_TERMINAL__ false (every shipping build) the words must not exist anywhere a person can reach, Developer mode on or off.
// The same file is bundled once with the constant true as a positive control, so a pass means something.
/** The marks round the newest words are only colour; what is said is the same without them. */
const unmarked = (html: string) => html.replace(/<\/?w-[a-d]\b[^>]*>/g, "");

test("the full-terminal buttons and words exist only in a support build", () => {
  const chat = renderToStaticMarkup(createElement(Chat, { run: noop, onFork: noop, onHistory: noop, onProblem: noop, onTerminal: noop, onTerminalView: noop }));
  const settings = renderToStaticMarkup(createElement(Help));
  const seen = /full terminal/i.test(chat);
  assert.equal(seen, __SUPPORT_TERMINAL__, chat);
  assert.equal(/terminal/i.test(settings), false, "Settings never mentions a terminal");
  assert.match(chat, /Copy last reply/, "the rest of the row is still there");
});

test("the thinking block streams open, closes to its first line and the time, and shows nothing when there is no text", () => {
  const live = unmarked(renderToStaticMarkup(createElement(ThinkingBlock, { text: "Weighing [a file] first", live: true, startedAt: Date.now() })));
  assert.match(live, /Thinking…/);
  assert.match(live, /Weighing \[a file\] first/);
  setShowsAll(true);
  const done = unmarked(renderToStaticMarkup(createElement(ThinkingBlock, { text: "Weighing [a file] first", live: false, startedAt: Date.now() - 12000 })));
  assert.match(done, /Thought for 1[23] seconds/);
  assert.match(done, /aria-expanded="true"[\s\S]*Weighing/, "a finished thought stays open");
  assert.equal(renderToStaticMarkup(createElement(ThinkingBlock, { text: "  ", live: false })), "");
});

test("Developer mode is a folded-away switch under Advanced, and an administrator's lock removes the switch and turns the mode off even when it was left on", () => {
  setDevAccess({ allowed: true, forbiddenByAdmin: false });
  const open = renderToStaticMarkup(createElement(Help));
  assert.match(open, /<section data-testid="advanced"><div class="k-fold"><button[^>]*aria-expanded="false"[^>]*>(?:(?!<\/button>).)*Advanced/, "folded away until opened");
  assert.doesNotMatch(open, /Developer mode/, "the switch is only there when it is opened");
  assert.match(renderToStaticMarkup(createElement(Advanced, { open: true })), /<input[^>]*type="checkbox"(?:(?!<\/label>).)*Developer mode/);
  assert.match(open, /Make a support file/);
  const chatOn = renderToStaticMarkup(createElement(Chat, { run: noop, onFork: noop, onHistory: noop, onProblem: noop, onTerminal: noop, onTerminalView: noop }));
  assert.equal(/full terminal/i.test(chatOn), __SUPPORT_TERMINAL__, "Developer mode on: the support build shows its terminal buttons");
  setDevAccess({ allowed: false, forbiddenByAdmin: true });
  try {
    const locked = renderToStaticMarkup(createElement(Help));
    assert.doesNotMatch(locked, /Developer mode|Advanced/, "no switch");
    assert.match(locked, /Make a support file/, "help stays");
    const chatLocked = renderToStaticMarkup(createElement(Chat, { run: noop, onFork: noop, onHistory: noop, onProblem: noop, onTerminal: noop, onTerminalView: noop }));
    assert.equal(/full terminal/i.test(chatLocked), false, "the stored 'on' is ignored: even a support build shows no terminal button");
  } finally { setDevAccess({ allowed: true, forbiddenByAdmin: false }); }
});

test("the thinking block grows with the text, all of it, and formats paragraphs, lists and emphasis", () => {
  const first = unmarked(renderToStaticMarkup(createElement(ThinkingBlock, { text: "First I check the **totals**.", live: true, startedAt: Date.now() })));
  const more = "First I check the **totals**.\n\nThen:\n\n- compare the rows\n- look for gaps\n\nLast, *recheck*.";
  const grown = unmarked(renderToStaticMarkup(createElement(ThinkingBlock, { text: more, live: true, startedAt: Date.now() })));
  assert.ok(grown.length > first.length);
  assert.match(grown, /<strong>totals<\/strong>/);
  assert.match(grown, /<li>compare the rows<\/li>/);
  assert.match(grown, /<em>recheck<\/em>/);
  assert.match(grown, /<p>Then:<\/p>/, "paragraphs");
  assert.doesNotMatch(grown, /max-height|overflow/, "no box that scrolls by itself: the chat follows");
  assert.match(grown, /class="caret"/, "a caret while it streams");
  assert.match(grown, /data-state="live"/);
});

test("a finished thinking block stays open; with the work shown short it is one line, the thought's first line and the time, whose header can open it", () => {
  setShowsAll(true);
  assert.match(renderToStaticMarkup(createElement(ThinkingBlock, { text: "- a\n- b", live: false })), /aria-expanded="true"[\s\S]*thinking-text[\s\S]*<li>/);
  setShowsAll(false);
  const done = renderToStaticMarkup(createElement(ThinkingBlock, { text: "- **Compare** the rows\n- b", live: false, startedAt: Date.now() - 4000 }));
  assert.match(done, /data-state="done"/);
  assert.match(done, /<button[^>]*aria-expanded="false"/);
  assert.match(done, /Thought for [345] seconds/);
  assert.match(done, /class="thinkfirst"[^>]*>Compare the rows</, "closed, it says its first line as plain words");
  assert.doesNotMatch(done, /thinking-text|<li>/, "the rest only when opened");
});

test("Settings has no switch for the AI's thinking: it is always on, and only an administrator's lock is said in words", () => {
  const view = { thinking: true, thinkingOffByAdmin: false, policyProblem: null, company: false };
  const on = renderToStaticMarkup(createElement(ChatSettingsView, { view }));
  assert.doesNotMatch(on, /type="checkbox"/);
  assert.doesNotMatch(on, /Show the AI's reasoning/i);
  assert.match(on, /the AI(&#x27;|')s thinking as it works/);
  assert.doesNotMatch(on, /administrator/i, "nothing limits it, so nothing is said");
  const locked = renderToStaticMarkup(createElement(ChatSettingsView, { view: { ...view, thinking: false, thinkingOffByAdmin: true } }));
  assert.match(locked, /Your administrator has turned the AI(&#x27;|')s thinking off/);
  assert.doesNotMatch(locked, /type="checkbox"/);
});

test("the host's line about who worked out the figures shows under an answer, and nothing shows without it", () => {
  const line = "Worked out by the assistant, not by the Finance Suite.";
  assert.match(renderToStaticMarkup(createElement(AnswerFooter, { text: line })), /data-testid="answer-footer">Worked out by the assistant, not by the Finance Suite\.</);
  assert.equal(renderToStaticMarkup(createElement(AnswerFooter, {})), "");
});

test("several accounts of one provider: each is signed out by itself, all of them only after a second question", () => {
  const noop = () => {};
  const accounts = [{ id: 1, label: "work@example.com", detail: "", active: true }, { id: 2, label: "home@example.com", detail: "Plus", active: false }];
  const draw = (asking: boolean) => renderToStaticMarkup(createElement(SignOut, { title: "ChatGPT", accounts, asking, busy: false, onOne: noop, onAskAll: noop, onAll: noop, onClose: noop }));
  const list = draw(false);
  assert.ok(list.includes("The others stay signed in.") && list.includes("work@example.com") && list.includes("in use now") && list.includes("home@example.com") && list.includes("Sign out of all 2…"));
  const ask = draw(true);
  assert.ok(ask.includes("Sign out of all 2 accounts? You will have to sign in again") && ask.includes(">Keep them<") && !ask.includes("home@example.com"));
});

test("a line the AI ends is a line on the screen, in lists and with bold words too; code, tables and a file read beside keep their own rule", () => {
  const html = (text: string, lines = true) => renderToStaticMarkup(createElement(Markdown, { text, onLink: () => {}, lines }));
  assert.match(html("one\ntwo **bold**\nthree"), /<p>one<br\/>\s*two <strong>bold<\/strong><br\/>\s*three<\/p>/);
  assert.match(html("- a\n  b\n- c"), /<li>a<br\/>\s*b<\/li>/);
  assert.doesNotMatch(html("```\na\nb\n```\n\n| x | y |\n|---|---|\n| 1 | 2 |"), /<br/);
  assert.equal(html("one  \ntwo").match(/<br/g)?.length, 1, "a break the AI wrote itself is not doubled");
  assert.doesNotMatch(html("one\ntwo", false), /<br/);
});

test("what LiOS remembers also shows the ways of working it has learnt: by plain name, to be read whole, found and forgotten", () => {
  const way = { name: "price-notes", description: "Keeps prices with their date.", learnedAt: "2026-12-20T10:00:00Z", projects: [], chats: 2, text: "Write the day beside each price.", hidden: false };
  const draw = (find: string, all = [way]) => renderToStaticMarkup(createElement(Ways, { all, find, onForget: async () => {} }));
  assert.match(draw(""), /<strong>Price notes<\/strong>: Keeps prices with their date\./);
  assert.match(draw(""), /aria-label="Read it all: Price notes"/);
  assert.match(draw(""), /aria-label="Forget: Price notes"/);
  assert.match(draw("beside PRICE"), /Price notes/);
  assert.equal(draw("unrelated"), "");
  assert.equal(draw("", []), "");
  assert.doesNotMatch(draw(""), /A key was hidden here/);
  assert.match(draw("", [{ ...way, hidden: true }]), /A key was hidden here/);
});

test("a memory page with no facts but a learnt way does not say that nothing is remembered", () => {
  const start = { memories: [], more: false };
  assert.match(renderToStaticMarkup(createElement(Memory, { start })), /Nothing is remembered yet/);
  const way = { name: "price-notes", description: "Keeps prices.", learnedAt: null, projects: [], chats: 0, text: "", hidden: false };
  const shown = renderToStaticMarkup(createElement(Memory, { start, startWays: [way] }));
  assert.doesNotMatch(shown, /Nothing is remembered yet/);
  assert.match(shown, /Price notes/);
  // "Nothing found" only when neither a fact nor a way of working holds the words.
  const fact = { bank: "b", store: "said" as const, id: "1", text: "Rent is due on the 5th.", at: "2026-12-20 10:00:00", folder: "", hidden: false };
  const find = (words: string) => renderToStaticMarkup(createElement(Memory, { start: { memories: [fact], more: false }, startWays: [way], startFind: words }));
  assert.match(find("zebra"), /Nothing found/);
  assert.doesNotMatch(find("price"), /Nothing found|Nothing fits/);
});
