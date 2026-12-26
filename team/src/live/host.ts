// One open document on one computer: between core (signed records, verdicts, keys) and an editor. It owns no timer, no disk and no
// connection. Core hands in opened changes and takes out finished ones to sign; the editor is bound to `doc`.
import * as Y from "yjs";
import { createHash } from "node:crypto";
import { MAX_RECORD_BYTES, type DeviceId, type DocId, type PersonId, type Rid, type TeamId } from "../contract.ts";
import { b64d, b64e, canonical, parseStrict } from "../codec.ts";
import { PEOPLE_IDS, aiProblems, clientIdOf, clientOk, nextSession, type Session } from "./ai.ts";
import { NOTHING, info, orderChanges, type LiveChange } from "./changes.ts";
import { LiveCopy } from "./copy.ts";
import { split, underOtherIds } from "./encode.ts";
import type { HiddenText } from "./rebuild.ts";
import { openTyping, openUndo, sealTyping, sealUndo, OVER_MAX } from "./seal.ts";
import { LiveView, type RootKind } from "./view.ts";

/** A signed record of kind `yjs` or `withdraw`, opened with the scope key. `content` null: it could not be opened. */
export interface Opened { id: Rid; author: PersonId; device: DeviceId; kind: "yjs" | "withdraw"; ai: boolean; content: Uint8Array | null }
/** Core's verdict (fold.ts). */
export type Says = "accepted" | "now" | "waiting" | "checking" | "refused";
/** To be signed, in this order; what comes out of one call goes into one local commit. */
export interface Finished { kind: "yjs" | "withdraw"; content: Uint8Array; ai: boolean; by: DeviceId }
/** Typing whose keys are gone (CONTRACT 5.4), as core keeps it. */
export interface Lost { id: Rid; content: Uint8Array; ai: boolean }
export interface HostOptions {
  team: TeamId; doc: DocId; device: DeviceId; person: PersonId; roots: Readonly<Record<string, RootKind>>;
  /** Every record of this document that is on this disk. */
  records?: Iterable<Opened>; says?: (id: Rid) => Says | undefined;
  /** Core's `unproven`: changes of computers the team has not confirmed. They only add words. */
  unproven?: { has(id: Rid): boolean };
  /** Finished before, saved by core and not signed yet, in order. */
  unsigned?: Iterable<{ kind: Finished["kind"]; content: Uint8Array; ai: boolean }>;
  /** What `draft` gave last. */
  draft?: Uint8Array | null;
  /** `setAsides` of an earlier opening: they are not looked at again. */
  aside?: Iterable<Rid>;
  /** Milliseconds. Only for closing a change; it never decides an order. */
  clock?: () => number;
}

export const PAUSE_MS = 1000, LONGEST_MS = 5000;
const MAX_UPDATE = Math.floor(MAX_RECORD_BYTES * 0.74) - 100;
/** Until a change is signed it goes by its content, so it has the same name after a restart. No record id looks like this. */
export const localName = (content: Uint8Array) => `unsigned:${createHash("sha256").update(content).digest("base64url")}`;
/** What a change is called in `over`: by what it does and whose computer made it, so it has the same name before it is signed and after, for everybody. */
export const overName = (c: LiveChange): string => createHash("sha256").update(`${c.device ?? c.author}\n`).update(c.undo ? sealUndo(c.undo) : c.update).digest().subarray(0, 12).toString("base64url");
const isLocal = (id: string) => id.startsWith("unsigned:");
/** Core knows nothing of these yet, so its silence is no refusal. */
const isOurs = (id: string) => isLocal(id) || id.startsWith("held:");

export class LiveHost {
  readonly copy: LiveCopy;
  readonly view: LiveView;
  /** Records whose content has no effect, and why. They are kept and passed on like any other. */
  readonly void = new Map<Rid, "BAD_CLIENT" | "MALFORMED" | "UNREADABLE">();
  private readonly says = new Map<Rid, Says>();
  private device: DeviceId;
  private doubted: { has(id: Rid): boolean } | undefined;
  private mine: Session;
  private ai: Session | null = null;
  private readonly highest = { ai: 0, me: 0 }; // session numbers of this computer in this document
  /** Own changes so far, by session: the highest number. */
  private readonly numbers = new Map<string, number>();
  /** The same for each change of this session that has no signed name yet. */
  private readonly given = new Map<string, number>();
  private ready: Finished[] = [];
  /** Undo of changes that have no signed name yet: a record can only name signed ones. */
  private held: Record<string, number>[] = [];
  /** Typing under earlier keys that core never saw and that has no place yet. */
  private stale: { content: Uint8Array; ai: boolean }[] = [];
  private typingStep: string | undefined;
  private typingOver: readonly string[] | undefined;
  private firstTyped = 0;
  private lastTyped = 0;
  private readonly now: () => number;
  /** Own changes that a signed one of the same session stands for now (`copy.overtake`): they are not to be given to core. */
  readonly overtaken = new Set<string>();
  /** Found to be what a document can't be built with. To be kept on this disk, or every opening would look for them again. */
  readonly aside = new Set<Rid>();
  /** Values that were too large for a change and were left out, since the last look. */
  tooLarge: string[] = [];

