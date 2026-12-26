// A made-up document with a pretend Ravi, Priya and AI, all in this page. Each has a real LiveHost, so what arrives is what would
// arrive; only signing, sending and the disk are pretended. Nothing leaves the page.
import { createHash } from "node:crypto";
import * as Y from "yjs";
import type { Finished, HostOptions, Opened, Says } from "../../../src/live/host.ts";
import { LiveHost } from "../../../src/live/host.ts";
import type { Person, PersonId, Waiting } from "../../source.ts";
import { ROOT } from "../../../src/live/blocks.ts";
import { Gate } from "../gate.ts";
import type { DocSave, DocSource, Here, NotAdded, Place } from "../source.ts";

export type DocScene = "normal" | "empty" | "offline" | "main_off" | "disk_full" | "checking" | "refused" | "odd" | "ai_new" | "ai_undone" | "stopped" | "long";
export const SCENES: DocScene[] = ["normal", "empty", "offline", "main_off", "disk_full", "checking", "refused", "odd", "ai_new", "ai_undone", "stopped", "long"];
type Block = [kind: "p" | "h1" | "h2" | "h3" | "quote" | "ul" | "ol" | "table", ...words: string[]];

export function blocks(list: Block[]): Y.XmlElement[] {
  const text = (name: string, words: string, attrs: Record<string, unknown> = {}) => { const e = new Y.XmlElement(name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v as string); if (words) e.insert(0, [new Y.XmlText(words)]); return e; };
  const box = (name: string, kids: Y.XmlElement[]) => { const e = new Y.XmlElement(name); e.insert(0, kids); return e; };
  return list.map(([kind, ...w]) => {
    if (kind === "p") return text("paragraph", w[0]!);
    if (kind === "quote") return box("blockquote", w.map((x) => text("paragraph", x)));
    if (kind === "ul" || kind === "ol") return box(kind === "ul" ? "bulletList" : "orderedList", w.map((x) => box("listItem", [text("paragraph", x)])));
    if (kind === "table") return box("table", w.map((row, r) => box("tableRow", row.split("|").map((x) => box(r ? "tableCell" : "tableHeader", [text("paragraph", x)])))));
    return text("paragraph", w[0]!, { level: Number(kind[1]) });
  });
}
const PLAN: Block[] = [["h1", "Launch plan"], ["p", "We open the new shop on 12 February. The first week is for friends and suppliers only."], ["h2", "Risks"], ["p", "Shelves arrive on 3 February. If they are late, we open with tables."], ["h2", "Who does what"], ["p", "Ravi books the electrician. Priya writes the invitations."], ["ul", "Paint the front before the 5th", "Ask the guard for the back door key", "देविका दुकान की चाबी लाएगी"], ["h2", "Money"], ["table", "Item|Planned|Paid", "Shelves|60,000|30,000", "Lamps|42,000|0"], ["quote", "Keep it simple. People come for the furniture, not for the party."]];
const LINE = "The shelves in the back room are measured again, and the electrician comes before the painter so that nothing has to be opened twice. ";
/** 200 pages of about 500 words. */
export const LONG_PAGES = 200;
export const longPlan = (pages = LONG_PAGES): Block[] => Array.from({ length: pages }, (_, p): Block[] => [["h2", `Page ${p + 1}`], ...Array.from({ length: 7 }, (_, k): Block => ["p", `${p + 1}.${k + 1} ${LINE.repeat(3)}`.trim()]), ["ul", "Shelves and lamps", "Paint, brushes and tape", "Invitations"]]).flat();

