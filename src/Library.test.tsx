import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AddOutside, LibraryList } from "./Library";
import { type LibraryData, type LibraryItem } from "./libraryLogic";

const item = (over: Partial<LibraryItem>): LibraryItem => ({ kind: "agent", name: "x", description: "d", domain: "Finance", pack: null, badge: "builtIn", canChangeFiles: false, on: true, covered: false, waiting: false, origin: null, hasScripts: false, missing: false, ...over });
const data = (items: LibraryItem[], over: Partial<LibraryData> = {}): LibraryData => ({ line: "Library: 32 agents, 78 skills, verified", packs: [], items, learned: [], outsideFrom: "skills.example.com", ...over });
const noop = () => {};
const show = (d: LibraryData | null, more: Partial<Parameters<typeof LibraryList>[0]> = {}) =>
  renderToStaticMarkup(createElement(LibraryList, { data: d, query: "", open: null, asking: null, busy: false, notice: null, problem: null, onQuery: noop, onOpen: noop, onPack: noop, onSwitch: noop, onAsk: noop, onAnswer: noop, onAdd: noop, onList: noop, ...more }));

const base = data([
  item({ name: "finance-lead", description: "Leads the finance helpers", canChangeFiles: true }),
  item({ name: "scout", description: "Quick read-only search", domain: "General", on: false }),
  item({ name: "comps-analyst", badge: "yours", domain: "Your own", description: "My comps" }),
  item({ name: "comps-analyst", covered: true, description: "ours" }),
  item({ kind: "skill", name: "plan-and-run", description: "Plan a job" }),
]);

test("the top line, the search box and the groups are there; ours are 'Built in' and the person's 'Yours'", () => {
  const html = show(base);
  assert.ok(html.includes("Library: 32 agents, 78 skills, verified") && html.includes('aria-label="Search the library"'));
  assert.ok(html.includes(">Agents <") && html.includes(">Skills <") && html.includes("<h4>Finance</h4>") && html.includes("<h4>Your own</h4>"));
  assert.ok(html.includes(">Built in<") && html.includes(">Yours<"));
});

test("only an agent that can change files says so, and each switch says what it is", () => {
  const html = show(base);
  assert.equal(html.split(">Can change files<").length - 1, 1);
  assert.ok(html.includes('aria-label="finance-lead is on"') && html.includes('aria-label="scout is off"'));
  assert.match(html, /role="switch"[^>]*aria-checked="false"[^>]*aria-label="scout is off"/);
});

test("one of ours covered by the person's own is greyed, cannot be switched, and says whose is used", () => {
  const html = show(base);
  assert.ok(html.includes("Covered by yours. Yours is the one used."));
  assert.match(html, /<li class="lib-row covered"[\s\S]*?<button[^>]*role="switch"[^>]*disabled=""/);
});

test("a skill from outside that is not allowed yet has no switch to turn on, says it is waiting, and offers a review", () => {
  const d = data([item({ kind: "skill", name: "pdf-tools", domain: "From outside", badge: "outside", waiting: true, on: false, origin: "alice/pdf-tools 1.0.0 from skills.example.com" })]);
  const html = show(d);
  assert.match(html, /role="switch"[^>]*disabled=""[^>]*>/);
  assert.ok(html.includes("Waiting for your OK. The assistant cannot see it yet.") && html.includes(">Review<") && html.includes(">From outside<"));
  const card = show(d, { asking: { what: "allow", name: "pdf-tools" } });
  assert.ok(card.includes("pdf-tools came from outside: alice/pdf-tools 1.0.0 from skills.example.com.") && card.includes(">Allow it<") && card.includes(">Not now<"));
});

test("a learned skill shows where and when, and Forget asks first and names what is lost", () => {
  const d = data([], { learned: [{ name: "tidy-the-ledger", description: "Drop blank rows", learnedAt: "2026-12-20T12:00:00", projects: ["~/Desktop/ledger"], chats: 2 }] });
  const html = show(d);
  assert.ok(html.includes("Learned by the assistant") && html.includes("Learned on 20 December 2026 · in ~/Desktop/ledger · from 2 chats") && html.includes(">Forget<"));
  assert.ok(!html.includes("library-forget-card"));
  const asked = show(d, { asking: { what: "forget", name: "tidy-the-ledger" } });
  assert.ok(asked.includes("Forget tidy-the-ledger? The assistant will no longer know it. This cannot be undone.") && asked.includes(">Forget it<") && asked.includes(">Keep it<"));
  assert.match(asked, /<button[^>]*disabled=""[^>]*>Forget<\/button>/, "no second question while one is open");
});

test("a search narrows the list and says so when nothing matches; a library that did not verify says that line instead", () => {
  assert.ok(show(base, { query: "nothing-like-this" }).includes("Nothing matches."));
  const html = show(data([], { line: "Agent library not verified" }));
  assert.ok(html.includes("Agent library not verified") && !html.includes("78 skills"));
  assert.ok(!show(data([], { line: null })).includes("data-testid=\"library-line\""));
});