  constructor(private readonly o: HostOptions) {
    this.now = o.clock ?? Date.now;
    this.device = o.device; this.doubted = o.unproven; for (const id of o.aside ?? []) this.aside.add(id);
    const changes: LiveChange[] = [], refused: string[] = [];
    for (const r of o.records ?? []) {
      const c = this.open(r);
      if (!c) continue;
      changes.push(c);
      if (!this.shows(r.id, o.says?.(r.id), false)) refused.push(r.id);
    }
    const draft = o.draft ? readDraft(o.draft) : { device: o.device, typing: [], undo: [], stale: [] };
    this.stale = draft.stale;
    if (draft.device !== o.device) { this.stale.push(...draft.typing); draft.typing = []; } // typed under keys that are gone
    const known = new Set(changes.map((c) => c.id)), late: { kind: "yjs"; content: Uint8Array; ai: boolean }[] = [];
    const add = (u: { kind: Finished["kind"]; content: Uint8Array; ai: boolean }) => {
      const c = this.open({ id: localName(u.content), author: o.person, device: o.device, ...u });
      if (c && !known.has(c.id)) { known.add(c.id); changes.push(c); }
    };
    for (const u of o.unsigned ?? []) add(u);
    // What was typed and not closed when LiOS ended is a finished change now: its session is over. A draft can be older than what
    // was signed: then its number is taken, and the signed change holds these letters and more.
    for (const t of draft.typing) {
      const { session, number } = openTyping(t.content)!;
      if (number <= (this.numbers.get(sessionKey(t.ai, session)) ?? 0)) continue;
      const u = { kind: "yjs" as const, ...t };
      late.push(u); add(u);
    }
    this.ready = late.map((t) => ({ ...t, by: o.device }));
    const seen = new Set(changes.flatMap((c) => info(c).structs.map((s) => s.client)));
    this.mine = nextSession({ team: o.team, doc: o.doc, device: o.device, ai: false }, this.highest.me + 1, seen);
    this.highest.me = this.mine.counter;
    const make = (l: LiveChange[]) => { const copy = new LiveCopy(clientIdOf(this.mine), { author: o.person, device: o.device, changes: l, refused, roots: o.roots, unproven: l.map((c) => c.id).filter((id) => o.unproven?.has(id)) }); return { copy, view: new LiveView(copy, o.roots) }; };
    let made: ReturnType<typeof make>;
    try { made = make(changes); } catch { const bad = this.culprits(changes, refused); for (const id of bad) this.void.set(id, "MALFORMED"); made = make(changes.filter((c) => !bad.has(c.id))); }
    this.copy = made.copy;
    this.copy.onMustClose = () => this.pauseTyping();
    this.view = made.view;
    this.view.onTyped = () => { this.lastTyped = this.now(); this.firstTyped ||= this.lastTyped; };
    for (const u of draft.undo) this.hold(u, changes);
    this.release();
  }

  /** What the editor is bound to, for as long as the document is open. */
  get doc(): Y.Doc { return this.view.doc; }

