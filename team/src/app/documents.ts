// The documents of a team on this computer: the list, who a document is for, and everything an open one needs from the records (DocFeed). The words
// themselves are in LiveHost (src/live), which lives where the editor is: in the window, or in here for a moment (new keys, a copy).
import { type DeviceId, type DocId, type PersonId, type RefusalCode, type Rid, type LocalStore, type Order, type Change, type ScopeId } from "../contract.ts";
import { b64d, b64e, canonical } from "../codec.ts";
import type { Held } from "../core/records.ts";
import { mayWriteName } from "../core/names.ts";
import { deviceIsHere, personIsHere } from "../core/evaluate.ts";
import { blocksOf, cloned, ROOT, textOf, type Block } from "../live/blocks.ts";
import { lettersOf, LiveHost, localName, type Opened } from "../live/host.ts";
import { openTyping } from "../live/seal.ts";
import { DocDesk } from "../../ui/doc/desk.ts";
import type { AskAi, DocMore, DocOpening, DocRow, DocsSource, DocumentRow, DocumentView, DocWords, DocWritten, KeptWords, SaveState, TeamSource } from "../../ui/source.ts";
import { names } from "../../ui/words.ts";
import { STARTED_AGAIN, TAKEN } from "../../ui/doc/words.ts";
import { askOf, cannotRead, editsOf, type Ai, type Source } from "./doc-ai.ts";
import { BEAT_MS, DocsHere, type Caret, type Presence } from "./doc-here.ts";
import { ASK_MAX, GIVEN_MAX, notesOf, type Beside, type Meta, type Notes } from "./doc-notes.ts";
import { openContent, type Entry } from "./entry.ts";
import type { Core } from "./team.ts";

/** What this layer asks of the team it belongs to. */
export interface Around {
  source: TeamSource; act(f: Parameters<Core["act"]>[0]): Promise<Held[]>; changed(): void; note(key: string, value?: string): string; saveNotes(): Promise<void>; clock(): number;
  save(id: Rid, among: readonly PersonId[]): SaveState;
  /** A conversation with its words, if it is on this computer. */ conversation(id: string): Source | null;
  /** Nothing about people or documents can be signed now. */ notNow(): boolean;
}
const DRAFTS = "doc-drafts", OWN = "doc-own", /** words that will never reach anybody, until their writer is done with them */ KEPT = "doc-kept", /** changes no document can be built with. A LiOS that can do more looks anew: then GATE goes up */ ASIDE = "doc-aside", GATE = 1, COUNT = new Set(["accepted", "now", "checking"]), MINE = "own-";
/** A window that has not said a word for so long is gone: it asks every five seconds. */
const LOST_MS = 30_000, CAME_MS = 900_000, /** at most ten times a second */ SOON_MS = 100, PAGE = 2_000_000;
const EDIT = { default: "edit" as const, people: {} };
const BAD_NAME = "This name can't be used: it is longer than 80 characters or has hidden characters in it. Type it instead of pasting it.", NOT_IT = "You are no longer in this document.", READ_ONLY = "You can only read this document.";
/** Why words were not added, for whoever wrote them. */
export const NEVER: Partial<Record<RefusalCode, string>> = { NO_ACCESS: "You could only read here when they were written.", NOT_MEMBER: "You were taken out before they had reached anyone.", EQUIVOCATION: "This computer was set back to an older state." };

interface Row { stamp: number; first: number; rec: Change; id: Rid; content: string | null; says?: DocRow["says"]; n?: number; seen: number; unproven: boolean; at: number /* the how manieth of this document */ }
interface Open { token: string; doc: DocId; rows: Map<Rid, Row>; stamp: number; seen: unknown; alive: number; caret: Caret | null; moved: number; said: number; /** moved since it was said */ due?: boolean; inside: boolean /* not a window: LiOS itself, for a moment */; gone: DocMore["gone"] }
/** Everything about one document that is no typing. */
interface Doc { doc: DocId; scope: ScopeId; by: PersonId; acl: { default: string; people: Record<string, string> }; at: number; notes: Notes; waits: string | undefined; last?: Rid; recent: number; count: number; closed: boolean }
/** A document that is only here so far (T-B01). Its words lie in the store as they came. */
interface Own { title: string; /** whose keys it was begun under: its words are read as that computer's, also when this one has new ones by now */ device: DeviceId; people?: PersonId[]; words: { kind: "yjs" | "withdraw"; content: string; ai?: string }[]; is?: DocId }

