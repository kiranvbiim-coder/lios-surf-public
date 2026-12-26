// The open document at this computer: LiveHost with the words, and what goes between it and the team program (DocFeed, ui/source.ts). It is what the
// document screen reads (DocSource). Nothing here says "saved" before the team program has answered that it is on the disk.
import * as Y from "yjs";
import { b64d, b64e, parseStrict } from "../../src/codec.ts";
import { blocksOf, fits, putOf, ROOT, write, type Block } from "../../src/live/blocks.ts";
import { isAiId } from "../../src/live/ai.ts";
import { info, type LiveChange } from "../../src/live/changes.ts";
import { LiveHost, lettersOf, localName, overName, piecesOf, Typed, typedIn, type Finished, type Opened } from "../../src/live/host.ts";
import { openTyping } from "../../src/live/seal.ts";
import type { DocFeed, DocMore, DocRedo, DocRow, DocsSource, DocumentView, DocWords, Person, PersonId, SuggestionView, TeamSource, Waiting } from "../source.ts";
import { Gate } from "./gate.ts";
import { STARTED_AGAIN, TAKEN } from "./words.ts";
import type { DocSave, DocSource, Here, NotAdded, Place } from "./source.ts";

export type DeskDocs = DocFeed & Pick<DocsSource, "document"> & Partial<Pick<DocsSource, "stopAi" | "answerSuggestion" | "fresh">>;
/** `quiet`: no window: no clock of its own, and nobody is told that somebody is here. */
export interface DeskOptions { quiet?: boolean; clock?: () => number }
/** One step of the history: words of one person in one go. `ids`: the changes, `gone`: they have no effect now. */
export interface Moment { id: string; by: PersonId; /** whose AI wrote it, `by` took it in */ ai?: PersonId; undo?: true; came?: string; added: string; removed: string; ids: string[]; gone: boolean }
export type SuggestionState = "open" | "taken" | "undone" | "left" /* no place for it any more: all its paragraphs were changed since */ | "past";

const DRAFT_MS = 250, BEAT_MS = 5000, CARET_MS = 150, /** two people wrote in one sentence "at the same time" only if one of them was away */ APART_MS = 10_000, SLEPT_MS = 15_000, TOO_LARGE = "This is too long for one change of a document, so it was left out. What stands around it is there.", SAME_GO_MS = 900_000, SHOWN = 400;
type Row = Omit<DocRow, "content"> & { made: number };