  // ---- from core ----
  /** Everything new since the last call, in one call, and what core says now about every record (also those it had before). */
  take(records: Iterable<Opened>, says: (id: Rid) => Says | undefined, unproven?: { has(id: Rid): boolean }): void {
    const fresh: LiveChange[] = [], verdicts: [string, boolean][] = [];
    for (const r of records) {
      if (this.copy.log.has(r.id) || this.void.has(r.id)) continue;
      const name = r.content && localName(r.content);
      if (name && r.device === this.device && this.copy.log.has(name)) this.signedAs(name, r.id); // our own, back from being signed
      else { const c = this.open(r); if (c && !this.takeOver(c, r)) fresh.push(c); }
    }
    for (const id of [...this.copy.log.keys(), ...fresh.map((c) => c.id)]) {
      if (isOurs(id)) continue;
      const refuse = !this.shows(id, says(id), this.copy.log.has(id) && !this.copy.refused.has(id));
      if (refuse !== this.copy.refused.has(id)) verdicts.push([id, refuse]);
    }
    this.doubted = unproven;
    try { this.copy.update(fresh, verdicts, new Set([...this.copy.log.keys(), ...fresh.map((c) => c.id)].filter((id) => unproven?.has(id)))); } catch { this.setAside(fresh); }
    this.release();
    this.leaveSharedId();
  }
  /** Core has this one of ours, which was closed and saved elsewhere, from the draft of a window that had been silent for long. */
  saved(content: Uint8Array): void { const id = localName(content); if (this.copy.log.has(id)) { this.given_(id); return; } const r: Opened = { id, author: this.o.person, device: this.device, kind: "yjs", ai: false, content }, c = this.open(r); if (c) this.takeOver(c, r); }
  /** Is it closed typing of this very session? Whoever holds back what touches a letter that is being composed lets it through: its words are here. */
  isMine(r: Opened): boolean { return this.numberIn(r) !== null; }
  private numberIn(r: Pick<Opened, "device" | "ai" | "kind" | "content">): number | null { const t = r.device === this.device && !r.ai && r.kind === "yjs" && r.content ? openTyping(r.content) : null; return t && t.session === this.mine.counter ? t.number : null; }
  private takeOver(c: LiveChange, r: Opened): boolean {
    const number = this.numberIn(r); if (number === null) return false; // `unsent`: from that number on nobody else has them. What was given before stays as it is
    const unsent = new Set([...this.copy.log.values()].filter((x) => isLocal(x.id) && (this.given.get(x.id) ?? 0) >= number).map((x) => x.id)), undone = [...unsent].some((id) => this.copy.takenBack(id)); if (!this.copy.overtake(c, unsent)) return false;
    for (const id of unsent) this.overtaken.add(id); this.ready = this.ready.filter((f) => !unsent.has(localName(f.content)));
    const names = (u: Readonly<Record<string, number>>) => Object.keys(u).some((id) => unsent.has(id)), dead = new Set([...this.copy.log.values()].filter((x) => x.undo && names(x.undo)).map((x) => x.id)); this.held = this.held.filter((u) => !names(u));
    if (this.copy.openUpdate()) this.firstTyped ||= this.lastTyped = this.now();
    if (undone) { this.close(); this.copy.forget(dead); this.setEffect([c.id, ...[...this.copy.log.values()].filter((x) => isLocal(x.id) && (this.given.get(x.id) ?? 0) > number).map((x) => x.id)], false); } // he had taken it back already
    return true;
  }

  // ---- what passed the gate and still can't be shown ----
  /** Something went wrong while these came in. The one that did it has no effect from now on, and the document goes on without it. */
  private setAside(fresh: LiveChange[]): void {
    try { this.close(); } catch { /* what is open stays open */ }
    const heal = (bad: ReadonlySet<string>) => { for (const id of bad) this.void.set(id, "MALFORMED"); const { onChanged } = this.copy; this.copy.onChanged = null; try { if (this.copy.openUpdate()) this.copy.again(); this.copy.forget(bad); this.copy.again(); } finally { this.copy.onChanged = onChanged; } this.view.refill(); };
    const bad = this.culprits([...this.copy.log.values()], this.copy.refused); if (bad.size) { heal(bad); return; }
    // Together they can be read: then it was this window that could not take one of them. One after the other.
    const refused = new Set(this.copy.refused); heal(new Set(fresh.map((c) => c.id))); for (const c of fresh) { this.void.delete(c.id); try { this.copy.update([c], refused.has(c.id) ? [[c.id, true]] : []); } catch { heal(new Set([c.id])); } }
  }
  /** The changes without which a document can be built out of the others. */
  private culprits(changes: readonly LiveChange[], refused: Iterable<string>): Set<string> {
    const o = orderChanges(changes), out = [...refused], who = (c: LiveChange) => c.device ?? c.author;
    const works = (some: LiveChange[]) => { try { new LiveView(new LiveCopy(PEOPLE_IDS.max, { changes: some, refused: out, roots: this.o.roots, unproven: some.map((c) => c.id).filter((id) => this.doubted?.has(id)) }), this.o.roots); return true; } catch { return false; } };
    const bad = new Set(badOnes([...o.order, ...o.waiting, ...o.clashes], works, who, this.device).map((c) => c.id)); for (const id of bad) this.aside.add(id); return bad;
  }
  /** Changes of others that this LiOS can't show, so that the screen can say whose words may be missing. */
  unread(): Rid[] { return [...this.void.keys(), ...this.copy.deep]; }
  /** Finished changes to sign and save. Empty after this call. */
  finished(): Finished[] { const out = this.ready; this.ready = []; return out; }
  /**
   * Core will never sign this one (no right to write here). It and everything typed after it leave the document, since nobody else
   * would ever have what they build on. Returns their words, to be shown and copied.
   */
  notSigned(content: Uint8Array): string {
    this.close();
    const own = [...this.copy.log.values()].filter((c) => isLocal(c.id)), from = own.findIndex((c) => c.id === localName(content));
    if (from < 0) return "";
    const gone = own.slice(from), names = new Set(gone.map((c) => c.id));
    this.ready = this.ready.filter((f) => !names.has(localName(f.content)));
    this.held = this.held.filter((u) => !Object.keys(u).some((id) => names.has(id)));
    for (const c of this.copy.log.values()) if (c.undo && Object.keys(c.undo).some((id) => names.has(id))) names.add(c.id);
    this.copy.forget(names);
    return gone.map((c) => lettersOf(c.update) || wordsOf(c.update)).filter(Boolean).join(" ");
  }
  /** Unsigned words that are nowhere else yet. To be saved every 250 ms and given back at the next start. Null: nothing. */
  draft(): Uint8Array | null {
    const update = this.copy.openUpdate(), typing = this.ready.filter((f) => f.kind === "yjs").map((f) => ({ content: b64e(f.content), ai: f.ai }));
    if (update) typing.push(...split(update, MAX_UPDATE, () => {}).map((u, i) => ({ content: b64e(sealTyping({ session: this.mine.counter, number: this.lastNumber(this.mine) + 1 + i, update: u })), ai: false })));
    const undo = [...this.ready.filter((f) => f.kind === "withdraw").map((f) => openUndo(f.content)!), ...this.held].map((u) => Object.entries(u));
    const stale = this.stale.map((t) => ({ content: b64e(t.content), ai: t.ai }));
    return typing.length || undo.length || stale.length ? canonical({ device: this.device, typing, undo, stale }) : null;
  }