/** One computer: a host, what is on its disk, and what core would say about it. */
class Side {
  readonly host: LiveHost; readonly gate: Gate; readonly has = new Set<string>(); private n = 0;
  constructor(readonly person: PersonId, readonly device: string, readonly team: Team, records: Opened[]) {
    const o: HostOptions = { team: "made-up", doc: "plan", device, person, roots: { [ROOT]: "xml" }, records, says: (id) => team.says.get(id) };
    this.host = new LiveHost(o); this.gate = new Gate(this.host); for (const r of records) this.has.add(r.id);
  }
  /** Signs what is finished. */
  sign(): Opened[] {
    const out = this.host.finished().map((f: Finished): Opened => ({ id: createHash("sha256").update(`${this.device} ${++this.n} `).update(f.kind).update(f.content).digest("base64url"), author: this.person, device: f.by, kind: f.kind, ai: f.ai, content: f.content }));
    for (const r of out) this.team.says.set(r.id, "now");
    this.hear(out); return out;
  }
  hear(records: Opened[]): void { const l = records.filter((r) => !this.has.has(r.id)); for (const r of l) this.has.add(r.id); this.gate.take(l, (id) => this.team.says.get(id), this.team.unproven); }
  text(n: number): Y.XmlText { const find = (x: Y.XmlFragment): Y.XmlText[] => x.toArray().flatMap((k) => (k instanceof Y.XmlText ? [k] : find(k as Y.XmlElement))); return find(this.host.doc.getXmlFragment(ROOT))[n]!; }
  /** Where `at` in the view's text is, for everyone. */
  place(text: Y.XmlText, at: number): Place { const [c, k] = this.host.view.realId(text)!.split(":").map(Number); return Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex((Y.getItem(this.host.copy.doc.store, Y.createID(c!, k!)).content as Y.ContentType).type, at, -1)); }
}
export class Team { readonly says = new Map<string, Says>(); readonly log: Opened[] = []; readonly unproven = new Set<string>(); }

export class DemoDoc implements DocSource {
  readonly team = new Team(); readonly mine: Side; readonly ravi: Side; readonly priya: Side;
  online = true;
  private readonly cbs = new Set<() => void>(); private readonly notes = new Map<string, string>(); private readonly times = new Map<string, string>();
  private list: Here[] = []; private work: ReturnType<DocSource["ai"]> = null; private saved: DocSave = { at: "everyone" }; private wait: Waiting = null; private lost: NotAdded[] = []; private met: { mine: string[]; theirs: string[]; who: PersonId }[] = [];
  private full = false; private readonly ticking: ReturnType<typeof setInterval>;
  /** Changes of mine that the others do not have, and theirs that I do not have. */
  private out: Opened[] = []; private readonly in: Opened[] = [];
  stopped = false;

  constructor(readonly scene: DocScene = "normal", pages = LONG_PAGES) {
    const asha = new Side("a", "asha-1", this.team, []);
    if (scene !== "empty") asha.host.doc.getXmlFragment(ROOT).insert(0, blocks(scene === "long" ? longPlan(pages) : PLAN));
    asha.host.close(); this.team.log.push(...asha.sign());
    [this.mine, this.ravi, this.priya] = ([["k", "quinn-1"], ["r", "ravi-1"], ["p", "priya-1"]] as const).map(([p, d]) => new Side(p, d, this.team, [...this.team.log])) as [Side, Side, Side];
    if (scene !== "empty" && scene !== "offline") { this.list = [{ person: "p", moved: 1, ...this.spot(this.priya, 1, 86) }, { person: "r", moved: 1, ...this.spot(this.ravi, 5, 27) }]; if (scene === "main_off") this.list.shift(); }
    if (scene === "offline") { this.wait = { kind: "offline" }; this.online = false; }
    if (scene === "main_off") this.wait = { kind: "main_off", name: "Asha's office computer", since: new Date(Date.now() - 130 * 60_000).toISOString(), waiting: 3 };
    if (scene === "main_off") this.saved = { at: "with", people: ["r"] };
    if (scene === "disk_full") { this.full = true; this.saved = { at: "drive_full", why: "This computer's disk is full." }; }
    if (scene === "refused") this.lost = [{ id: "l1", why: "You could only read here when they were written.", words: "Call Mehta about the lamps before Friday." }];
    if (scene === "ai_new" || scene === "ai_undone") {
      this.answer("tighten", 3, [[0, 29, "Shelves arrive on 3 February"], [29, 100, ", lamps on 6 February. If either is late, we open with tables."]]);
      if (scene === "ai_undone") { this.type(this.ravi, 3, 200, " Ravi: call Mehta if late."); this.settle(); } // the page then presses Undo
    }
    if (scene === "odd") { this.online = false; this.type(this.mine, 3, 28, ", but Mehta said the 5th"); this.type(this.ravi, 3, 18, "4 February in the morning, not "); this.reconnect(); }
    if (scene === "stopped") this.newer();
    this.ticking = setInterval(() => this.tick(), 100);
  }
  destroy(): void { clearInterval(this.ticking); }
  private spot(s: Side, n: number, at: number): { anchor: Place; head: Place } { const t = s.text(n), p = s.place(t, Math.min(at, t.length)); return { anchor: p, head: p }; }
  private changed(): void { for (const f of [...this.cbs]) f(); }