export class Documents implements DocsSource {
  /** Given from outside; none: nothing about an AI is offered. */
  ai: Ai | null = null;
  /** Given by the host: sends one word about who is here to whoever may have it. */
  tell: ((m: Presence) => void) | null = null;
  readonly #here: DocsHere; readonly #open = new Map<DocId, Open>(); readonly #asked = new Map<DocId, { doing: "reading" | "writing"; stop: AbortController }>();
  #scanned: { e: unknown; pending: number; docs: Map<DocId, Doc> } | null = null; readonly #opened = new Map<Rid, unknown>(); readonly #inside = new Map<DocId, Promise<void>>(); /** could not be typed again: its place is gone, its words are shown */ readonly #stuck = new Set<Rid>();
  /** Drafts that were tried to be closed without a window, and stayed. */ readonly #tried = new Map<string, string>();
  #tending: Promise<void> | null = null; #disk: Promise<void> = Promise.resolve();
  private constructor(readonly core: Core, private store: LocalStore, private around: Around, private drafts: Record<string, string>, private own: Record<string, Own>, private kept: Record<string, KeptWords[]>, private aside: Record<string, string[]>) { this.#here = new DocsHere(core.set, core.author, () => around.clock()); if (core.writer) core.writer.notAllowed = (w) => this.#never(w); }
  static async open(core: Core, store: LocalStore, around: Around): Promise<Documents> {
    const read = async <T>(name: string): Promise<Record<string, T>> => { const b = await store.readFile(name); return b && b.length ? (JSON.parse(new TextDecoder().decode(b)) as Record<string, T>) : {}; };
    return new Documents(core, store, around, await read(DRAFTS), await read(OWN), await read(KEPT), (await read<string[]>(`${ASIDE}-${GATE}`)));
  }
  #put(name: string, v: object): Promise<void> { const p = this.#disk.then(() => this.store.writeAtomic(name, new TextEncoder().encode(JSON.stringify(v)))); this.#disk = p.catch(() => {}); return p; }
  /** What is so on the disk is so here at once: two things done at the same moment must not write over each other. If it can't be saved, only this one is taken back. */
  async #change<T>(name: string, all: () => Record<string, T>, set: (v: Record<string, T>) => void, id: string, now: T | undefined, back: (v: T | undefined) => T | undefined): Promise<void> {
    const put = (v: T | undefined) => { const { [id]: _, ...rest } = all(); set(v === undefined ? rest : { ...rest, [id]: v }); }; put(now);
    try { await this.#put(name, all()); } catch (e) { put(back(all()[id])); throw e; }
  }
  #setOwn(id: string, now: Own, back: (o: Own | undefined) => Own | undefined): Promise<void> { return this.#change(OWN, () => this.own, (v) => { this.own = v; }, id, now, back); }
  /** Keeps words, by their name only once, and forgets those their writer is done with. */
  async #keep(doc: string, more: readonly KeptWords[], done: readonly string[] = []): Promise<void> {
    const was = this.kept[doc] ?? [], out = new Set([...done, ...more.map((m) => m.id)]), now = [...was.filter((k) => !out.has(k.id)), ...more]; if (!more.length && now.length === was.length) return;
    await this.#change(KEPT, () => this.kept, (v) => { this.kept = v; }, doc, now.length ? now : undefined, () => (was.length ? was : undefined)); this.around.changed();
  }
  /** Core will never sign this one: its writer is out by now, or may only read. The words are kept for him, and leave the document that is open. */
  async #never(w: { doc: DocId; kind: string; content: Uint8Array }): Promise<boolean> {
    const d = this.#docs.get(w.doc), row = d && this.#row(d); if (!row || row.can_write) return false; if (w.kind !== "yjs") return true;
    const t = openTyping(w.content), words = t ? lettersOf(t.update) : "", id = localName(w.content); if (words.trim()) await this.#keep(w.doc, [{ id, words, why: row.left ? NEVER.NOT_MEMBER! : NEVER.NO_ACCESS! }]);
    this.#open.get(w.doc)?.gone.push({ id, content: b64e(w.content) }); this.around.changed(); return true;
  }
  get #me(): PersonId { return this.core.set.now.now.deviceOwner.get(this.core.me)!; }

  // ---- reading the records ----
  get #docs(): Map<DocId, Doc> {
    const { set } = this.core, e = set.now, pending = this.core.pending(); if (this.#scanned?.e === e && this.#scanned.pending === pending.length) return this.#scanned.docs;
    /** Owner or admin when it was numbered: what he said then holds, also when he is no admin any more, or has left. Without a number yet: now. */
    const roles = new Map<PersonId, [number, string][]>(), leads = (p: PersonId, n: number | undefined) => { const r = n === undefined ? e.now.people.get(p)?.role : roles.get(p)?.findLast(([at]) => at < n)?.[1]; return r === "admin" || r === "owner" || p === e.now.owner; };
    for (const h of set.controls) { const r = h.rec, n = e.positions.get(h.id); if (r.type === "team_genesis") roles.set(r.owner.person, [[0, "owner"]]); else if ((r.type === "role_set" || r.type === "member_add") && n !== undefined && ["accepted", "now"].includes(e.verdicts.get(h.id)?.status ?? "")) roles.set(r.person, [...(roles.get(r.person) ?? []), [n, r.role] as [number, string]].sort((a, b) => a[0] - b[0])); }
    const docs = new Map<DocId, Doc>(), entries = new Map<DocId, (Entry & { name?: string; sure: boolean })[]>(), me = this.#me, mine = new Map<DocId, number>();
    for (const h of set) {
      const r = h.rec; if (r.type === "doc_create" && r.dkind === "doc") { const d = e.now.docs.get(r.doc); if (d && e.verdicts.get(h.id)) docs.set(r.doc, { doc: r.doc, scope: r.scope, by: d.creator, acl: d.acls.at(-1)!.acl, at: e.verdicts.get(h.id)!.n ?? Infinity, notes: { everyone: false, suggested: [] }, waits: undefined, recent: e.verdicts.get(h.id)!.n ?? Number.MAX_SAFE_INTEGER, count: 0, closed: false }); }
    }
    for (const h of set) {
      const r = h.rec; if (r.type !== "change") continue; const d = docs.get(r.doc), v = e.verdicts.get(h.id); if (!d || !v) continue;
      const counts = COUNT.has(v.status), own = r.author === me; if (r.kind === "yjs" || r.kind === "withdraw") d.count++;
      if (counts || own) d.recent = Math.max(d.recent, v.n ?? Number.MAX_SAFE_INTEGER);
      if (r.device === this.core.me && r.dseq > (mine.get(r.doc) ?? 0) && v.status !== "refused") { mine.set(r.doc, r.dseq); d.last = h.id; }
      if (r.kind !== "meta" && r.kind !== "chat") { if (!this.core.author.ring.get(r.scope, r.kid)) d.closed = true; continue; }
      if (!counts && !(own && v.status === "waiting")) continue;
      const l = entries.get(r.doc) ?? []; entries.set(r.doc, l); l.push({ id: h.id, author: r.author, device: r.device, dseq: r.dseq, counts: true, content: this.#content(h), sure: !e.unproven.has(h.id), ...(v.n !== undefined ? { n: v.n } : {}), ...(r.ai ? { name: r.ai.name } : {}) });
    }
    pending.forEach((w, i) => { const d = docs.get(w.doc); if (!d) return; delete d.last; if (w.kind !== "meta" && w.kind !== "chat") return; const l = entries.get(w.doc) ?? []; entries.set(w.doc, l); l.push({ id: `waiting-${i}`, author: me, device: this.core.me, dseq: Number.MAX_SAFE_INTEGER - 100_000 + i, counts: true, sure: true, content: openContent(w.content), ...(w.ai ? { name: w.ai.name } : {}) }); });
    for (const [doc, l] of entries) { const d = docs.get(doc)!, s = e.now.scopes.get(d.scope); d.notes = notesOf(l, (p, n) => s?.creator === p || leads(p, n)); }
    this.#scanned = { e, pending: pending.length, docs }; return docs;
  }
  #content(h: Held): unknown { if (this.#opened.has(h.id)) return this.#opened.get(h.id); const b = this.core.read(h); if (b === "NO_KEY") return null; const c = typeof b === "string" ? null : openContent(b); this.#opened.set(h.id, c); return c; }
  /** Who can read it now. */
  #people(scope: ScopeId): PersonId[] { const e = this.core.set.now; return [...(e.now.scopes.get(scope)?.members ?? [])].filter((p) => personIsHere(e, p) && !e.early.left.has(`${scope}/${p}`)); }
  #row(d: Doc): DocumentRow | null {
    const { set } = this.core, e = set.now, me = this.#me, people = this.#people(d.scope), inIt = people.includes(me), given = this.core.title(d.doc); if (!inIt && given === "NO_KEY") return null; // never was in it
    const left = (d.scope === "team" && this.around.note(`left:${d.doc}`)) || (!inIt && set.controls.some((h) => h.rec.type === "scope_leave" && h.rec.scope === d.scope && h.rec.person === me)) ? "by me" as const : inIt ? undefined : "removed" as const, scope = e.now.scopes.get(d.scope), role = e.now.people.get(me)?.role, team = d.scope === "team";
    const adding = team ? [] : set.controls.flatMap((h) => (h.rec.type === "scope_add" && h.rec.scope === d.scope && !e.positions.has(h.id) && e.verdicts.get(h.id)?.status !== "refused" && !people.includes(h.rec.person) ? [h.rec.person] : [])), o = this.#open.get(d.doc), here = this.#here.in(d.doc).map((h) => h.person);
    return { id: d.doc, title: d.notes.title ?? (given === "NO_KEY" ? "Document that can't be opened yet" : mayWriteName(given) ? given : "Document without a name"), team, ...(d.notes.everyone && !team ? { everyone: true } : {}), by: d.by, people, ...(adding.length ? { adding: [...new Set(adding)] } : {}), here: [...(o && !o.inside ? [me] : []), ...here.filter((p) => p !== me)], recent: d.recent,
      can_write: !left && (d.acl.people[me] ?? d.acl.default) === "edit", can_share: !left && !team && (scope?.creator === me || role === "owner" || role === "admin"), suggestions: left ? 0 : d.notes.suggested.filter((s) => !s.answer).length, save: d.last && !this.drafts[d.doc] ? this.around.save(d.last, people) : { at: "here" }, ...(this.kept[d.doc] ? { not_added: this.kept[d.doc]!.length } : {}), ...(left ? { left } : {}), ...(d.closed || given === "NO_KEY" ? { unreadable: true } : {}) };
  }
  #ownRow(id: DocId, o: Own): DocumentRow { const me = this.#me, open = this.#open.has(id); return { id, title: o.title, team: !o.people, by: me, people: o.people ? [...new Set([me, ...o.people])] : this.#people("team"), here: open ? [me] : [], recent: Number.MAX_SAFE_INTEGER, can_write: true, can_share: false, suggestions: 0, save: { at: "here" }, not_shared: true, ...(this.around.notNow() ? {} : { settled: true }) }; }
  documents(): DocumentRow[] { return [...Object.entries(this.own).filter(([, o]) => !o.is).map(([id, o]) => this.#ownRow(id, o)), ...[...this.#docs.values()].flatMap((d) => this.#row(d) ?? [])]; }
  document(id: string): DocumentView | { failed: string } {
    const own = this.own[id]; if (own?.is) return this.document(own.is); if (own) return { ...this.#ownRow(id, own), carets: [], suggested: [], kept: this.kept[id] ?? [], ai: null };
    const d = this.#docs.get(id), row = d && this.#row(d); if (!row) return { failed: NOT_IT };
    return { ...row, carets: this.#here.in(id).filter((h) => h.person !== this.#me).map((h) => ({ person: h.person, moved: h.moved, ...h.caret })), suggested: d.notes.suggested, kept: this.kept[id] ?? [], ai: this.#asked.has(id) ? { doing: this.#asked.get(id)!.doing } : null };
  }
  /** What is open in a window now: a number that goes up whenever there is something to fetch. */
  fresh(): Record<string, string> { const e = this.core.set.now, out: Record<string, string> = {}; for (const o of this.#open.values()) if (!o.inside) { this.#look(o); out[o.token] = `${o.stamp}${this.#redoOf(o.doc).length ? `+${this.#redoOf(o.doc).length}` : ""}${o.gone.length ? `-${o.gone.length}` : ""}`; } void e; return out; }
  /** Something that nobody else has: a document that is not shared yet, letters not closed. */
  get onlyHere(): boolean { return Object.values(this.own).some((o) => !o.is) || Object.keys(this.drafts).length > 0; }
  aiHere(): boolean { return this.ai !== null; }
  /** Also under the name it had before it was shared. */
  get openIds(): string[] { const l = [...this.#open.values()].filter((o) => !o.inside).map((o) => o.doc); return [...l, ...Object.entries(this.own).filter(([, o]) => o.is && l.includes(o.is)).map(([id]) => id)]; }

  // ---- making, naming, sharing ----
  #title(title: string): string { const t = title.trim().normalize("NFC"); if (!t) throw new Error("Give it a name first."); if (!mayWriteName(t)) throw new Error(BAD_NAME); return t; }
  #known(id: string): { d: Doc; row: DocumentRow } { if (this.own[id]) throw new Error("This document isn't shared yet. It is shared by itself as soon as it is settled who the owner is."); const d = this.#docs.get(id), row = d && this.#row(d); if (!row || row.left) throw new Error(NOT_IT); return { d, row }; }
  async createDocument({ title, people }: { title: string; people?: PersonId[] }): Promise<string> {
    const name = this.#title(title); if (this.around.notNow()) { const id = `${MINE}${b64e(crypto.getRandomValues(new Uint8Array(16)))}`; await this.#setOwn(id, { title: name, device: this.core.me, ...(people ? { people } : {}), words: [] }, () => undefined); this.around.changed(); return id; }
    return this.#make(name, people);
  }
  async #make(name: string, people?: PersonId[]): Promise<DocId> {
    const scope = people ? ((await this.around.act((a) => a.createScope("group", people)))[0]!.rec as { scope: ScopeId }).scope : "team";
    const [h] = await this.around.act((a) => a.createDoc("doc", scope, EDIT, name)); this.around.changed(); return (h!.rec as { doc: DocId }).doc;
  }
  async #meta(d: Doc, m: Meta): Promise<void> { await this.core.write({ doc: d.doc, scope: d.scope, kind: "meta", content: canonical(m) }); this.around.changed(); }
  #now(): string { return new Date(this.around.clock()).toISOString(); }
  async renameDocument(id: string, title: string): Promise<void> {
    const name = this.#title(title), own = this.own[id]; if (own && !own.is) { await this.#setOwn(id, { ...own, title: name }, (o) => o && { ...o, title: own.title }); this.around.changed(); return; }
    const { d, row } = this.#known(id); if (!row.can_write) throw new Error(READ_ONLY); if (row.title !== name) await this.#meta(d, { op: "title", title: name, at: this.#now() });
  }
  #mayShare(row: DocumentRow, what: string): void {
    if (row.team) throw new Error(what === "add" ? "This document is for the whole team already." : "This document is for the whole team, so nobody can be left out of it. Make a copy for fewer people instead.");
    if (!row.can_share) throw new Error(`Only ${names([row.by], this.around.source.people())}, who made it, or an admin who is in it can do that.`);
  }
  async shareDocument(id: string, people: PersonId[] | "team"): Promise<void> {
    const { d, row } = this.#known(id); this.#mayShare(row, "add"); if (people === "team" && !d.notes.everyone) await this.#meta(d, { op: "everyone", yes: true, at: this.#now() });
    for (const p of people === "team" ? this.#people("team") : people) if (!row.people.includes(p) && !row.adding?.includes(p)) await this.around.act((a) => a.addToScope(d.scope, p)); this.around.changed();
  }
  async takeOffDocument(id: string, person: PersonId): Promise<void> {
    const { d, row } = this.#known(id); this.#mayShare(row, "take off"); if (person === this.#me) return this.leaveDocument(id); if (!row.people.includes(person)) throw new Error("They are not in this document any more.");
    if (d.notes.everyone) await this.#meta(d, { op: "everyone", yes: false, at: this.#now() }); await this.around.act((a) => a.removeFromScope(d.scope, person)); this.around.changed();
  }
  /** One for the whole team only leaves the list: its members can read it anyway. */
  async leaveDocument(id: string): Promise<void> { const { d, row } = this.#known(id); if (!row.team) await this.around.act((a) => a.leaveScope(d.scope)); else { this.around.note(`left:${id}`, "1"); await this.around.saveNotes(); } this.around.changed(); }
  /** For other people than those who can read this one. Its words come along, as this person's; who had written them, and its history, do not. */
  async copyDocument(id: string, { title, people }: { title: string; people?: PersonId[] }): Promise<string> {
    const name = this.#title(title), from = this.read(id); if (!from) throw new Error(NOT_IT); const parts = cloned(from.doc), to = await this.createDocument({ title: name, ...(people ? { people } : {}) });
    await this.#within(to, (desk) => { if (parts.length) desk.host.doc.getXmlFragment(ROOT).insert(0, parts); }); return to;
  }

  // ---- an open document (DocFeed) ----
  /** Windows that another one took the document from. */ readonly #taken = new Set<string>();
  #holder(token: string): Open { for (const o of this.#open.values()) if (o.token === token) { o.alive = this.around.clock(); return o; } throw new Error(this.#taken.has(token) ? TAKEN : STARTED_AGAIN); }
  #redoOf(doc: DocId) { return (this.core.redo ?? []).filter((r) => r.doc === doc); }
  #look(o: Open): void {
    const { set } = this.core, e = set.now; if (o.seen === e) return; o.seen = e; let at = 0; const orderOf = (id: Rid) => { const r = set.get(id)?.rec; return r?.type === "order" ? (r as Order).n + r.items.length - 1 : 0; };
    for (const h of set) {
      const r = h.rec; if (r.type !== "change" || r.doc !== o.doc || (r.kind !== "yjs" && r.kind !== "withdraw")) continue; at++;
      const v = e.verdicts.get(h.id), unproven = e.unproven.has(h.id), was = o.rows.get(h.id); if (was) { if (was.says !== v?.status || was.n !== v?.n || was.unproven !== unproven) Object.assign(was, { says: v?.status, n: v?.n, unproven, stamp: ++o.stamp }); continue; }
      const b = this.core.read(h); if (b === "NO_KEY") { o.seen = null; continue; } // given when the key is here
      const stamp = ++o.stamp; o.rows.set(h.id, { stamp, first: stamp, rec: r, id: h.id, content: typeof b === "string" ? null : b64e(b), ...(v ? { says: v.status } : {}), ...(v?.n !== undefined ? { n: v.n } : {}), seen: orderOf(r.last), unproven, at });
    }
    this.#cameNow(o.doc, at);
  }
  /** When words came here: quarters of an hour, by this computer's clock, and only for showing. The clock of whoever wrote them proves nothing. */
  #marks(doc: DocId): [number, string][] { const n = this.around.note(`came:${doc}`); return n ? (JSON.parse(n) as [number, string][]) : []; }
  #cameNow(doc: DocId, count: number): void {
    const l = this.#marks(doc), last = l.at(-1), now = this.around.clock(); if (last && (count <= last[0] || now - Date.parse(last[1]) < CAME_MS)) return;
    l.push([count, new Date(now).toISOString()]); this.around.note(`came:${doc}`, JSON.stringify(l.length > 400 ? l.filter((_, i) => i > 200 || i % 2 === 0) : l));
  }
  #came(marks: [number, string][], at: number): string | undefined { return (marks.find(([n]) => at <= n) ?? marks.at(-1))?.[1]; }
  async docOpen(id: string, inside = false): Promise<DocOpening> {
    while (!inside && this.#inside.has(id)) await this.#inside.get(id); if (this.own[id] && !this.own[id].is && !this.#open.has(id) && !this.around.notNow()) await this.#shareOwn(id); const real = this.own[id]?.is ?? id; if (!this.own[real]) { const d = this.#docs.get(real); if (!d || !this.#row(d)) throw new Error(NOT_IT); if (this.around.note(`left:${real}`) && d.scope === "team") this.around.note(`left:${real}`, ""); } // opened again: back in the list
    const o: Open = { token: crypto.randomUUID(), doc: real, rows: new Map(), stamp: 0, seen: null, alive: this.around.clock(), caret: null, moved: 1, said: 0, inside, gone: [] }, before = this.#open.get(real); if (before) this.#taken.add(before.token); this.#open.set(real, o); this.around.changed(); const own = this.own[real];
    const unsigned = own ? own.words : this.core.pending().flatMap((p) => (p.doc === real && (p.kind === "yjs" || p.kind === "withdraw") ? [{ kind: p.kind as "yjs" | "withdraw", content: b64e(p.content), ...(p.ai ? { ai: p.ai.name } : {}) }] : []));
    return { token: o.token, doc: real, team: this.core.set.team, device: own?.device ?? this.core.me, person: this.#me, unsigned, aside: this.aside[real] ?? [], ...(this.drafts[real] ? { draft: this.drafts[real] } : {}) };
  }
  async docMore(token: string, at: number): Promise<DocMore> {
    const o = this.#holder(token); if (!this.own[o.doc]) this.#look(o); const marks = this.#marks(o.doc), list = [...o.rows.values()].filter((r) => r.stamp > at).sort((a, b) => a.stamp - b.stamp), rows: DocRow[] = []; let size = 0, to = at;
    for (const r of list) { const content = r.first > at ? r.content : undefined; size += (content?.length ?? 0) + 300; if (size > PAGE && rows.length) break; to = r.stamp; const came = this.#came(marks, r.at);
      rows.push({ id: r.id, author: r.rec.author, device: r.rec.device, kind: r.rec.kind as DocRow["kind"], ...(r.rec.ai ? { ai: r.rec.ai.name } : {}), ...(content !== undefined ? { content } : {}), ...(r.says ? { says: r.says } : {}), ...(r.n !== undefined ? { n: r.n } : {}), seen: r.seen, ...(r.unproven ? { unproven: true } : {}), ...(r.says === "refused" && r.rec.author === this.#me ? { why: NEVER[this.core.set.now.verdicts.get(r.id)?.code as RefusalCode] ?? "The main computer did not accept them." } : {}), ...(came ? { came } : {}) }); }
    return { at: to, more: rows.length < list.length, device: this.own[o.doc]?.device ?? this.core.me, rows, redo: this.#redoOf(o.doc).map((r) => ({ id: r.id, content: b64e(r.content), ...(r.ai ? { ai: r.ai.name } : {}) })), gone: o.gone };
  }
  async docWrite(token: string, words: DocWords[]): Promise<DocWritten[]> {
    const o = this.#holder(token), own = this.own[o.doc], out: DocWritten[] = []; if (own) { const more = words.map(({ kind, content, ai }) => ({ kind, content, ...(ai ? { ai } : {}) })); await this.#setOwn(o.doc, { ...own, words: [...own.words, ...more] }, (x) => x && { ...x, words: x.words.filter((w) => !more.includes(w)) }); return words.map(() => null); }
    const d = this.#docs.get(o.doc); const row = d && this.#row(d); if (!row?.can_write) return words.map(() => ({ never: row && !row.left ? NEVER.NO_ACCESS! : NEVER.NOT_MEMBER! }));
    for (const w of words) try { await this.core.write({ doc: o.doc, scope: d!.scope, kind: w.kind, content: b64d(w.content), by: w.by, ...(w.ai ? { ai: { name: w.ai } } : {}) }); out.push(null); }
      catch (e) { const x = e as Error & { code?: RefusalCode; diskFull?: boolean }; if (x.name === "NotAllowed") { out.push({ never: NEVER[x.code!] ?? "The main computer did not accept them." }); continue; } out.push({ not_saved: x.message, ...(x.diskFull || /disk full/i.test(x.message) ? { full: true } : {}) }); break; }
    this.around.changed(); return out;
  }
  async docRedone(token: string, done: string[], words: DocWords[]): Promise<void> {
    const o = this.#holder(token), d = this.#docs.get(o.doc); if (!d || !this.core.redone) throw new Error(NOT_IT);
    await this.core.redone(done, words.map((w) => ({ doc: o.doc, scope: d.scope, kind: w.kind, content: b64d(w.content), by: w.by, ...(w.ai ? { ai: { name: w.ai } } : {}) }))); this.around.changed();
  }
  async docDraft(token: string, draft: string): Promise<void> { const { doc } = this.#holder(token), was = this.drafts[doc]; if ((was ?? "") !== draft) await this.#change(DRAFTS, () => this.drafts, (v) => { this.drafts = v; }, doc, draft || undefined, () => was); }
  async docAside(token: string, ids: string[]): Promise<void> { const { doc } = this.#holder(token), was = this.aside[doc] ?? [], now = [...new Set([...was, ...ids])]; if (now.length > was.length) await this.#change(`${ASIDE}-${GATE}`, () => this.aside, (v) => { this.aside = v; }, doc, now, () => was); }
  async docKeep(token: string, more: KeptWords[], done: string[]): Promise<void> { await this.#keep(this.#holder(token).doc, more, done); }
  async docHere(token: string, caret: Caret | null): Promise<void> { const o = this.#holder(token); if (JSON.stringify(caret) === JSON.stringify(o.caret)) return; o.caret = caret; o.moved++; o.due = true; if (this.around.clock() - o.said >= SOON_MS) this.#say(o); }
  async docClose(token: string): Promise<void> { for (const o of this.#open.values()) if (o.token === token) { this.#open.delete(o.doc); if (!o.inside && !this.own[o.doc]) { const m = this.#here.say(o.doc, null); if (m) this.tell?.(m); } } this.around.changed(); }
  #say(o: Open): void { if (!this.tell || o.inside || this.own[o.doc]) return; o.said = this.around.clock(); o.due = false; const m = this.#here.say(o.doc, { caret: o.caret, moved: o.moved }); if (m) this.tell(m); }
  /** For the host: whether it is to be passed on, and to whom it may go. */
  heard(m: Presence): boolean { const ok = this.#here.take(m); if (ok) this.around.changed(); return ok; }
  mayHave(m: Presence, to: DeviceId): boolean { return this.#here.mayHave(m, to); }

  // ---- what LiOS does by itself ----
  /** Called by the host all the time. */
  tend(): Promise<void> { return (this.#tending ??= this.#tend().finally(() => { this.#tending = null; })); }
  async #tend(): Promise<void> {
    const now = this.around.clock(); for (const o of [...this.#open.values()]) if (!o.inside) { if (now - o.alive > LOST_MS) await this.docClose(o.token); else if (now - o.said >= (o.due ? SOON_MS : BEAT_MS)) this.#say(o); }
    // Its window is gone, with letters in it that were never closed: nobody else has them, and they would hold up leaving the team.
    for (const [doc, draft] of Object.entries(this.drafts)) if (!this.#open.has(doc) && !this.#inside.has(doc) && !this.own[doc] && this.#docs.has(doc) && this.#tried.get(doc) !== draft) { this.#tried.set(doc, draft); await this.#within(doc, () => {}).catch(() => { this.#tried.delete(doc); }); }
    if (!deviceIsHere(this.core.set.now, this.core.me)) return;
    for (const doc of new Set((this.core.redo ?? []).filter((r) => !this.#stuck.has(r.id)).map((r) => r.doc))) if (!this.#open.has(doc) && this.#docs.has(doc)) { await this.#within(doc, () => {}); for (const r of this.#redoOf(doc)) this.#stuck.add(r.id); } // new keys: typed again without a window
    if (this.around.notNow()) return;
    for (const [id, o] of Object.entries(this.own)) if (!o.is && !this.#open.has(id)) await this.#shareOwn(id);
    for (const d of this.#docs.values()) { // shared with the whole team: whoever joined since is added. Whoever left it, or was taken off, is not
      if (!d.notes.everyone || d.scope === "team") continue; const row = this.#row(d), scope = this.core.set.now.now.scopes.get(d.scope); if (!row?.can_share || !scope) continue;
      for (const p of this.#people("team")) if (!row.people.includes(p) && !row.adding?.includes(p) && !scope.left.has(p)) await this.around.act((a) => a.addToScope(d.scope, p)).catch((e: Error) => { if (e.name !== "NotAllowed") throw e; });
    }
  }
  /** Opens a document in here, lets something be done, and closes it when all is on the disk. */
  async #within(id: DocId, f: (desk: DocDesk) => void): Promise<void> {
    while (this.#inside.has(id)) await this.#inside.get(id); let done = () => {}; this.#inside.set(id, new Promise((r) => { done = r; }));
    try { const desk = await DocDesk.open(this.around.source, { ...this.#feed, docOpen: (x) => this.docOpen(x, true), document: (x) => this.document(x) }, id, { quiet: true }); try { f(desk); } finally { await desk.close(); } } finally { this.#inside.delete(id); done(); }
  }
  readonly #feed = { docMore: this.docMore.bind(this), docWrite: this.docWrite.bind(this), docRedone: this.docRedone.bind(this), docDraft: this.docDraft.bind(this), docKeep: this.docKeep.bind(this), docAside: this.docAside.bind(this), docHere: async () => {}, docClose: this.docClose.bind(this) };
  /** Two sides no longer wait: what was written meanwhile is made a document of the team, and stays under its old name until the window has it. */
  #shareOwn(id: DocId): Promise<void> { const now = this.#sharing.get(id) ?? this.#share(id, this.own[id]!).finally(() => { this.#sharing.delete(id); }); this.#sharing.set(id, now); return now; }
  readonly #sharing = new Map<DocId, Promise<void>>();
  async #share(id: DocId, o: Own): Promise<void> {
    const from = this.read(id)!, parts = cloned(from.doc), to = await this.#make(o.title, o.people); await this.#within(to, (desk) => { if (parts.length) desk.host.doc.getXmlFragment(ROOT).insert(0, parts); });
    await this.#setOwn(id, { title: o.title, device: o.device, words: [], is: to }, () => o); await this.#change(DRAFTS, () => this.drafts, (v) => { this.drafts = v; }, id, undefined, () => undefined); this.around.changed();
  }

  // ---- the words, for reading only ----
  read(id: string): LiveHost | null {
    const real = this.own[id]?.is ?? id, own = this.own[real], { set } = this.core, e = set.now, records: Opened[] = []; if (!own && !this.#docs.has(real)) return null;
    for (const h of set) { const r = h.rec; if (r.type !== "change" || r.doc !== real || (r.kind !== "yjs" && r.kind !== "withdraw")) continue; const b = this.core.read(h); if (b !== "NO_KEY") records.push({ id: h.id, author: r.author, device: r.device, kind: r.kind, ai: r.ai !== undefined, content: typeof b === "string" ? null : b }); }
    const unsigned = own ? own.words : this.core.pending().flatMap((p) => (p.doc === real && (p.kind === "yjs" || p.kind === "withdraw") ? [{ kind: p.kind as "yjs" | "withdraw", content: b64e(p.content), ...(p.ai ? { ai: p.ai.name } : {}) }] : [])), draft = this.drafts[real];
    return new LiveHost({ team: set.team, doc: real, device: own?.device ?? this.core.me, person: this.#me, roots: { [ROOT]: "xml" }, records, aside: this.aside[real] ?? [], says: (x) => e.verdicts.get(x)?.status, unproven: e.unproven, unsigned: unsigned.map((u) => ({ kind: u.kind, content: b64d(u.content), ai: "ai" in u && u.ai !== undefined })), ...(draft ? { draft: b64d(draft) } : {}) });
  }
  #blocks(id: string): Block[] { const h = this.read(id); if (!h) throw new Error(NOT_IT); return blocksOf(h.copy.doc); /* not the one the editor has: its names for the paragraphs hold only there */ }

  // ---- an AI ----
  #source(id: string): Source { const d = this.#docs.get(id), row = d && this.#row(d); if (d && row && !row.left) return { from: "document", label: row.title, text: textOf(this.#blocks(id)), readers: { scope: d.scope, people: row.people } }; const c = this.around.conversation(id); if (!c) throw new Error("One of the things you named is not on this computer any more."); return c; }
  /**
   * Asks the AI about this document. It is told what everybody in here can read, and what this person puts in by hand; anything else is refused before
   * a word goes out. Its answer is a proposal that all in here see, or, without a change, words for the asker alone.
   */
  async askAi(id: string, ask: AskAi): Promise<{ suggestion?: string; say?: string }> {
    const { ai } = this, { d, row } = this.#known(id), people = () => this.around.source.people(), question = String(ask.question ?? "").trim(); if (!ai) throw new Error("There is no AI here yet."); if (!row.can_write) throw new Error(READ_ONLY); if (!question) throw new Error("Write what the AI should do."); if (question.length > ASK_MAX) throw new Error("That is too long for a question. Put the long part in as something of yours.");
    if (this.#asked.has(id)) throw new Error("The AI is still at work here. Stop it first."); const hand = (ask.by_hand ?? []).map((h) => ({ label: String(h.label).slice(0, 300), text: String(h.text) })), also = ask.also ?? []; if (hand.length + also.length > GIVEN_MAX) throw new Error("That is too much at once.");
    const refuse = (s: Source, who: PersonId[] | "newcomers") => new Error(`${who === "newcomers" ? "Not everybody in the team" : `${names(who, people())}`} can${who === "newcomers" ? "" : "'t"} read “${s.label}”, and everybody in this document will see what the AI makes of it. Copy in what they may know.`), stop = new AbortController();
    /** Who will read what comes out: also those being added now, and, once it is shared with the whole team, whoever joins it later. */ const readers = ({ d, row }: { d: Doc; row: DocumentRow }) => ({ scope: d.notes.everyone ? "team" : d.scope, people: [...row.people, ...(row.adding ?? [])] });
    const blocks = this.#blocks(id), sources = also.map((x) => this.#source(x)), told = askOf({ ...readers({ d, row }), title: row.title, blocks }, { question, ...(ask.part ? { part: ask.part } : {}), by_hand: hand }, sources, stop.signal, refuse);
    this.#asked.set(id, { doing: "reading", stop }); this.around.changed();
    try {
      const gone = new Promise<never>((_, no) => { stop.signal.addEventListener("abort", () => no(new Error("You stopped the AI. Nothing was changed."))); });
      const answer = await Promise.race([ai.answer(told), gone]).catch((e: Error) => { throw stop.signal.aborted ? new Error("You stopped the AI. Nothing was changed.") : new Error(`The AI could not answer: ${e.message}`); });
      const { say, edits } = editsOf(answer, blocks); if (!edits.length) return say ? { say } : { say: "The AI had nothing to change." };
      // While it worked, somebody may have come into the document who can't read what it was told.
      const now = this.#known(id); if (!now.row.can_write) throw new Error(READ_ONLY); for (const s of sources) { const who = cannotRead(readers(now), s.readers); if (who === "newcomers" || who.length) throw refuse(s, who); }
      const c: Beside = { op: "suggest", ask: question, ...(say ? { say } : {}), edits, given: [...sources.map((s) => s.label.slice(0, 300)), ...hand.map((h) => h.label)], at: this.#now() }, h = await this.core.write({ doc: id, scope: d.scope, kind: "chat", content: canonical(c), ai: { name: ai.name } });
      return { ...(h ? { suggestion: h.id } : {}), ...(say ? { say } : {}) };
    } finally { this.#asked.delete(id); this.around.changed(); }
  }
  async stopAi(id: string): Promise<void> { this.#asked.get(id)?.stop.abort(); }
  async answerSuggestion(id: string, suggestion: string, took: boolean): Promise<void> {
    const { d, row } = this.#known(id), s = d.notes.suggested.find((x) => x.id === suggestion); if (!row.can_write) throw new Error(READ_ONLY); if (!s) throw new Error("This proposal is not here any more."); if (s.answer?.took === took) return;
    if (!this.core.set.has(suggestion)) throw new Error("Wait a moment: this proposal is still being saved."); await this.core.write({ doc: id, scope: d.scope, kind: "chat", content: canonical({ op: "answered", suggestion, took, at: this.#now() } satisfies Beside) }); this.around.changed();
  }
}