  // ---- closing (CONTRACT 4.1) ----
  /** Call it now and then: closes after a pause, or when the change has been open for long. */
  tick(): void { if (this.firstTyped && (this.now() - this.lastTyped >= PAUSE_MS || this.now() - this.firstTyped >= LONGEST_MS)) this.close(); }
  /** Leaving the document or the window, a call or sleep, the last other person leaving. */
  close(): void { this.seal(this.mine, this.typingStep); this.firstTyped = 0; this.typingStep = this.typingOver = undefined; }
  /** Something needs the open typing to be a change now, in the middle of a word. For the person it stays one step. */
  private pauseTyping(): void { if (this.copy.openUpdate()) this.seal(this.mine, this.typingStep ??= randomStep()); }
  private lastNumber(s: Session): number { return this.numbers.get(sessionKey(s.ai, s.counter)) ?? 0; }
  private seal(session: Session, step?: string): LiveChange[] {
    return this.copy.close((update) => {
      const over = this.typingOver, parts = split(update, MAX_UPDATE - (over?.length ?? 0) * 12, (v) => { this.tooLarge.push(typeof v === "string" ? v : JSON.stringify(v) ?? ""); this.copy.notAsTyped = true; }), name = step ?? (parts.length > 1 ? randomStep() : undefined);
      return parts.map((u, i) => {
        const number = this.lastNumber(session) + 1;
        this.numbers.set(sessionKey(session.ai, session.counter), number);
        const more = { ...(name ? { step: name } : {}), ...(over && !i ? { over } : {}) }, content = sealTyping({ session: session.counter, number, ...more, update: u });
        this.ready.push({ kind: "yjs", content, ai: session.ai, by: this.device }); if (session === this.mine) this.given.set(localName(content), number);
        return { id: localName(content), update: u, ...more };
      });
    });
  }