  // ---- what core and the connection would do ----
  private tick(): void {
    for (const s of [this.mine, this.ravi, this.priya]) s.host.tick();
    this.settle();
    if (this.saved.at === "everyone" || this.saved.at === "sending") { const now: DocSave = this.mine.host.copy.openUpdate() || this.out.length ? { at: "sending" } : { at: "everyone" }; if (now.at !== this.saved.at) { this.saved = now; this.changed(); } }
  }
  /** Everything finished reaches everyone who can be reached. */
  settle(): void {
    if (!this.full) this.out.push(...this.mine.sign());
    const news = [...this.ravi.sign(), ...this.priya.sign()];
    this.ravi.hear(news); this.priya.hear(news); this.in.push(...news); this.team.log.push(...news);
    if (!this.online) return;
    const out = this.out.splice(0), into = this.in.splice(0);
    if (into.length) this.mine.hear(into);
    if (out.length) { this.team.log.push(...out); this.ravi.hear(out); this.priya.hear(out); }
    if (out.length || into.length) this.changed();
  }
  goOffline(): void { this.settle(); this.online = false; this.wait = { kind: "offline" }; this.changed(); }
  /** Back: whoever wrote in the same sentence meanwhile is said. */
  reconnect(): void {
    this.mine.host.close(); this.ravi.host.close(); this.priya.host.close();
    this.out.push(...this.mine.sign()); const news = [...this.ravi.sign(), ...this.priya.sign()]; this.in.push(...news);
    const mine = this.out.filter((r) => r.kind === "yjs" && !r.ai).map((r) => r.id);
    for (const who of ["r", "p"]) { const theirs = this.in.filter((r) => r.author === who && r.kind === "yjs" && !r.ai).map((r) => r.id); if (mine.length && theirs.length) this.met = [...this.met, { mine, theirs, who }]; }
    this.team.log.push(...news); this.ravi.hear(news); this.priya.hear(news);
    this.online = true; this.wait = null; this.settle(); this.changed();
  }
  rule(id: string, says: Says): void { this.team.says.set(id, says); for (const s of [this.mine, this.ravi, this.priya]) s.gate.take([], (x) => this.team.says.get(x), this.team.unproven); this.changed(); }
  /** The team confirms the computer behind these changes, or takes that back. */
  confirm(ids: string[], yes: boolean): void { for (const id of ids) if (yes) this.team.unproven.delete(id); else this.team.unproven.add(id); for (const s of [this.mine, this.ravi, this.priya]) s.gate.take([], (x) => this.team.says.get(x), this.team.unproven); this.changed(); }
  /** Someone with a newer LiOS adds a part this one does not know. */
  newer(): void { const e = new Y.XmlElement("drawing"); e.insert(0, [new Y.XmlText("Plan of the shop: door, till, two rows of shelves")]); this.ravi.host.doc.getXmlFragment(ROOT).insert(2, [e]); this.ravi.host.close(); this.settle(); }

  // ---- the pretend people ----
  /** Types into the n-th text of the document, as one change. */
  type(s: Side, n: number, at: number, words: string, remove = 0): string | undefined {
    const t = s.text(n), p = Math.min(at, t.length); s.host.doc.transact(() => { if (remove) t.delete(p, remove); t.insert(p, words); });
    s.host.close(); const made = s.sign(), r = made.at(-1); if (!r) return undefined; // a side's own `sign` leaves the sending to `settle`
    if (s === this.mine) this.out.push(...made); else { this.in.push(...made); this.team.log.push(...made); for (const x of [this.ravi, this.priya]) x.hear(made); this.move(s, t, p + words.length); }
    if (this.online) this.settle();
    return r.id;
  }
  /** No carets of others: their marks would cut the text into pieces, which hides faults in tests. */
  nobody(): void { this.list = []; this.changed(); }
  /** Ravi begins the empty document. */
  first(words: string): void { this.ravi.host.doc.getXmlFragment(ROOT).insert(0, blocks([["p", words]])); this.ravi.host.close(); this.settle(); }
  private move(s: Side, t: Y.XmlText, at: number): void { const p = s.place(t, at); this.list = this.list.map((h) => (h.person === s.person ? { ...h, anchor: p, head: p, moved: h.moved + 1 } : h)); this.changed(); }
  /** Letter after letter. */
  async typeSlowly(s: Side, n: number, at: number, words: string, ms = 90): Promise<void> { for (const c of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(words)) { this.type(s, n, at, c.segment); at += c.segment.length; await new Promise((r) => setTimeout(r, ms)); } }