export class DocDesk implements DocSource {
  readonly host: LiveHost; readonly gate: Gate;
  readonly #rows = new Map<string, Row>(); #at: number; #device: string; #redo: DocRedo[]; readonly #tried = new Set<string>(); #out: DocWords[] = []; #redoing: { done: string[]; words: DocWords[] } | null = null;
  /** Whether the last words arrived is not known: look before they are given again. */ #unsure = false;
  #busy: Promise<void> | null = null; #again = false; #closed = false; #error: { why: string; full: boolean } | null = null; #over = false;
  /** How often something was written here, and how far that is on the disk. */
  #rev = 0; #kept = 0; #drafted: string; #taking = false; #wasOpen = false; #timers = new Set<ReturnType<typeof setInterval>>(); #soon: ReturnType<typeof setTimeout> | null = null; #told: string | undefined;
  #met: { mine: string[]; theirs: string[]; who: PersonId }[] = []; /** on their way to the disk */ #keep: NotAdded[] = []; readonly #gone = new Set<string>(); /** two who went back to one moment, looked at once */ readonly #settled = new Set<string>(); #heard = 0; #aside = 0; /** this computer has new keys, and the words are not typed again yet */ #switched = false; #waits = false; #left: NotAdded[] = []; #caret = "null"; #caretAt = 0; readonly #cbs = new Set<() => void>(); readonly #stop: () => void; readonly #now: () => number;
  private constructor(private team: TeamSource, private docs: DeskDocs, readonly id: string, /** its name in the records */ readonly doc: string, private token: string, host: LiveHost, first: { rows: Map<string, Row>; at: number; device: string; redo: DocRedo[]; draft: string }, private o: DeskOptions) {
    this.host = host; this.gate = new Gate(host); this.#rows = first.rows; this.#at = first.at; this.#device = first.device; this.#redo = first.redo; this.#drafted = first.draft; this.#now = o.clock ?? Date.now; this.#rev = 1; this.#heard = this.#now(); this.#aside = 0; // what a restart closed is not signed yet
    host.doc.on("update", () => { if (!this.#taking) this.#wrote(); });
    this.#stop = team.subscribe(() => { const now = docs.fresh?.()[token]; if (now === undefined || now !== this.#told) { this.#told = now; if (!o.quiet) void this.settle(); } this.#changed(); });
    if (o.quiet) return;
    this.#timers.add(setInterval(() => this.beat(), DRAFT_MS)); this.#timers.add(setInterval(() => { void docs.docHere(token, JSON.parse(this.#caret) as { anchor: string; head: string } | null).catch(() => {}); if (this.#error) void this.settle(); }, BEAT_MS));
  }
  static async open(team: TeamSource, docs: DeskDocs, id: string, o: DeskOptions = {}): Promise<DocDesk> {
    const first = await docs.docOpen(id), rows = new Map<string, Row>(), records: Opened[] = [], made = 0; let at = 0, m: DocMore;
    do { m = await docs.docMore(first.token, at); at = m.at; for (const r of m.rows) { if (r.content !== undefined) records.push(opened(r)); else { const x = records.find((y) => y.id === r.id); if (!x) continue; } rows.set(r.id, { ...rows.get(r.id), ...bare(r), made }); } } while (m.more);
    const draft = first.draft ? b64d(first.draft) : null;
    const host = new LiveHost({ team: first.team, doc: first.doc, device: m.device, person: first.person, roots: { [ROOT]: "xml" }, records, says: (x) => rows.get(x)?.says, unproven: { has: (x) => !!rows.get(x)?.unproven }, unsigned: first.unsigned.map((u) => ({ kind: u.kind, content: b64d(u.content), ai: u.ai !== undefined })), aside: first.aside, draft, ...(o.clock ? { clock: o.clock } : {}) });
    const desk = new DocDesk(team, docs, id, first.doc, first.token, host, { rows, at, device: m.device, redo: m.redo, draft: first.draft ?? "" }, o);
    const old = draft && (parseStrict(draft) as { device: string; stale: unknown[] }); if (m.redo.length || (old && (old.device !== m.device || old.stale.length))) desk.#retype(m.redo, false);
    await desk.settle(); return desk;
  }

  // ---- between the words and the disk ----
  #wrote(): void { this.#rev++; if (!this.#soon && !this.#closed && !this.o.quiet) this.#soon = setTimeout(() => { this.#soon = null; void this.settle(); }, DRAFT_MS); this.#changed(); }
  /** Now and then: closes what has paused, and takes along what was closed by a press elsewhere. */
  beat(): void {
    if (this.#now() - this.#heard > SLEPT_MS) { this.#heard = this.#now(); void this.settle(); return; } // it slept: first what was closed for it meanwhile, then it closes the rest
    this.host.tick(); const open = this.host.copy.openUpdate() !== null; if ((this.#wasOpen && !open) || this.#rev !== this.#kept) void this.settle(); this.#wasOpen = open; }
  /** Fetches what is new, and brings everything written here onto the disk. Resolves when both are done; what went wrong is in `save()`. */
  settle(): Promise<void> {
    if (this.#over) return Promise.resolve(); if (this.#busy) { this.#again = true; return this.#busy; }
    return (this.#busy = (async () => { do { this.#again = false; await this.#work(); } while (this.#again && !this.#over); })().finally(() => { this.#busy = null; }));
  }
  async #work(): Promise<void> {
    try {
      if (this.#unsure) await this.#join(); await this.#news(); if (this.gate.free) { if (this.canWrite()) this.#twice(); /* what he may not write can settle nothing, and would be tried for ever */ if (this.#view?.can_write === false) this.host.close(); /* no waiting for the end of the sentence: it reaches nobody, and he is told so */ } else this.#later(); await this.#save(); if (this.#error) { this.#error = null; this.#changed(); }
    } catch (e) {
      const x = e as Error & { full?: boolean }; if (x.message === STARTED_AGAIN && !this.#unsure) { this.#unsure = this.#again = true; return; }
      this.#error = { why: x.message, full: !!x.full || /disk full/i.test(x.message) }; if (x.message === TAKEN) this.#over = true; this.#changed();
    }
  }
  /** LiOS was started again while this window stayed, or a line broke before the answer. The words here are the newest there are; those of them that did reach the disk are not given again. */
  async #join(): Promise<void> {
    await this.docs.docMore(this.token, this.#at).catch((e: Error) => { if (e.message !== STARTED_AGAIN) throw e; }); // another window that has it by now keeps it
    const first = await this.docs.docOpen(this.id), have = new Set(first.unsigned.map((u) => u.content)); this.token = first.token; this.#at = 0; await this.#news((r) => { if (r.content && r.author === first.person) have.add(r.content); });
    for (const u of first.unsigned) if (u.kind === "yjs" && u.ai === undefined) this.host.saved(b64d(u.content)); // closed from the draft, while this window was taken for gone
    this.#out = this.#out.filter((w) => !have.has(w.content) && !this.host.overtaken.has(localName(b64d(w.content)))); if (this.#redoing?.done.some((id) => !this.#redo.some((r) => r.id === id))) this.#redoing = null; this.#drafted = first.draft ?? ""; this.#unsure = false; this.#rev++;
  }
  /** What waits for a letter that is being composed is done as soon as it is finished. Nothing else waits with it. */
  #later(): void { if (this.#waits) return; this.#waits = true; this.gate.whenFree(() => { this.#waits = false; void this.settle(); }); }
  /** What touches the words waits until a letter is finished. */
  #free<T>(f: () => T): Promise<T> { return new Promise((ok, no) => this.gate.whenFree(() => { try { ok(f()); } catch (e) { no(e as Error); } })); }
  async #news(each?: (r: DocRow) => void): Promise<void> {
    this.#heard = this.#now(); const fresh: Opened[] = [], came: Row[] = []; let any = false, m: DocMore;
    do { m = await this.docs.docMore(this.token, this.#at); this.#at = m.at; for (const r of m.rows) { any = true; each?.(r); const row: Row = { ...bare(r), made: this.#rows.get(r.id)?.made ?? this.#now() }; if (!this.#rows.has(r.id)) came.push(row); this.#rows.set(r.id, row); if (r.content !== undefined) fresh.push(opened(r)); } } while (m.more);
    if (any) { this.#taking = true; try { this.gate.take(fresh, (id) => this.#rows.get(id)?.says, { has: (id) => !!this.#rows.get(id)?.unproven }); } finally { this.#taking = false; } this.#meet(came); this.#changed(); }
    if (m.gone.some((g) => !this.#gone.has(g.id))) { if (this.gate.free) await this.#left_(m.gone); else this.#later(); }
    if (m.device !== this.#device) this.#switched = true; this.#device = m.device; this.#redo = m.redo; if (!this.#switched && !m.redo.some((r) => !this.#tried.has(r.id))) return; if (!this.gate.free) { this.#later(); return; }
    if (this.#redoing) await this.#giveRedone(); if (!this.gate.free) { this.#later(); return; } const other = this.#switched; this.#switched = false; this.#retype(m.redo, other); // CONTRACT 5.4 and 6.4: typed again under the new keys, once
  }
  /** Words core will never sign leave the document, with everything typed after them: all of it is kept under the name of the first. */
  async #left_(gone: DocMore["gone"]): Promise<void> {
    const more: NotAdded[] = [], done: string[] = [], kept = this.#view?.kept ?? []; this.host.finished().forEach((f) => { this.#out.push(this.#word(f)); });
    for (const g of gone) { if (this.#gone.has(g.id)) continue; this.#gone.add(g.id); const words = this.host.notSigned(b64d(g.content)), why = kept.find((k) => k.id === g.id)?.why ?? "You could not write here any more when they were sent."; if (words.trim()) more.push({ id: g.id, words, why }); else if (more.length) done.push(g.id); }
    const { log } = this.host.copy; this.#out = this.#out.filter((w) => w.kind !== "yjs" || log.has(localName(b64d(w.content)))); if (more.length || done.length) await this.docs.docKeep(this.token, more, done);
  }
  #retype(redo: DocRedo[], other: boolean): void {
    const lost = redo.map((r) => ({ id: r.id, content: b64d(r.content), ai: r.ai !== undefined })), r = other ? this.host.newDevice(this.#device, lost) : this.host.again(lost), name = redo.find((x) => x.ai)?.ai;
    for (const x of redo) this.#tried.add(x.id); this.#left = r.left.filter((x) => x.id && x.words.trim()).map((x) => ({ id: x.id, words: x.words, why: "This computer got new keys, and the place where you wrote them is gone." }));
    this.#redoing = { done: r.done, words: r.changes.map((f) => this.#word(f, name)) }; this.#rev++;
  }
  async #giveRedone(): Promise<void> { const r = this.#redoing; if (r && (r.done.length || r.words.length)) await this.docs.docRedone(this.token, r.done, r.words).catch((e: Error) => { if (e.message !== TAKEN && e.message !== STARTED_AGAIN) this.#unsure = true; throw e; }); this.#redoing = null; }
  #word(f: Finished, name?: string): DocWords { const step = f.ai ? openTyping(f.content)?.step : undefined; return { kind: f.kind, content: b64e(f.content), by: f.by, ...(f.ai ? { ai: this.#suggested.find((s) => s.id === step)?.ai ?? name ?? "AI" } : {}) }; }
  async #save(): Promise<void> {
    const rev = this.#rev; await this.#giveRedone(); this.#out.push(...this.host.finished().map((f) => this.#word(f)));
    while (this.#out.length) {
      const some = this.#out.slice(0, 50), said = await this.docs.docWrite(this.token, some).catch((e: Error) => { if (e.message !== TAKEN && e.message !== STARTED_AGAIN) this.#unsure = true; throw e; });
      for (const x of said) { if (x !== null && "not_saved" in x) throw Object.assign(new Error(x.not_saved), { full: !!x.full }); if (x !== null && !this.gate.free) { this.#later(); return; } const w = this.#out.shift()!; if (x === null) continue; const content = b64d(w.content), words = this.host.notSigned(content); if (words.trim()) this.#keep.push({ id: localName(content), words, why: x.never }); }
    }
    for (const v of this.host.tooLarge.splice(0)) this.#keep.push({ id: localName(new TextEncoder().encode(v)), words: v.length > 200 ? `${v.slice(0, 200)}…` : v, why: TOO_LARGE });
    if (this.host.aside.size > this.#aside) { const n = this.host.aside.size; await this.docs.docAside(this.token, [...this.host.aside]); this.#aside = n; }
    if (this.#keep.length) { const more = this.#keep; await this.docs.docKeep(this.token, more, []); this.#keep = this.#keep.filter((k) => !more.includes(k)); } // before the draft that still has them is thrown away
    const d = this.host.draft(), draft = d ? b64e(d) : ""; if (draft !== this.#drafted) { await this.docs.docDraft(this.token, draft); this.#drafted = draft; } // only now: until its words are in the records, the old one has them
    if (this.#kept !== rev) { this.#kept = rev; this.#changed(); }
  }
  /**
   * Two took one proposal at the same moment, or went back to the same moment of the document: two people, or one at two computers. Its words stand
   * twice. The one whose number is later takes his back, by itself, if nothing is lost by it (`#gives`): rather words twice than a word gone.
   */
  #twice(): void {
    this.#standsAgain();
    const { copy } = this.host, out = copy.withoutEffect(), by = new Map<string, Map<string, { n: number; l: LiveChange[] }>>(), known = new Map(this.#suggested.map((s) => [s.id, s]));
    for (const c of copy.log.values()) {
      if (!c.step || c.undo || out.has(c.id)) continue; const s = known.get(c.step); if (s ? !this.#took(s, c) : !c.step.startsWith("back:")) continue;
      const m = by.get(c.step) ?? new Map<string, { n: number; l: LiveChange[] }>(), g = m.get(c.device ?? c.author) ?? { n: 0, l: [] }; by.set(c.step, m); m.set(c.device ?? c.author, g); g.n = Math.max(g.n, this.#rows.get(c.id)?.n ?? Infinity); g.l.push(c);
    }
    for (const m of by.values()) { const mine = m.get(this.#device); if (!mine || mine.n === Infinity || m.size < 2) continue; const before = [...m].filter(([d, g]) => d !== this.#device && g.n < mine.n).map(([, g]) => g.l); if (!before.length) continue; const ids = mine.l.map((c) => c.id);
      const once = [...ids, ...before.flat().map((c) => c.id), "", ...[...copy.log.values()].filter((c) => c.over && !out.has(c.id)).map((c) => c.id)].join(); if (this.#settled.has(once)) continue; this.#settled.add(once);
      if (!namesIn(mine.l).length || !before.some((l) => namesIn(l).length)) { if (before.some((l) => holds(l, mine.l))) this.host.setEffect(ids, false); continue; } // a proposal, or steps that do not say what they left out
      const more = this.#gives(mine.l, before.flat(), [...m].filter(([d, g]) => d !== this.#device && g.n >= mine.n).flatMap(([, g]) => g.l), out); if (!more) continue;
      const next = more.size ? this.host.backTo(more) : ""; this.note("gaveWay", `${this.note("gaveWay")}\n${JSON.stringify([ids, before.flat().map((c) => c.id), next])}`.trim()); this.host.setEffect(ids, false); if (next) this.host.writeWithout(more, next);
    }
  }
  /**
   * May mine be taken back, since `theirs` stay? Had this one seen more than they when he went back, what only he had seen is left out once more: a step
   * says itself what it left out (CONTRACT 6.4, `over`). That list is only a claim, so what counts is how the document reads: as if only this one had gone
   * back, and without what only they left out, block by block and in the same order. `later`: goings back whose makers may rely on mine, so mine can't
   * rely on them. Answers what is to be left out once more, or null: both stay.
   */
  #gives(mine: LiveChange[], theirs: LiveChange[], later: LiveChange[], out: ReadonlySet<string>): Set<string> | null {
    const { copy } = this.host, all = [...copy.log.values()].map((c) => ({ c, name: overName(c) })), over = new Set(namesIn(mine)), not = new Set([...mine, ...theirs, ...later]), ids = (l: Iterable<LiveChange>) => [...l].map((c) => c.id);
    // Somebody left out once more something that this one had left out too: it stands beside mine for the same reason.
    const again = all.filter(({ c, name }) => c.over && !not.has(c) && !out.has(c.id) && !over.has(name) && c.over.some((x) => over.has(x))).map(({ c }) => c), there = new Set<string>(), only = new Set<string>();
    for (const c of [...theirs, ...again]) { const n = this.#rows.get(c.id)?.n ?? Infinity, said = new Set(c.over); if (said.size) for (const x of all) if (said.has(x.name) && !mine.includes(x.c) && (this.#rows.get(x.c.id)?.seen ?? 0) < n /* made after it: he can't have seen it */) { there.add(x.name); if (!over.has(x.name)) only.add(x.c.id); } }
    const more = new Set(all.filter(({ c, name }) => over.has(name) && !there.has(name) && !not.has(c) && !copy.refused.has(c.id)).map(({ c }) => c.id)); // also what is undone already: without its undo it would count again
    // Somebody took away the very same, and this one had not heard of it: what he put back stood all the same, so that is left out with it.
    const gone = Y.mergeDeleteSets(all.filter((x) => more.has(x.c.id)).map((x) => info(x.c).ds)).clients; for (const { c, name } of all) { const { ds, structs } = info(c); if (!c.undo && !not.has(c) && !again.includes(c) && !over.has(name) && !there.has(name) && !structs.length && ds.clients.size && [...ds.clients].every(([client, l]) => l.every((d) => gone.get(client)?.some((x) => x.clock <= d.clock && x.clock + x.len >= d.clock + d.len)))) more.add(c.id); }
    const reads = (gone: Iterable<string>) => this.host.without(new Set(gone)), texts = (d: Y.Doc) => blocksOf(d).map((b) => b.text), alone = [...ids(theirs), ...ids(later), ...ids(again)], want = reads([...alone, ...only]);
    if (whole(reads([...ids(mine), ...ids(later), ...more]).getXmlFragment(ROOT)) !== whole(want.getXmlFragment(ROOT))) return null;
    // What only they left out may take nothing along that this one had put back.
    const left = texts(want), put = mine.flatMap((c) => typedIn(c.update)).filter((w) => w.trim()); for (const b of texts(reads(alone))) { const at = left.indexOf(b); if (at >= 0) left.splice(at, 1); else if (put.some((w) => b.includes(w))) return null; }
    return more;
  }
  /** Mine gave way to one that its maker has taken back since: then mine stands again. */
  #standsAgain(): void {
    const was = this.note("gaveWay"); if (!was) return; const { copy } = this.host, { log } = copy, out = copy.withoutEffect(), stay = was.split("\n").filter((line) => {
      const [mine, theirs, next] = JSON.parse(line) as [string[], string[], string]; if (!theirs.every((id) => log.has(id) && out.has(id)) || !mine.every((id) => log.has(id))) return true;
      if (mine.every((id) => out.has(id))) { if (next) this.host.setEffect([...log.values()].filter((c) => c.step === next && (c.device ?? c.author) === this.#device).map((c) => c.id), false); this.host.setEffect(mine, true); } return false;
    }); if (stay.length !== was.split("\n").length) this.note("gaveWay", stay.join("\n"));
  }
  /** Everything is on the disk, or this says why not. */
  async close(): Promise<void> {
    if (this.#closed) return; this.#closed = true; for (const t of this.#timers) clearInterval(t); if (this.#soon) clearTimeout(this.#soon); this.#stop(); this.gate.done(); this.host.close(); this.#rev++; if (this.#busy) await this.#busy; await this.settle();
    const e = this.#error; if (!this.#over) await this.docs.docClose(this.token).catch(() => {}); this.#over = true; if (e) throw new Error(e.why);
  }

  // ---- DocSource ----
  get #view(): DocumentView | null { const v = this.docs.document(this.id); return typeof v === "object" && "id" in v ? v : null; }
  get #suggested(): SuggestionView[] { return this.#view?.suggested ?? []; }
  #changed(): void { for (const f of [...this.#cbs]) f(); }
  subscribe(f: () => void): () => void { this.#cbs.add(f); return () => { this.#cbs.delete(f); }; }
  me(): Person { return this.team.me(); } people(): readonly Person[] { return this.team.people(); } title(): string { return this.#view?.title ?? ""; } waiting(): Waiting { return this.team.waiting(); } checking(): boolean { return false; }
  canWrite(): boolean { return !this.#over && !!this.#view?.can_write; }
  save(): DocSave {
    if (this.#error) return { at: this.#error.full ? "drive_full" : "not_saved", why: this.#error.why }; if (this.#rev !== this.#kept) return { at: "saving" };
    if (this.host.copy.openUpdate() || this.#out.length) return { at: "sending" }; return this.#view?.save ?? { at: "here" };
  }
  async retrySave(): Promise<void> { await this.settle(); if (this.#error) throw new Error(this.#error.why); }
  here(): readonly Here[] { return [...(this.#view?.carets ?? [])].map((c) => ({ person: c.person, moved: c.moved, ...(c.anchor ? { anchor: place(c.anchor) } : {}), ...(c.head ? { head: place(c.head) } : {}) })); }
  caret(at: { anchor: Place; head: Place } | null): void {
    const now = JSON.stringify(at && { anchor: JSON.stringify(at.anchor), head: JSON.stringify(at.head) }); if (now === this.#caret || this.o.quiet || this.#over) return; this.#caret = now;
    const wait = this.#caretAt + CARET_MS - this.#now(), send = () => { this.#caretAt = this.#now(); void this.docs.docHere(this.token, JSON.parse(this.#caret) as { anchor: string; head: string } | null).catch(() => {}); };
    if (wait <= 0) send(); else if (this.#caretAt < Infinity) { this.#caretAt = Infinity; const t = setTimeout(() => { this.#timers.delete(t); send(); }, Math.min(wait, CARET_MS)); this.#timers.add(t); }
  }
  ai(): { doing: "reading" | "writing" } | null { return this.#view?.ai ?? null; } stopAi(): void { void this.docs.stopAi?.(this.id); }
  writtenAt(step: string): string | undefined { return this.#suggested.find((s) => s.id === step)?.at; } askedBy(step: string): PersonId | undefined { return this.#suggested.find((s) => s.id === step)?.asked; }
  note(key: string, value?: string): string { return this.team.note(`doc:${this.doc}:${key}`, value); }
  meetings(): readonly { mine: readonly string[]; theirs: readonly string[]; who: PersonId }[] { return this.#met; }
  /** Words that came just now from somebody who had not seen mine, while I had not seen theirs. */
  #meet(came: Row[]): void {
    const me = this.me().id, now = this.#now(), mine = [...this.#rows.values()].filter((r) => r.author === me && r.kind === "yjs" && !r.ai && r.made > 0 && now - r.made >= APART_MS), with_ = new Map<PersonId, { mine: Set<string>; theirs: string[] }>();
    for (const t of came) { if (t.author === me || t.kind !== "yjs" || t.ai) continue; const both = mine.filter((r) => (r.n ?? Infinity) > t.seen && (t.n ?? Infinity) > r.seen); if (!both.length) continue; const w = with_.get(t.author) ?? { mine: new Set<string>(), theirs: [] }; with_.set(t.author, w); w.theirs.push(t.id); for (const r of both) w.mine.add(r.id); }
    if (with_.size) this.#met = [...this.#met, ...[...with_].map(([who, w]) => ({ who, mine: [...w.mine], theirs: w.theirs }))].slice(-50);
  }
  notAdded(): readonly NotAdded[] {
    const me = this.me().id, done = new Set(this.note("dealt").split("\n")), refused = [...this.#rows.values()].filter((r) => r.says === "refused" && r.author === me && r.device === this.#device && r.kind === "yjs" && !done.has(r.id)).flatMap((r) => { const c = this.host.copy.log.get(r.id), words = c && !this.host.copy.takenBack(c.id) ? lettersOf(c.update) : ""; return words.trim() ? [{ id: r.id, words, why: r.why ?? "The main computer did not accept them." }] : []; });
    const kept = this.#view?.kept ?? []; return [...kept, ...this.#keep.filter((k) => !kept.some((x) => x.id === k.id)), ...this.#left, ...refused];
  }
  dealtWith(id: string): void {
    if (this.#view?.kept.some((k) => k.id === id)) void this.docs.docKeep(this.token, [], [id]).catch(() => {}); else if (this.#left.some((n) => n.id === id)) { this.#left = this.#left.filter((n) => n.id !== id); void this.docs.docRedone(this.token, [id], []).catch(() => {}); } else if (this.#rows.has(id)) this.note("dealt", `${this.note("dealt")}\n${id}`.trim()); this.#changed();
  }

  unread(): readonly PersonId[] { const me = this.me().id; return [...new Set(this.host.unread().flatMap((id) => { const p = this.#rows.get(id)?.author; return p && p !== me ? [p] : []; }))]; }

  // ---- what an AI proposed ----
  /** Is this change one of taking that proposal? Its name alone says nothing: anyone can write it on any change. */
  #took(s: SuggestionView, c: LiveChange): boolean {
    if (c.step !== s.id || c.undo || this.#rows.get(c.id)?.ai === undefined && !isOwnAi(c)) return false; const words = lettersOf(c.update);
    return s.edits.some((e) => putOf(e) === words && (words !== "" || "after" in e || info(c).ds.clients.size > 0));
  }
  suggestions(): { s: SuggestionView; state: SuggestionState; by?: PersonId; /** how many of its changes still have their place */ fit: number }[] {
    const { copy } = this.host, out = copy.withoutEffect(); return this.#suggested.map((s) => {
      const l = [...copy.log.values()].filter((c) => this.#took(s, c)), stands = l.find((c) => !out.has(c.id)), fit = s.edits.filter((e) => fits(copy.doc, e)).length;
      if (stands) return { s, state: "taken" as const, by: stands.author, fit }; if (l.length) return { s, state: "undone" as const, by: l[0]!.author, fit }; if (s.answer) return { s, state: s.answer.took ? "undone" as const : "left" as const, by: s.answer.by, fit }; return { s, state: fit ? "open" as const : "past" as const, fit };
    });
  }
  /** Writes it into the document, as the AI's words and in this person's name. Where somebody has written since, that part stays as it is. Returns how many changes found no place. */
  async take(id: string): Promise<number> {
    const x = this.suggestions().find((y) => y.s.id === id); if (!x) throw new Error("This proposal is not here any more."); if (!this.canWrite()) throw new Error("You can only read this document."); if (x.state === "taken") return 0; let past = 0;
    await this.#free(() => {
      this.host.close(); const mine = [...this.host.copy.log.values()].filter((c) => this.#took(x.s, c) && c.author === this.me().id); if (mine.length) { this.host.setEffect(mine.map((c) => c.id), true); return; } // undone before: put back
      for (const e of [...x.s.edits.filter((e) => "block" in e), ...x.s.edits.filter((e) => "after" in e).reverse()]) { if (!fits(this.host.copy.doc, e)) { past++; continue; } const wrong = this.host.aiEdit(id, (d) => write(d, e)); if (wrong.length) past++; }
    });
    this.#rev++; if (past === x.s.edits.length) throw new Error("All the places it would change have been changed since. Ask the AI again."); await this.settle(); if (this.#error) throw new Error(this.#error.why); await this.docs.answerSuggestion?.(this.id, id, true); return past;
  }
  async leave(id: string): Promise<void> { await this.docs.answerSuggestion?.(this.id, id, false); }

  // ---- who changed what, and back to before ----
  #ordered(): { c: LiveChange; r?: Row }[] { let i = 0; return [...this.host.copy.log.values()].map((c) => { const r = this.#rows.get(c.id); return { c, ...(r ? { r } : {}), i: i++ }; }).sort((a, b) => (a.r?.n ?? Infinity) - (b.r?.n ?? Infinity) || a.i - b.i || 0).filter((x) => !this.host.copy.refused.has(x.c.id)); }
  /** Oldest first. What is still being typed is not in it. */
  history(): Moment[] {
    const out: Moment[] = [], { copy } = this.host, none = copy.withoutEffect(), all = copy.everything().store; let last = null as { m: Moment; typed: Typed; at: number; step?: string } | null;
    for (const { c, r } of this.#ordered()) {
      const ai = c.step ? this.askedBy(c.step) : undefined, at: number = r?.came ? Date.parse(r.came) : Infinity, undo = !!c.undo, step = ai ? c.step : undefined, m: Moment | null = last && last.m.by === c.author && last.m.ai === ai && last.step === step && !!last.m.undo === undo && (at === last.at || Math.abs(at - last.at) <= SAME_GO_MS) ? last.m : null;
      const now: Moment = m ?? { id: c.id, by: c.author, ...(ai ? { ai } : {}), ...(undo ? { undo: true as const } : {}), ...(r?.came ? { came: r.came } : {}), added: "", removed: "", ids: [], gone: true }; if (!m) out.push(now); const typed = m ? last!.typed : new Typed(SHOWN); last = { m: now, typed, at, ...(step ? { step } : {}) };
      now.id = c.id; now.ids.push(c.id); now.gone &&= none.has(c.id); if (undo) continue; typed.add(c.update); now.added = typed.text.slice(0, SHOWN); if (now.removed.length < SHOWN) now.removed = [now.removed, removedBy(c, all)].filter(Boolean).join(" ").slice(0, SHOWN);
    }
    return out;
  }
  #after(moment: string): Set<string> { const l = this.#ordered().map((x) => x.c.id), at = l.indexOf(moment); if (at < 0) throw new Error("That moment is not here any more."); return new Set(l.slice(at + 1)); }
  /** The document as it was right after that moment, for looking at. */
  before(moment: string): Block[] { return blocksOf(this.host.without(this.#after(moment))); }
  /** Makes it read as it did then. That is a new change of this person: nothing is lost, the history goes on, and one press of Undo takes it back. */
  async goBack(moment: string): Promise<void> { if (!this.canWrite()) throw new Error("You can only read this document."); await this.#free(() => this.host.writeWithout(this.#after(moment), this.host.backTo([moment]))); this.#rev++; await this.settle(); }
  /** Takes these changes out and nothing else: one's own are undone, those of others are written away as a change of one's own. */
  async takeOut(ids: string[]): Promise<void> { if (!this.canWrite()) throw new Error("You can only read this document."); const me = this.me().id, own = ids.every((id) => this.host.copy.log.get(id)?.author === me); await this.#free(() => { if (own) this.host.setEffect(ids, false); else this.host.writeWithout(new Set(ids), this.host.backTo(ids)); }); this.#rev++; await this.settle(); }
}
const bare = ({ content: _, ...r }: DocRow): Omit<DocRow, "content"> => r;
const opened = (r: DocRow): Opened => ({ id: r.id, author: r.author, device: r.device, kind: r.kind, ai: r.ai !== undefined, content: r.content ? b64d(r.content) : null });
/** Said by another computer: anything may stand in it. */
function place(s: string): Place | undefined {
  try {
    const v = JSON.parse(s) as { type?: unknown; tname?: unknown; item?: unknown; assoc?: unknown }, id = (x: unknown) => x === null || x === undefined || (typeof x === "object" && ["client", "clock"].every((k) => Number.isSafeInteger((x as Record<string, unknown>)[k]) && ((x as Record<string, number>)[k]!) >= 0));
    return typeof v === "object" && v !== null && id(v.type) && id(v.item) && (v.tname == null || typeof v.tname === "string") && (v.assoc === undefined || Number.isInteger(v.assoc)) && (v.type ?? v.item ?? v.tname) != null ? v : undefined;
  } catch { return undefined; }
}
/** An own one that has no name in the records yet. */
const isOwnAi = (c: LiveChange): boolean => { const s = info(c).structs[0]; return c.id.startsWith("unsigned:") && (!s || isAiId(s.client)); };
/** The words a change took away, not those it wrote itself. */
function removedBy(c: LiveChange, all: Y.Doc["store"]): string {
  const { ds, structs } = info(c); let out = "", end: Y.ID | null = null; ds.clients.forEach((dels, client) => { const l = all.clients.get(client) ?? []; for (const d of dels) for (let i = d.clock < Y.getState(all, client) ? Y.findIndexSS(l, d.clock) : l.length; i < l.length && l[i]!.id.clock < d.clock + d.len; i++) {
    const s = l[i]!; if (!(s instanceof Y.Item) || !(s.content instanceof Y.ContentString)) continue; const from = Math.max(0, d.clock - s.id.clock), to = Math.min(s.length, d.clock + d.len - s.id.clock); if (!structs.some((x) => x.client === client && s.id.clock + from >= x.clock && s.id.clock + from < x.clock + x.len)) { const on = end && (from > 0 ? end.client === client && end.clock >= s.id.clock /* the same run of letters */ : s.origin?.client === end.client && s.origin.clock >= end.clock /* a slip between them was taken back */); out += (out && !on ? " " : "") + s.content.str.slice(from, to); end = Y.createID(client, s.id.clock + to - 1); } } });
  return out;
}
/** All that is in it, with its marks and its order. */
const whole = (e: Y.XmlFragment): string => JSON.stringify(e.toArray().map((k) => (k instanceof Y.XmlText ? k.toDelta() : k instanceof Y.XmlElement ? [k.nodeName, Object.entries(k.getAttributes()).sort(([a], [b]) => (a < b ? -1 : 1)), whole(k)] : null)));
/** The changes that going back left out. */
const namesIn = (l: LiveChange[]): string[] => l.flatMap((c) => c.over ?? []);
/** Do these changes put in and take away everything that those do? */
function holds(theirs: LiveChange[], mine: LiveChange[]): boolean {
  const have = theirs.flatMap((c) => piecesOf(c.update)); for (const w of mine.flatMap((c) => piecesOf(c.update))) { const at = have.indexOf(w); if (at < 0) return false; have.splice(at, 1); }
  const gone = Y.mergeDeleteSets(theirs.map((c) => info(c).ds)); return mine.every((c) => [...info(c).ds.clients].every(([client, l]) => l.every((d) => gone.clients.get(client)?.some((x) => x.clock <= d.clock && x.clock + x.len >= d.clock + d.len))));
}