  // ---- undo ----
  get can(): { undo: boolean; redo: boolean } { return { undo: this.copy.can.undo || this.copy.openUpdate() !== null, redo: this.copy.can.redo && this.copy.openUpdate() === null }; }
  undo(): boolean { this.close(); return this.took(this.copy.undo(`undo:${randomStep()}`)); }
  redo(): boolean { this.close(); return this.took(this.copy.redo(`redo:${randomStep()}`)); }
  /** An own older step, or an answer of one's AI, by the names of its changes. */
  setEffect(ids: string[], effect: boolean): boolean { this.close(); return this.took(this.copy.setEffect(`undo:${randomStep()}`, ids, effect)); }
  /** Undo that was cut off by a stop: "Undoing, not finished". */
  unfinished(): string[] { return this.copy.unfinished(); }
  finishUndo(): boolean { return this.took(this.copy.finish(`undo:${randomStep()}`)); }
  private took(records: LiveChange[]): boolean {
    for (const r of records) this.sendUndo(r);
    return records.length > 0;
  }
  /** The record in the copy gets the name its content will have; one that names unsigned changes waits for their names. */
  private sendUndo(r: LiveChange): void {
    if (Object.keys(r.undo!).some(isLocal)) { this.held.push({ ...r.undo! }); this.copy.rename(r.id, heldName(r.undo!)); return; }
    const content = sealUndo(r.undo!);
    this.copy.rename(r.id, localName(content));
    this.ready.push({ kind: "withdraw", content, ai: false, by: this.device });
  }
  private hold(undo: Record<string, number>, changes: LiveChange[]): void {
    // Names from before the restart; what was signed since is known by its content.
    const signed = new Map(changes.filter((c) => !c.undo && !isLocal(c.id) && c.device === this.device).map((c) => [this.contentName(c), c.id]));
    const now = Object.fromEntries(Object.entries(undo).map(([id, n]) => [signed.get(id) ?? id, n]));
    const id = heldName(now), direct = localName(sealUndo(now));
    if (this.copy.log.has(id) || this.copy.log.has(direct)) return;
    this.copy.add({ id, author: this.o.person, device: this.device, update: NOTHING, undo: now });
    this.held.push(now);
  }
  private release(): void {
    if (!this.held.length) return;
    this.held = this.held.filter((undo) => {
      if (Object.keys(undo).some(isLocal)) return true;
      const content = sealUndo(undo), name = localName(content);
      if (!this.copy.log.has(name)) this.copy.rename(heldName(undo), name);
      this.ready.push({ kind: "withdraw", content, ai: false, by: this.device });
      return false;
    });
  }
  /** Core has it. It is still in `ready` when core got it from the draft while this window was taken for gone: given once more, it would be signed twice, and undo names only one of the two. */
  private given_(local: string): void { this.ready = this.ready.filter((f) => localName(f.content) !== local); }
  private signedAs(local: string, id: Rid): void {
    if (this.ready.length) this.given_(local);
    this.copy.rename(local, id);
    this.held = this.held.map((undo) => {
      if (undo[local] === undefined) return undo;
      const { [local]: n, ...rest } = undo, now = { ...rest, [id]: n! };
      this.copy.rename(heldName(undo), heldName(now));
      return now;
    });
  }

  // ---- the AI, for the person at this computer ----
  /**
   * One edit of an AI answer; all with one `step` are undone together. Returns what is wrong with it, in which case nothing
   * was written. The person can go on typing beside it.
   */
  aiEdit(step: string, fn: (doc: Y.Doc) => void): string[] {
    this.pauseTyping();
    const ai = this.aiSession();
    this.copy.type(fn, clientIdOf(ai));
    const update = this.copy.openUpdate();
    if (!update) return [];
    const wrong = aiProblems(this.copy.everything(), { id: "", author: this.o.person, update });
    if (wrong.length) { this.copy.discard(); return wrong; }
    this.seal(ai, step);
    return [];
  }
  /** The `step` of an answer that is still being written, or null when it is finished: until then undo passes over it. */
  get writing(): string | null { return this.copy.passOver; }
  set writing(step: string | null) { this.copy.passOver = step; }
  private aiSession(): Session {
    if (this.ai) return this.ai;
    this.ai = nextSession({ team: this.o.team, doc: this.o.doc, device: this.device, ai: true }, this.highest.ai + 1, this.copy.doc.store.clients);
    this.highest.ai = this.ai.counter;
    return this.ai;
  }