const packed = data(
  [
    item({ name: "finance-lead" }),
    item({ name: "legal-advisor", description: "Contracts and privacy", domain: "Legal and compliance", pack: "legal", on: false, badge: "checked", origin: "Source: github.com/wshobson/agents · Licence: MIT" }),
    item({ kind: "skill", name: "gdpr-data-handling", domain: "Legal and compliance", pack: "legal", on: false, badge: "checked", hasScripts: true }),
    item({ name: "python-pro", domain: "Software development", pack: "software", badge: "checked" }),
  ],
  { packs: [{ id: "legal", title: "Legal and compliance", on: false, agents: 1, skills: 1 }, { id: "software", title: "Software development", on: true, agents: 1, skills: 0 }] },
);

test("each pack has its own switch and counts; its items are listed only when the pack is opened, each with a switch", () => {
  const closed = show(packed);
  assert.match(closed, /role="switch"[^>]*aria-checked="false"[^>]*aria-label="Legal and compliance pack is off"/);
  assert.match(closed, /role="switch"[^>]*aria-checked="true"[^>]*aria-label="Software development pack is used when needed"/);
  assert.ok(closed.includes("Off · 1 agent, 1 skill") && closed.includes("Used when needed · 1 agent<") && closed.includes("picks from these when a job calls for them"));
  assert.ok(closed.includes("finance-lead") && !closed.includes("legal-advisor") && !closed.includes("python-pro"), "pack items wait under their pack");
  const open = show(packed, { open: "legal" });
  assert.ok(open.includes('aria-label="legal-advisor is off"') && open.includes('aria-label="gdpr-data-handling is off"') && !open.includes("python-pro"));
  assert.match(open, /aria-expanded="true"[^>]*aria-label="Hide what is in Legal and compliance"/);
  assert.ok(show(packed, { open: "software" }).includes('aria-label="python-pro is used when needed"'));
});

test("work from an outside collection is not called built in: it says who checked it, where it came from, its licence and whether it brings scripts", () => {
  const open = show(packed, { open: "legal" });
  assert.ok(open.includes(">From outside, checked by us<") && open.includes("Source: github.com/wshobson/agents · Licence: MIT") && open.includes(">Brings scripts<"));
  assert.ok(!open.slice(open.indexOf("Legal and compliance"), open.indexOf("Software development pack")).includes(">Built in<"));
});

test("a search finds items inside packs, also inside a pack that is off, and says so", () => {
  const html = show(packed, { query: "privacy" });
  assert.ok(html.includes("legal-advisor") && html.includes("<h4>Legal and compliance</h4>") && !html.includes("finance-lead") && !html.includes("library-pack\""));
  assert.ok(html.includes(">Pack off<") && html.includes("brings back only this one"));
  assert.ok(!show(packed, { query: "python" }).includes(">Pack off<"), "an item of a pack that is on has no such label");
});

test("engine words in anything it sends are swapped before they are shown", () => {
  const html = show(data([item({ name: "a", description: "Run omp update, see https://my.omp.sh/x" })]), { problem: "omp failed" });
  assert.ok(!/\bomp\b/i.test(html), html);
});

test("the add sheet says it uses the internet and keeps results hidden until allowed; results have an Add button and nothing is added by looking", () => {
  const html = renderToStaticMarkup(createElement(AddOutside, { from: "skills.example.com", words: "pdf", found: [{ spec: "@alice/pdf-tools", description: "Work with PDF files", version: "1.0.0" }], busy: false, problem: null, onWords: noop, onSearch: noop, onAdd: noop, onClose: noop }));
  assert.ok(html.includes("looked for at skills.example.com, so this uses the internet") && html.includes("hidden from the assistant until you read where it came from and allow it"));
  assert.ok(html.includes("@alice/pdf-tools") && html.includes(">Add<") && html.includes(">Look<"));
});

test("the skills of other apps: what listing them costs, in this computer's own numbers, and one choice that says what it means", () => {
  const html = show({ ...data([]), otherApps: { count: 2163, listed: 2163, sources: [{ id: "claude", name: "Claude", count: 1546, listed: 1546 }] } });
  assert.ok(html.includes("2,163 skills from other programs on this computer") && html.includes("only how many there are") && html.includes(">Only when I ask for one<") && !html.includes("List them to the AI"));
  assert.ok(html.includes("The AI may find skills of Claude") && html.includes("1,546"), "a switch for each program");
  const kept = show({ ...data([]), otherApps: { count: 2163, listed: 0 } });
  assert.ok(kept.includes("wait until you ask for one: type / and its name") && kept.includes("does not pick these by itself") && kept.includes(">List them to the AI<") && !kept.includes("Only when I ask"));
  assert.ok(!show({ ...data([]), otherApps: null }).includes("library-other-apps"));
});

