import assert from "node:assert/strict";
import { test } from "node:test";
import { COVERED_TEXT, NEXT_CHAT, WAITING_TEXT, allowCard, forgetQuestion, learnedLine, learnedOn, outsideIntro, sections, type LibraryItem } from "./libraryLogic";
import { whyNotPlain } from "./uxText.test";

const item = (over: Partial<LibraryItem>): LibraryItem => ({ kind: "agent", name: "x", description: "d", domain: "Finance", pack: null, badge: "builtIn", canChangeFiles: false, on: true, covered: false, waiting: false, origin: null, hasScripts: false, missing: false, ...over });

const items = [
  item({ name: "finance-lead", description: "Leads the finance helpers" }),
  item({ name: "comps-analyst", description: "Builds comparable company tables" }),
  item({ name: "scout", description: "Quick read-only search", domain: "General" }),
  item({ name: "mine", description: "My own", domain: "Your own", badge: "yours" }),
  item({ kind: "skill", name: "pdf-tools", description: "Work with PDF files", domain: "From outside", badge: "outside", waiting: true, on: false }),
  item({ kind: "skill", name: "plan-and-run", description: "Plan a job and run it", domain: "Finance" }),
];

test("agents come before skills; the person's own first, fields of work A to Z, General, then outside ones last", () => {
  const all = sections(items, "");
  assert.deepEqual(all.map((s) => [s.heading, s.count]), [["Agents", 4], ["Skills", 2]]);
  assert.deepEqual(all[0].domains.map((d) => d.domain), ["Your own", "Finance", "General"]);
  assert.deepEqual(all[0].domains[1].items.map((i) => i.name), ["comps-analyst", "finance-lead"], "A to Z inside a group");
  assert.deepEqual(all[1].domains.map((d) => d.domain), ["Finance", "From outside"]);
});

test("a search matches a name or a description, in either kind, and drops empty groups", () => {
  assert.deepEqual(sections(items, "comparable").flatMap((s) => s.domains.flatMap((d) => d.items.map((i) => i.name))), ["comps-analyst"]);
  assert.deepEqual(sections(items, "PDF").map((s) => s.count), [0, 1]);
  assert.deepEqual(sections(items, "zzz").map((s) => s.domains.length), [0, 0]);
});

test("learned-skill lines say when, where and from how many chats, and cope with what was not recorded", () => {
  assert.equal(learnedOn("2026-12-20T12:00:00"), "20 December 2026");
  assert.equal(learnedOn("nonsense"), null);
  assert.equal(learnedLine({ name: "a", description: "", learnedAt: "2026-12-20T12:00:00", projects: ["~/Desktop/ledger"], chats: 2 }), "Learned on 20 December 2026 · in ~/Desktop/ledger · from 2 chats");
  assert.equal(learnedLine({ name: "a", description: "", learnedAt: null, projects: [], chats: 1 }), "Learned earlier · from 1 chat");
  assert.equal(learnedLine({ name: "a", description: "", learnedAt: null, projects: ["~/a", "~/b", "~/c", "~/d"], chats: 0 }), "Learned earlier · in ~/a and ~/b and 2 more");
});

test("the card before an outside skill is let in says where it came from, what it can do, and that it is hidden until then", () => {
  const plain = allowCard(item({ kind: "skill", name: "pdf-tools", origin: "alice/pdf-tools 1.0.0 from skills.example.com", badge: "outside" }));
  assert.ok(plain[0].includes("alice/pdf-tools 1.0.0 from skills.example.com") && plain.join(" ").includes("brings no scripts") && plain.join(" ").includes("cannot see it"));
  const scripted = allowCard(item({ kind: "skill", name: "runner", origin: "x", hasScripts: true }));
  assert.ok(scripted.join(" ").includes("brings scripts, which the assistant could run on your computer") && !scripted.join(" ").includes("no scripts"));
});

test("the fixed sentences of the screen are plain words: no path, tool name, program name or brace", () => {
  for (const s of [NEXT_CHAT, COVERED_TEXT, WAITING_TEXT, forgetQuestion("tidy-the-ledger"), outsideIntro("skills.example.com"), ...allowCard(item({ name: "pdf-tools", origin: "somewhere" }))]) {
    assert.equal(whyNotPlain(s.replace("tidy-the-ledger", "").replace("pdf-tools", "").replace("skills.example.com", "")), null, s);
  }
});