  // ---- new keys for this computer (CONTRACT 5.4) ----
  /**
   * From now on this machine types as `device`. `lost`: what core says has to be typed again (`redo`); see `again`. Both in one
   * call, because nothing new may build on letters that nobody else will ever get.
   */
  newDevice(device: DeviceId, lost: Lost[]): ReturnType<LiveHost["again"]> {
    this.close();
    this.device = this.copy.device = device; this.highest.me = this.highest.ai = 0; this.numbers.clear(); this.ai = null;
    this.nextOwnSession();
    return this.again(lost);
  }
  /**
   * Types the words again, as new typing of this session, at the same places. All or nothing for each: `left` could not be placed
   * (it builds on something that is not here, or its paragraph is gone); show their words and try again later, or let the person
   * copy them. An empty `id`: kept here, in `draft`; it comes along at the next call. Call it with core's `redo` at every start with new
   * keys, also when that is empty. Give `changes` and `done` to core in ONE call (`redone`), so that they are never lost and never there twice.
   */
  again(given: Lost[]): { changes: Finished[]; done: Rid[]; left: { id: Rid; words: string }[] } {
    this.close();
    // What was typed under the old keys and core has not seen yet comes along; core has nothing to tick off for it.
    const unseen = [...this.stale, ...this.ready.filter((f) => f.by !== this.device && f.kind === "yjs")].map((f): Lost => ({ id: "", content: f.content, ai: f.ai }));
    this.stale = [];
    const lost = [...given, ...unseen], before = this.ready.filter((f) => f.by === this.device || f.kind === "withdraw").map((f) => ({ ...f, by: this.device }));
    this.ready = [];
    // What its author took back is not said again.
    const names = lost.map((l) => localName(l.content)), gone = new Set<string>();
    lost.forEach((l, i) => { const n = names[i]!; if (this.copy.takenBack(l.id) || this.copy.takenBack(n) || Math.max(0, ...this.held.map((u) => u[n] ?? 0)) % 2 === 1) gone.add(`again:${i}`); });
    const drop = new Set<string>(), rests: Record<string, number>[] = [], undos: LiveChange[] = [];
    for (const c of this.copy.log.values()) if (c.device !== this.device && isOurs(c.id)) { if (c.undo) undos.push(c); else drop.add(c.id); }
    const rest = (u: Readonly<Record<string, number>>) => Object.fromEntries(Object.entries(u).filter(([id]) => !drop.has(id) && !names.includes(id)));
    // Undo of what stays goes on under the new keys as it is.
    for (const c of undos) {
      const now = rest(c.undo!);
      if (Object.keys(now).length === Object.keys(c.undo!).length) { (c as { device: string }).device = this.device; continue; }
      drop.add(c.id);
      if (Object.keys(now).length) rests.push(now);
    }
    this.held = this.held.map(rest).filter((u) => Object.keys(u).length > 0);
    this.copy.forget(drop);
    this.copy.add(...rests.map((undo) => ({ id: heldName(undo), author: this.o.person, device: this.device, update: NOTHING, undo })));

    const done: Rid[] = [], left: { id: Rid; words: string }[] = [], used = new Set(this.copy.doc.store.clients.keys());
    // The low end of people's ids: old words never push aside a value someone set since.
    let next = PEOPLE_IDS.min;
    const free = () => { while (used.has(next)) next++; used.add(next); return next; };
    const open = lost.map((l) => openTyping(l.content)), updates = underOtherIds(open.map((t) => t?.update ?? NOTHING), free);
    const all = lost.map((l, i): LiveChange & { ai: boolean; ok: boolean } => ({ id: `again:${i}`, author: this.o.person, update: updates[i]!, ai: l.ai, ok: open[i] !== null }));
    const bad = new Set(all.filter((c) => !c.ok || gone.has(c.id)).map((c) => c.id));
    const trial = new LiveCopy(free(), { roots: this.o.roots, changes: [...this.copy.log.values(), ...all], refused: [...this.copy.refused, ...bad] });
    const waiting = new Set(trial.waitingIds());
    for (const c of all) if (waiting.has(c.id) && !gone.has(c.id)) bad.add(c.id);
    for (let more = true; more;) {
      more = false;
      for (const h of trial.hidden()) if (h.change.startsWith("again:") && !bad.has(h.change)) { bad.add(h.change); more = true; }
      if (more) trial.ruleMany([...bad].map((id) => [id, true] as const));
    }
    // Typed from one copy that gets the old changes in turns, the AI's under its own id. What a turn makes, the next can type in.
    const shown = new LiveCopy(free(), { roots: this.o.roots, changes: this.copy.log.values(), refused: [...this.copy.refused, ...bad] });
    new LiveView(shown, this.o.roots, this.doc);
    for (let i = 0; i < all.length;) {
      let j = i;
      while (j < all.length && all[j]!.ai === all[i]!.ai) j++;
      const session = all[i]!.ai ? this.aiSession() : this.mine;
      this.view.as = clientIdOf(session);
      try { shown.add(...all.slice(i, j)); } finally { this.view.as = undefined; }
      this.seal(session);
      this.firstTyped = 0;
      i = j;
    }
    lost.forEach((l, i) => {
      const id = `again:${i}`;
      if (!bad.has(id) || gone.has(id)) { if (l.id) done.push(l.id); } else {
        left.push({ id: l.id, words: lettersOf(open[i]?.update ?? NOTHING) || wordsOf(open[i]?.update ?? NOTHING) });
        if (!l.id) this.stale.push({ content: l.content, ai: l.ai });
      }
    });
    const changes = this.ready;
    this.ready = before;
    this.release();
    return { changes, done, left };
  }

