// Made-up documents for looking at the screens (teamMock.ts): the words are real changes of three pretend people, so what is opened, typed and taken back here goes the way it
// goes in a team. Only signing, sending and the disk are pretended. Not TypeScript for the same reason as teampart/documents.js.
import { b64e } from "../../team/src/codec.ts";
import { blocksOf } from "../../team/src/live/blocks.ts";
import { DemoDoc } from "../../team/ui/doc/demo/source.ts";

const AT = 6e4, ago = (min) => new Date(Date.now() - min * AT).toISOString();
/** `changed`: something of it is to be told again. `parts()` is what the helper would tell. */
export function teamDocs(changed, kind) {
  const demo = new DemoDoc("normal"); demo.destroy();
  demo.type(demo.ravi, 7, 35, ". Ravi does it on Monday"); demo.type(demo.priya, 1, 35, ", a Thursday");
  const carets = demo.here().filter((h) => h.person === "p").map((h) => ({ person: h.person, moved: h.moved, anchor: JSON.stringify(h.anchor), head: JSON.stringify(h.head) }));
  const at = blocksOf(demo.host.copy.doc), risks = at.find((b) => b.text.startsWith("Shelves arrive"));
  const row = (id, title, more) => ({ id, title, team: false, by: "k", people: ["k"], here: [], recent: 1, can_write: true, can_share: true, suggestions: 0, save: { at: "everyone" }, ...more });
  let rows = kind === "docs_none" ? [] : [
    row("plan", "Launch plan", { team: true, by: "a", people: ["k", "p", "r", "a", "d"], here: ["p"], recent: 9, can_share: false, suggestions: 1 }),
    row("prices", "Supplier prices", { people: ["k", "p"], recent: 8, save: { at: "with", people: ["p"] } }),
    row("rota", "Rota for March, all three shops and the stall at the Saturday market", { by: "r", people: ["k", "r", "p"], recent: 7, can_share: false, not_added: 1 }),
    row("note", "Notes for the bank", { recent: 6, not_shared: true, save: { at: "here" } }),
    row("old", "Old shop, closing", { by: "a", people: ["k", "a"], recent: 5, can_write: false, can_share: false, left: "removed" }),
  ];
  const suggested = risks ? [{ id: "s1", asked: "r", ai: "AI", question: "Say what we do if the lamps are late too", say: "The plan only speaks of the shelves.", given: ["#Shop opening"], at: ago(12), edits: [{ block: risks.id, was: risks.text, put: `${risks.text} If the lamps are late, we borrow two from Mehta.` }] }] : [];
  const logs = new Map([["plan", demo.team.log.map((r, i, all) => ({ id: r.id, author: r.author, device: r.device, kind: r.kind, content: b64e(r.content), says: "now", n: i + 1, seen: i, came: ago((all.length - i) * 30) }))]]);
  const opened = new Map(), fresh = {}, log = (id) => { if (!logs.has(id)) logs.set(id, []); return logs.get(id); };
  const find = (id) => { const r = rows.find((x) => x.id === id); if (!r) throw new Error("This document is not here."); return r; };
  const change = (id, more) => { rows = rows.map((r) => (r.id === id ? { ...r, ...more } : r)); changed(); };
  let n = 0;
  const calls = {
    async createDocument({ title, people }) { const id = `new${++n}`; rows = [...rows, row(id, title, { recent: 10 + n, team: !people, people: people ? ["k", ...people] : ["k", "p", "r", "a", "d"] })]; changed(); return id; },
    async copyDocument(from, d) { const id = await calls.createDocument(d); logs.set(id, [...log(from)]); return id; },
    async renameDocument(id, title) { change(id, { title }); },
    async shareDocument(id, who) { change(id, who === "team" ? { everyone: true, people: ["k", "p", "r", "a", "d"] } : { people: [...find(id).people, ...who] }); },
    async takeOffDocument(id, person) { change(id, { people: find(id).people.filter((p) => p !== person) }); },
    async leaveDocument(id) { change(id, { left: "by me", can_write: false }); },
    async askAi() { return { say: "This is the demo: no AI is asked." }; }, async stopAi() {},
    async answerSuggestion(id, s, took) { const x = suggested.find((y) => y.id === s); if (x) x.answer = { by: "k", took }; change(id, { suggestions: 0 }); },
    async docOpen(id) { find(id); const token = `t${++n}`; opened.set(token, id); fresh[token] = "0"; changed(); return { token, doc: id, team: "made-up", device: `this-${id}`, person: "k", unsigned: [], aside: [] }; },
    async docMore(token, from) { const id = opened.get(token), all = log(id); return { at: all.length, more: false, device: `this-${id}`, rows: all.slice(from), redo: [], gone: [] }; },
    async docWrite(token, words) { const id = opened.get(token), all = log(id); for (const w of words) all.push({ id: `mine-${++n}`, author: "k", device: `this-${id}`, kind: w.kind, content: w.content, ...(w.ai ? { ai: w.ai } : {}), says: "now", n: all.length + 1, seen: all.length, came: ago(0) }); fresh[token] = String(all.length); setTimeout(changed); return words.map(() => null); },
    async docRedone() {}, async docDraft() {}, async docHere() {}, async docKeep() {}, async docAside() {}, async docClose(token) { opened.delete(token); delete fresh[token]; },
  };
  const parts = () => ({ documents: kind === "docs_failed" ? { failed: "Your computer's disk didn't answer." } : rows, docs_fresh: { ...fresh }, docs_ai: kind !== "docs_noai", ...Object.fromEntries([...new Set(opened.values())].map((id) => [`doc:${id}`, { ...find(id), carets: id === "plan" ? carets : [], suggested: id === "plan" ? suggested : [], kept: id === "rota" ? [{ id: "k1", words: "Meera takes the Sunday.", why: "You could only read here when they were written." }] : [], ai: null }])) });
  return { calls, parts };
}