  // ---- the pretend AI ----
  private idsOf(step: string): string[] { return [...this.mine.host.copy.log.values()].filter((c) => c.step === step).map((c) => c.id); }
  /** Replaces parts of the n-th text: [from, to, words]. All at once, or word by word. */
  answer(step: string, n: number, parts: [from: number, to: number, words: string][]): void {
    const real = this.realText(n);
    for (const [from, to, words] of [...parts].reverse()) { const problems = this.mine.host.aiEdit(step, () => { const end = Math.min(to, real.length); if (end > from) real.delete(from, end - from); real.insert(from, words); }); if (problems.length) throw new Error(problems.join(", ")); }
    this.times.set(step, new Date().toISOString()); this.settle(); this.changed();
  }
  private realText(n: number): Y.XmlText { const [c, k] = this.mine.host.view.realId(this.mine.text(n))!.split(":").map(Number); return (Y.getItem(this.mine.host.copy.doc.store, Y.createID(c!, k!)).content as Y.ContentType).type as Y.XmlText; }
  /** An answer of `edits` small changes at the end of the first texts, one after the other. */
  async write(step: string, edits: number, ms = 20, where = "Risks"): Promise<void> {
    const texts = [...Array(this.scene === "long" ? 40 : 6).keys()].filter((n) => n % 2 === 1); this.mine.host.writing = step; this.work = { doing: "reading" }; this.changed(); if (ms) await new Promise((r) => setTimeout(r, ms * 20));
    this.work = { doing: "writing", where }; this.changed();
    for (let i = 0; i < edits && this.work; i++) {
      await new Promise<void>((ok) => this.mine.gate.whenFree(() => { const t = this.realText(texts[i % texts.length]!); this.mine.host.aiEdit(step, () => t.insert(t.length, ` word${i + 1}`)); ok(); }));
      this.times.set(step, new Date().toISOString());
      if (ms) await new Promise((r) => setTimeout(r, ms));
    }
    this.mine.host.writing = null; this.work = null; this.settle(); this.changed();
  }

  // ---- DocSource ----
  get host() { return this.mine.host; } get gate() { return this.mine.gate; }
  me = (): Person => this.people()[0]!;
  private readonly everyone: Person[] = [{ id: "k", name: "Quinn", here: true }, { id: "p", name: "Priya", here: true }, { id: "r", name: "Ravi", here: true }, { id: "a", name: "Asha", here: false }];
  people = () => this.everyone; title = () => (this.scene === "empty" ? "Untitled" : "Launch plan"); waiting = () => this.wait; save = () => this.saved; checking = () => this.scene === "checking"; here = () => this.list; ai = () => this.work;
  stopAi(): void { this.work = null; this.changed(); }
  writtenAt = (step: string) => this.times.get(step); meetings = () => this.met; notAdded = () => this.lost;
  dealtWith(id: string): void { this.lost = this.lost.filter((l) => l.id !== id); this.changed(); }
  retrySave = async () => { this.full = false; this.saved = { at: "everyone" }; this.settle(); this.changed(); };
  /** The last place told, for tests. */
  myCaret: { anchor: Place; head: Place } | null = null;
  caret(at: { anchor: Place; head: Place } | null): void { this.myCaret = at; }
  note(key: string, value?: string): string { if (value !== undefined) this.notes.set(key, value); return this.notes.get(key) ?? ""; }
  subscribe(f: () => void): () => void { this.cbs.add(f); return () => { this.cbs.delete(f); }; }
}