  // ---- an earlier state ----
  /** How the document reads without these changes. Nothing is written. */
  without(ids: ReadonlySet<Rid>): Y.Doc { return this.asIf(ids).doc; }
  /**
   * Makes the document read as if these changes, of whoever, had not been. It is new typing of this person: signed, numbered and undone like any
   * other, and what others write meanwhile stays. Own changes are better taken back (`setEffect`): then they can also be put back. `step`: see `backTo`.
   */
  writeWithout(ids: ReadonlySet<Rid>, step?: string): void {
    const over = step?.startsWith("back:") ? [...new Set([...ids].flatMap((id) => { const c = this.copy.log.get(id); return c ? [overName(c)] : []; }))] : []; this.close(); this.typingStep = step; if (over.length && over.length <= OVER_MAX) this.typingOver = over;
    const now = this.asIf(new Set());
    new LiveView(now, this.o.roots, this.doc);
    now.ruleMany([...ids].filter((id) => now.log.has(id)).map((id) => [id, true] as const));
    this.close();
  }
  /**
   * The name of going back to this moment, or of taking these changes out. Two people who do the same without having heard of each other give it the
   * same name, so one of the two can be taken back (ui/doc/desk.ts); whoever does it once more later gives it the next.
   */
  backTo(what: Iterable<string>): string {
    const name = this.backName(what), steps = new Set([...this.copy.log.values()].flatMap((c) => (c.step?.startsWith(name) ? [c.step] : []))); return `${name}${steps.size}`;
  }
  backName(what: Iterable<string>): string { return `back:${localName(new TextEncoder().encode([...what].sort().join())).slice(9, 41)}.`; }
  private asIf(gone: ReadonlySet<Rid>): LiveCopy {
    const { copy } = this, used = copy.doc.store.clients; let id: number = PEOPLE_IDS.min; while (used.has(id)) id++;
    return new LiveCopy(id, { roots: this.o.roots, author: this.o.person, device: this.device, changes: [...copy.log.values()].map((c) => ({ ...c })), refused: [...copy.refused, ...gone], unproven: [...copy.log.keys()].filter((x) => this.doubted?.has(x)) });
  }

  // ---- for the screen ----
  /** Words and values that cannot be shown, whose they are and what hides them. */
  hidden(): HiddenText[] { return this.copy.hidden(); }
  /** Has this record's text its final ruling? "checking": shown or not as before until something missing arrives. */
  sure(id: Rid): boolean { const s = this.says.get(id); return s === "accepted" || s === "refused"; }

  private shows(id: Rid, says: Says | undefined, before: boolean): boolean {
    if (says) this.says.set(id, says);
    return says === "accepted" || says === "now" || (says === "checking" && before);
  }
  private contentName(c: LiveChange): string { return this.names.get(c.id) ?? ""; }
  private readonly names = new Map<string, string>();

  /** Null: void, or an undo record outside the rules. It depends on the record alone, so every computer agrees. */
  private open(r: Opened): LiveChange | null {
    const base = { id: r.id, author: r.author, device: r.device }; if (this.aside.has(r.id)) { this.void.set(r.id, "MALFORMED"); return null; }
    if (!r.content) { this.void.set(r.id, "UNREADABLE"); return null; }
    if (r.kind === "withdraw") {
      const undo = openUndo(r.content);
      if (!undo) { this.void.set(r.id, "MALFORMED"); return null; }
      return { ...base, update: NOTHING, undo };
    }
    const t = openTyping(r.content);
    const c = t && { ...base, update: t.update, ...(t.step ? { step: t.step } : {}), ...(t.over ? { over: t.over } : {}) };
    try { if (c) info(c); else throw new Error(); } catch { this.void.set(r.id, "MALFORMED"); return null; }
    if (!clientOk({ team: this.o.team, doc: this.o.doc, device: r.device, ai: r.ai, counter: t!.session }, t!.update)) { this.void.set(r.id, "BAD_CLIENT"); return null; }
    if (r.device === this.device) {
      this.names.set(r.id, localName(r.content));
      const kind = r.ai ? "ai" : "me", key = sessionKey(r.ai, t!.session);
      this.numbers.set(key, Math.max(this.numbers.get(key) ?? 0, t!.number));
      this.highest[kind] = Math.max(this.highest[kind], t!.session);
    }
    return c;
  }
  private nextOwnSession(): void {
    this.mine = nextSession({ team: this.o.team, doc: this.o.doc, device: this.device, ai: false }, this.highest.me + 1, this.copy.doc.store.clients);
    this.highest.me = this.mine.counter;
    this.copy.useClient(clientIdOf(this.mine));
  }
  /** Another computer turned out to have the same Yjs id: go on under the next session. */
  private leaveSharedId(): void {
    if (this.copy.sharesId(clientIdOf(this.mine))) { this.close(); this.nextOwnSession(); }
    if (this.ai && this.copy.sharesId(clientIdOf(this.ai))) this.ai = null;
  }
}

/** So many bad changes of one computer, and the rest of it that is in doubt is not tried. */
const TRUSTED = 4;
/**
 * Those without which the others work together: by halves, on top of those that are known to be good. A computer that has sent a few of them is not
 * believed any more: what else of it is in doubt goes along untried, or thousands of them would hold up everybody for minutes. Never so for `mine`.
 */
export function badOnes<T>(list: readonly T[], works: (some: T[]) => boolean, who: (x: T) => string, mine: string): T[] {
  const good: T[] = [], bad: T[] = [], by = new Map<string, number>();
  const sort = (all: readonly T[]): void => {
    const l = all.filter((x) => { const go = who(x) === mine || (by.get(who(x)) ?? 0) < TRUSTED; if (!go) bad.push(x); return go; }); if (!l.length) return;
    if (works([...good, ...l])) { good.push(...l); return; }
    if (l.length === 1) { bad.push(l[0]!); by.set(who(l[0]!), (by.get(who(l[0]!)) ?? 0) + 1); return; }
    const half = l.length >> 1; sort(l.slice(0, half)); sort(l.slice(half));
  };
  sort(list); return bad;
}
const sessionKey = (ai: boolean, counter: number) => `${ai ? "ai" : "me"} ${counter}`;
const heldName = (undo: Record<string, number>) => `held:${createHash("sha256").update(sealUndo(undo)).digest("base64url")}`;
const randomStep = () => b64e(crypto.getRandomValues(new Uint8Array(16)));

interface SavedTyping { content: string; ai: boolean }
function readDraft(b: Uint8Array): { device: DeviceId; typing: { content: Uint8Array; ai: boolean }[]; undo: Record<string, number>[]; stale: { content: Uint8Array; ai: boolean }[] } {
  const v = parseStrict(b) as { device: DeviceId; typing: SavedTyping[]; undo: [string, number][][]; stale: SavedTyping[] };
  const read = (l: SavedTyping[]) => l.map((t) => ({ content: b64d(t.content), ai: t.ai }));
  return { device: v.device, typing: read(v.typing), undo: v.undo.map((u) => Object.fromEntries(u)), stale: read(v.stale) };
}
/** The letters and plain values in an update that it did not delete again itself, by place. Typing gives an item for every letter: those that go on where the last one ended belong together. */
export function piecesOf(update: Uint8Array): string[] {
  const { structs, ds } = Y.decodeUpdate(update), out: string[] = []; let last: Y.Item | null = null;
  for (const s of structs) {
    if (!(s instanceof Y.Item) || !s.countable || s.content instanceof Y.ContentType || Y.isDeleted(ds, s.id)) continue;
    const words = s.content instanceof Y.ContentString ? s.content.str : s.content.getContent().map((x) => JSON.stringify(x)).join(" "), goesOn = !!last && !!s.origin && s.origin.client === s.id.client && last.id.client === s.id.client && s.origin.clock >= last.id.clock;
    if (goesOn) out[out.length - 1] += words; else out.push(words); last = s;
  }
  return out;
}
export const wordsOf = (update: Uint8Array): string => piecesOf(update).join(" ");
interface Letter { text: string; next: Letter | null; prev: Letter | null; run: Run }
interface Run { first: Letter }
/** What was typed, in the order in which it stands in the document, not in which it was typed: a letter put into a word later belongs in that word. What stands in different places is told apart by a space. At most `most` letters, taken from the beginning. */
export class Typed {
  #at = new Map<string, Letter>(); #runs: Run[] = []; #have = 0;
  constructor(private most = Infinity) {}
  add(update: Uint8Array): void {
    const { structs, ds } = Y.decodeUpdate(update);
    for (const s of structs) {
      if (this.#have >= this.most) return; if (!(s instanceof Y.Item) || s.content instanceof Y.ContentType) continue;
      // What was taken away again, and a mark, have no letters, but something may stand behind them.
      const words = s.content instanceof Y.ContentString ? s.content.str : null, gone = ds.clients.has(s.id.client), key = (id: Y.ID | null, by = 0) => (id ? `${id.client}:${id.clock + by}` : "");
      let before = this.#at.get(key(s.origin)) ?? null; const after = before ? before.next : this.#at.get(key(s.rightOrigin)) ?? null; before ??= after?.prev ?? null;
      const run: Run = before?.run ?? after?.run ?? { first: null! }; if (!before && !after) this.#runs.push(run);
      for (let i = 0; i < s.length && this.#have < this.most; i++) {
        const text = words && !(gone && Y.isDeleted(ds, Y.createID(s.id.client, s.id.clock + i))) ? words[i]! : "", l: Letter = { text, prev: before, next: after, run }; if (before) before.next = l; else run.first = l; if (after) after.prev = l;
        this.#at.set(key(s.id, i), l); before = l; if (text) this.#have++;
      }
    }
  }
  get pieces(): string[] { return this.#runs.map((r) => { let t = ""; for (let l: Letter | null = r.first; l; l = l.next) t += l.text; return t; }).filter(Boolean); }
  get text(): string { return this.pieces.join(" "); }
}
export const typedIn = (update: Uint8Array): string[] => { const t = new Typed(); t.add(update); return t.pieces; };
/** Only what a person typed: not the size of a heading, or where a link goes. */
export const lettersOf = (update: Uint8Array): string => typedIn(update).join(" ");
