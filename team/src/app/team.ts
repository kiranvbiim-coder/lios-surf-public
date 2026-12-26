// What the messages and tasks screens show and do, on top of one computer of the team (ui/source.ts is the screens' side of it).
// Everything shown is worked out from the records; only read marks, drafts and "last seen" are notes of this computer.
import { networkInterfaces } from "node:os";
import { deviceIsHere, personIsHere } from "../core/evaluate.ts";
import type { Acl, Change, DeviceId, DocId, LocalStore, PersonId, RefusalCode, Rid, ScopeId } from "../contract.ts";
import { b64e, canonical } from "../codec.ts";
import { newIdentity } from "../core/records.ts";
import { invitationMessage, placeMessage, readMessage } from "./start.ts";
import type { Computer } from "../core/computer.ts";
import { name as fitsName } from "../core/fields.ts";
import { mayWriteName } from "../core/names.ts";
import type { Held } from "../core/records.ts";
import { statusOf, waitingForKeeper } from "../core/status.ts";
import type { BackNews, ClaimView, ComputerView, MessageView, Person, RoomSummary, RoomView, SaveState, TaskView, PeopleSource, Waiting, DoorView, LeaveView } from "../../ui/source.ts";
import { mentionsIn } from "../../ui/mentions.ts";
import type { Source } from "./doc-ai.ts";
import { openContent, type Entry } from "./entry.ts";
import { Documents } from "./documents.ts";
import { chatContent, conversation, type ChatContent, type Said } from "./messages.ts";
import { change, taskList, type Fields, type Task, type TaskContent } from "./tasks.ts";

const RETURNED = "returned";
/** So long one and the same thing may be under way before the bar says that the main computer does not do its work (CONTRACT 4.3). Looked at every LOOK; a longer gap was sleep and does not count. */
const HOLDS = 60_000, LOOK = 15_000;
interface Idle { by: string; what: Set<string>; since: number; looked: number }
const OFF = "This computer is off, or yours has no direct line to it. Try again when it is on.";
/** What this layer uses of core's Computer. */
export type Core = Pick<Computer, "me" | "set" | "reports" | "peers" | "act" | "write" | "read" | "author"> & Partial<Pick<Computer, "held" | "open" | "apart" | "stillIn" | "lately" | "goOn" | "moveIn" | "repair" | "redo" | "redone" | "writer" | "refusals">> & { readonly desk: Pick<Computer["desk"], "requests" | "expected" | "crowded">; title(doc: DocId): string | "NO_KEY"; pending(): { doc: DocId; scope: ScopeId; kind: string; content: Uint8Array; ai?: { name: string } }[] };

const NOTES = "notes", LEAVING = "leaving", TOLD = "leave_told", /** since when this computer has been waiting, restored from a backup */ HELD = "restored", EVERYONE: Acl = { default: "edit", people: {} }, COUNT = new Set(["accepted", "now", "checking"]);
const WHY: Partial<Record<RefusalCode, string>> = {
  NO_ACCESS: "you can no longer write here.", NOT_MEMBER: "you were removed before this had reached anyone.", EQUIVOCATION: "this computer was set back to an older state. LiOS writes it again.",
};
const TWO_SIDES = "Possible again when it is settled who the owner is.";
const PUT_BACK = "Possible again when this computer has caught up with your team.";
interface Room { doc: DocId; scope: ScopeId; kind: "channel" | "private"; /** others can be added to it, and then read all of it */ grows?: true; /** made by an owner or admin for the whole team */ official: boolean; by: PersonId; name: string; people: PersonId[]; canWrite: boolean; at: number; left?: "by me" | "removed" }
/** How long a wish waits for a key that is on its way: 20 seconds. */
const KEY_TRIES = 100, KEY_PAUSE_MS = 200;
/** What a computer writes before it is confirmed for the team only adds: it can't change or delete what is there (CONTRACT, confirmed computers). */
const onlyNew = (c: unknown): unknown => { const x = c as { op?: string; task?: string } | null; return x && (x.op === "edit" || x.op === "delete" || (x.op === "set" && x.task !== undefined)) ? null : c; };
/** Notice of a new owner: so many days on screen, on at least so many different days (CONTRACT 5.5). */
const NOTICE_DAYS = 14, NOTICE_OPEN_DAYS = 3, DAY = 86_400_000;
interface View { claims?: ClaimView[]; unproven: Set<Rid>; me: PersonId; rooms: Map<DocId, Room>; said: Map<DocId, Said[]>; tasks: Task[]; taskDocs: Room[]; entries: Map<DocId, Entry[]>; closed: Set<Rid>; refused: Map<Rid, RefusalCode>; rooms_: Map<DocId, RoomView>; summary?: RoomSummary[]; people?: Person[]; tasks_?: TaskView[] }

export class Team implements PeopleSource {
  #view: View | null = null; #opened = new Map<Rid, unknown>(); #cbs = new Set<() => void>(); #told = false;
  #saving: Promise<void> | null = null; #dirty = false;
  readonly #start = new Date().toISOString(); #trouble = ""; /** how often the picture was worked out */ drawn = 0;
  private constructor(readonly core: Core, private store: LocalStore, private notes: Record<string, string>) {}
  static async open(core: Core, store: LocalStore): Promise<Team> {
    const file = await store.readFile(NOTES); const t = new Team(core, store, file ? (JSON.parse(new TextDecoder().decode(file)) as Record<string, string>) : {});
    t.#docs = await Documents.open(core, store, { source: t, act: (f) => t.#act(f), changed: () => t.changed(), note: (k, v) => t.note(k, v), saveNotes: () => t.saveNotes(), clock: () => t.clock(), save: (id, among) => t.#save(id, among), conversation: (id) => t.#conversation(id), notNow: () => t.#notNow !== "" }); return t;
  }
  #docs!: Documents;
  /** Documents, the third thing beside conversations and tasks (documents.ts). */
  get docs(): Documents { return this.#docs; }
  /** A conversation as something an AI could be told, with who can read it. */
  #conversation(id: string): Source | null { const r = this.#now.rooms.get(id); if (!r || r.left) return null; const who = (p: PersonId) => this.people().find((x) => x.id === p)?.name ?? "someone who left"; return { from: "conversation", label: r.name, text: this.#said(id).filter((m) => !m.deleted).map((m) => `${m.ai ? "AI" : who(m.author)}: ${m.text}`).join("\n"), readers: { scope: r.scope, people: r.people } }; }
  /** The host calls this whenever a record, a connection or a report has changed. */
  changed(): void {
    this.#view = null; if (this.#told) return; this.#told = true;
    setTimeout(() => { this.#told = false; for (const f of [...this.#cbs]) f(); }, 0);
  }
  setTrouble(text: string): void { if (text !== this.#trouble) { this.#trouble = text; this.changed(); } }
  subscribe(f: () => void): () => void { this.#cbs.add(f); return () => { this.#cbs.delete(f); }; }

  /** Has this computer a network at all? An address that only it can use does not count. */
  online: () => boolean = () => Object.values(networkInterfaces()).some((l) => l?.some((a) => !a.internal && !/^(fe80:|169\.254\.)/i.test(a.address)));
  /** Computers a team mate has a line to right now (here.ts). Only for who is "here": nothing is saved with them, and nothing goes to them. */
  near: () => ReadonlySet<DeviceId> = () => new Set();
  /** There is a line to this computer, but its program has not said a word on it (alive.ts). */
  mute: (d: DeviceId) => boolean = () => false;
  /** Its program gave no answer any more, and has not said anything since then. */
  silentSince: (d: DeviceId) => string | undefined = () => undefined;
  /** Computers that are on now: on a line of our own, and `near`: at least on one of a team mate. If a line of our own stands and nobody speaks on it, no team mate knows better. */
  get #on(): Set<DeviceId> { return new Set([...this.#lines, ...[...this.near()].filter((d) => !this.mute(d))]); }
  get #lines(): DeviceId[] { return [...this.core.peers.keys()].filter((d) => !this.mute(d)); }
  /** For tests. */
  clock: () => number = Date.now;
  /** What waits although the main computer is on, all of it since the same look. Gone as soon as nothing of it waits, another computer is the main one, or the bar has something else to say. */
  #held: Idle | null = null;
  #look: ReturnType<typeof setTimeout> | null = null;
  readonly can = { files: false, ai: false };
  allNotes(): Record<string, string> { return this.notes; }

  /** While two sides wait, nothing about people, chats or computers can be signed (6.3). Core refuses with a code; a person gets a sentence. */
  /** Someone who was let in a moment ago may have the records before the key to them: the wish waits for it, unseen. Nothing is made before `f` returns, so asking again repeats nothing. */
  async #act(f: Parameters<Core["act"]>[0]): Promise<Held[]> {
    for (let tries = 0; ; tries++) try { return await this.core.act(f); } catch (e) {
      const { code } = e as { code?: string }; if (code === "TWO_SIDES" || code === "PUT_BACK") throw Object.assign(new Error(code === "PUT_BACK" ? PUT_BACK : TWO_SIDES), { name: "NotAllowed", code }); if (code === "NOT_NOTED") throw new Error("Nobody was taken out yet. The safe place for this computer's keys is locked or doesn't answer, and without a note there an old backup could let them in again. Unlock it and try again. If you can't, do the same once more now: then they are out all the same."); if (code !== "NO_KEY") throw e;
      if (tries >= KEY_TRIES) throw new Error("This computer hasn't got everything from the team yet. Your words are still here: try again in a moment."); await Bun.sleep(KEY_PAUSE_MS);
    }
  }
  /** Nothing about people can be signed now, and this is what a person is told. */
  get #notNow(): string { return this.core.held ? PUT_BACK : this.#twoSides ? TWO_SIDES : ""; }
  get #twoSides(): boolean { return !!this.core.set.now.terms.sides?.waits; }

  // ---- this computer's own notes ----
  note(key: string, value?: string): string {
    if (value !== undefined && value !== (this.notes[key] ?? "")) { if (value) this.notes[key] = value; else delete this.notes[key]; this.saveNotes().catch(() => this.setTrouble("Drafts can't be saved on this computer right now.")); }
    return this.notes[key] ?? "";
  }
  /** Resolves when everything noted so far is on the disk. Writes that come close together become one. */
  async saveNotes(): Promise<void> {
    this.#dirty = true;
    this.#saving ??= (async () => { try { while (this.#dirty) { this.#dirty = false; await this.store.writeAtomic(NOTES, new TextEncoder().encode(JSON.stringify(this.notes))); } } finally { this.#saving = null; } })();
    return this.#saving;
  }
  seen(device: DeviceId): void { this.note(`seen:${device}`, new Date().toISOString()); }

  // ---- reading ----
  get #now(): View {
    if (this.#view) return this.#view;
    this.drawn++;
    const { set } = this.core, e = set.now, me = this.core.author.person, rooms = new Map<DocId, Room>(), taskDocs: Room[] = [], entries = new Map<DocId, Entry[]>(), closed = new Set<Rid>(), refused = new Map<Rid, RefusalCode>();
    for (const h of set) {
      const r = h.rec, v = e.verdicts.get(h.id); if (!v) continue;
      if (r.type === "doc_create") {
        const d = e.now.docs.get(r.doc), members = e.now.scopes.get(r.scope)?.members; if (!d || !members) continue;
        const left = members.has(me) && personIsHere(e, me) ? (this.note(`left:${r.doc}`) ? "by me" : undefined) : set.controls.some((x) => x.rec.type === "scope_leave" && x.rec.scope === r.scope && x.rec.person === me) ? "by me" : "removed"; if (left && this.core.title(r.doc) === "NO_KEY") continue; // never was in it
        const kind = d.dkind === "channel" ? "channel" : "private", people = [...members], given = this.core.title(r.doc), title = given === "NO_KEY" || fitsName(given) ? given : "Channel without a name", acl = d.acls.at(-1)!.acl, level = acl.people[me] ?? acl.default;
        const name = kind === "channel" ? title : people.filter((p) => p !== me).map((p) => e.now.people.get(p)?.name ?? e.now.gonePeople.get(p)?.was.name ?? "someone who left").join(", ") || "Only you";
        const role = (e.now.people.get(d.creator) ?? e.now.gonePeople.get(d.creator)?.was)?.role;
        const room: Room = { doc: r.doc, scope: r.scope, kind, ...(kind === "private" && e.now.scopes.get(r.scope)!.kind !== "chat" ? { grows: true as const } : {}), official: r.scope === "team" && (role === "owner" || role === "admin"), by: d.creator, name, people, canWrite: !left && level !== "view", ...(left ? { left } : {}), at: v.n ?? Infinity };
        if (d.dkind === "channel" || d.dkind === "chat") rooms.set(r.doc, room); else if (d.dkind === "project") taskDocs.push(room);
      } else if (r.type === "change" && (r.kind === "chat" || r.kind === "task")) {
        if (v.status === "refused" && r.author === me && this.core.writer?.saidAgain?.(h.id)) continue; // it stands there again, under the present keys
        const mine = r.author === me, counts = COUNT.has(v.status) || (mine && v.status === "waiting"); if (v.status === "refused" && mine) refused.set(h.id, v.code!);
        if (!counts && !mine) continue;
        this.#push(entries, r.doc, { id: h.id, author: r.author, device: r.device, dseq: r.dseq, counts, content: e.unproven.has(h.id) ? onlyNew(this.#content(h, closed)) : this.#content(h, closed), ...(v.status === "accepted" && v.n !== undefined ? { n: v.n } : {}), ...(r.ai ? { ai: true } : {}) });
      }
    }
    this.core.pending().forEach((w, i) => this.#push(entries, w.doc, { id: `waiting-${i}`, author: me, device: this.core.me, dseq: Number.MAX_SAFE_INTEGER - 100_000 + i, counts: true, content: openContent(w.content), ...(w.ai ? { ai: true } : {}) }));
    taskDocs.sort((a, b) => a.at - b.at || (a.doc < b.doc ? -1 : 1));
    return (this.#view = { me, unproven: e.unproven, rooms, said: new Map(), taskDocs, entries, closed, refused, rooms_: new Map(), tasks: taskDocs.flatMap((d) => taskList(entries.get(d.doc) ?? [])) });
  }
  #push(m: Map<DocId, Entry[]>, doc: DocId, e: Entry): void { const l = m.get(doc); if (l) l.push(e); else m.set(doc, [e]); }
  #content(h: Held, closed: Set<Rid>): unknown {
    if (this.#opened.has(h.id)) return this.#opened.get(h.id);
    const b = this.core.read(h);
    if (b === "NO_KEY") { closed.add(h.id); return { op: "say", text: "", mentions: [], at: "1970-01-01T00:00:00Z" } satisfies ChatContent; } // its place is shown until the key comes
    const c = typeof b === "string" ? null : openContent(b); this.#opened.set(h.id, c); return c;
  }
  #said(doc: DocId): Said[] {
    const v = this.#now, have = v.said.get(doc); if (have) return have;
    // my own refused messages stay visible, as not sent; anyone else's are not shown
    const list = conversation((v.entries.get(doc) ?? []).map((e) => (!e.counts && chatContent(e.content)?.op === "say" ? { ...e, counts: true } : e)));
    v.said.set(doc, list); return list;
  }
  /** `among`: the people of the chat. The main computer also holds a private chat's sealed words; naming its owner would read as if they could be read there. */
  #save(id: Rid, among?: readonly PersonId[]): SaveState {
    if (!this.core.set.has(id)) return { at: "here" };
    const s = statusOf(this.core.set, this.core.me, this.core.reports, id).status;
    return s.word === "Saved for everyone" ? { at: "everyone" } : s.word === "Saved here and with" && s.people.some((p) => !among || among.includes(p)) ? { at: "with", people: s.people.filter((p) => !among || among.includes(p)) } : { at: "here" };
  }

  /** The owner came back with the rescue key, and this person has not read it yet. Not for whoever joined later. */
  #back(): BackNews | undefined {
    const last = this.core.set.now.now.changes.at(-1), handed = last && this.core.set.get(last.change), given = handed?.rec.type === "owner_change" && deviceIsHere(this.core.set.now, this.core.me) ? handed.rec : undefined;
    if (given && this.note(RETURNED) !== last!.change && !this.core.set.controls.some((x) => x.rec.type === "owner_return" && (this.core.set.now.verdicts.get(x.id)?.n ?? 0) > last!.n)) { const { now } = this.core.set.now, joined = this.#since(); if (joined <= last!.n) return { id: last!.change, name: now.people.get(now.owner)?.name ?? "", owner: true, ...(now.owner === this.#now.me ? { me: true as const } : {}) }; return; }
    const { set, me } = this.core, e = set.now, h = set.controls.filter((x) => x.rec.type === "owner_return" && COUNT.has(e.verdicts.get(x.id)?.status ?? "")).at(-1); if (h?.rec.type !== "owner_return" || h.rec.new_device.device === me || !deviceIsHere(e, me) || this.note(RETURNED) === h.id) return;
    const n = e.verdicts.get(h.id)?.n ?? 0; if (n && this.#since() > n) return;
    return { id: h.id, name: e.now.people.get(h.rec.person)?.name ?? "", ...(h.rec.person === this.#now.me ? { me: true as const } : {}) };
  }
  /** The number with which this computer came in. */
  #since(): number { const { set, me } = this.core, h = set.controls.find((x) => (x.rec.type === "member_add" ? x.rec.devices[0].device : x.rec.type === "device_add" ? x.rec.new_device.device : "") === me); return (h && set.now.verdicts.get(h.id)?.n) ?? 0; }
  /** Read, and put away by the person. */
  backRead(id: string): void { this.note(RETURNED, id); this.changed(); }
  team(): { name: string; colour: number; disputed?: true; back?: BackNews } { const { set } = this.core, { terms, state } = set.now; let h = 0; for (const c of set.team) h = (h * 31 + c.charCodeAt(0)) >>> 0; const back = this.#back(); return { name: state.name, colour: h % 6, ...(back ? { back } : {}), ...(terms.sides || terms.split ? { disputed: true as const } : {}) }; }
  reopen(): void { this.changed(); }
  me(): Person { const v = this.#now; return this.people().find((p) => p.id === v.me) ?? { id: v.me, name: "You", here: true, removed: true }; }
  people(): Person[] {
    const v = this.#now; if (v.people) return v.people;
    const e = this.core.set.now, { now } = e, here = new Set([v.me, ...[...this.#on].map((d) => now.deviceOwner.get(d))]);
    return (v.people = [...[...now.people.values()].map((p) => (personIsHere(e, p.person) ? { id: p.person, name: p.name, here: here.has(p.person) } : { id: p.person, name: p.name, here: false, removed: true })), ...[...now.gonePeople].map(([id, g]) => ({ id, name: g.was.name, here: false, removed: true }))]);
  }
  /** Restored from a backup, and nobody can give back what is missing: go on without it. */
  /** A number was given twice, by this team's main computer or with its key: nothing more gets one until the owner ends that. Only the owner can, so only the owner's computers say it with a button. */
  #stuck(): boolean { const { now, terms } = this.core.set.now; return (terms.split || !!terms.stopped) && !terms.sides?.waits && now.isOwners(this.core.me) && personIsHere(this.core.set.now, this.#now.me); }
  /** The way out: this computer becomes the main one and goes on from the last number that is right. Every word is kept and gets a new number. */
  async mend(): Promise<void> { if (this.core.held || !this.#stuck()) throw new Error("There is nothing to put in order any more."); await this.core.repair?.(); this.changed(); }
  async goOn(still?: PersonId[]): Promise<void> { if (still && this.core.open?.ask) { await this.core.stillIn?.(still); this.changed(); return; } const no = await this.core.goOn?.(); this.changed(); if (no === "NOBODY" || no === "OTHERS") throw new Error("Not yet: somebody of your team has to be on first. Nothing was changed."); }
  /** Copied from another computer: is that one still in use? */
  async moveIn(other_in_use: boolean): Promise<void> { await this.core.moveIn?.(other_in_use === true); this.changed(); }
  waiting(): Waiting { const was = this.#held; this.#held = null; return this.#bar(was); }
  /** `was`: what waited at the last look. Only the one way out that is about it keeps it. */
  #bar(was: Idle | null): Waiting {
    if (this.#trouble) return { kind: "trouble", text: this.#trouble };
    const { held } = this.core; if (!held && this.note(HELD)) this.note(HELD, "");
    if (held?.why === "other machine") return { kind: "copied" };
    if (held) { if (!this.note(HELD)) this.note(HELD, new Date().toISOString()); const { now } = this.core.set, heard = new Set(held.heard.map((d) => now.now.deviceOwner.get(d))), put_out = this.core.lately?.out ?? [], were = this.core.lately?.names, known = new Set(this.people().map((p) => p.name)), others = this.people().filter((p) => p.id !== this.#now.me && !p.removed && !put_out.includes(p.id)), not_heard = others.filter((p) => !heard.has(p.id)).map((p) => p.name); return { kind: "restored", missing: held.missing, since: this.note(HELD), go_on: !held.may_go_on ? "no" : others.length || held.heard.length ? "yes" : "alone", ...(held.damaged ? { damaged: true as const } : {}), ...(were ? { were: were.filter((n) => !known.has(n)) } : {}), ...(held.may_go_on && this.core.lately?.finds ? { finds: true as const } : {}), ...(put_out.length ? { put_out: this.people().filter((p) => put_out.includes(p.id)).map((p) => p.name) } : {}), ...(held.may_go_on && not_heard.length ? { not_heard, colleagues: others.length } : {}) }; }
    const { set, me } = this.core, lines = this.#lines, e = set.now; if (this.#stuck()) return { kind: "stuck", waiting: waitingForKeeper(set, me, this.#on)?.waits ?? 0, ...(e.terms.split ? {} : { ended: true as const }), ...(e.terms.keeper === me ? {} : { moves: true as const }) };
    const { open } = this.core, left = open?.names?.filter((n) => !open.gave.includes(n)); if (open) return { kind: "forgotten", ...(left && (left.length || !open.gave.length) ? { were: left } : {}), ...(open.gave.length ? { gave: open.gave } : {}), ...(open.ask ? { ask: open.ask.map((p) => ({ id: p.person, name: p.name })) } : {}), ...(open.over ? { over: true as const } : {}) };
    if (this.core.apart) return { kind: "forgotten", apart: this.core.apart };
    if (e.now.deviceOwner.size <= 1) return null;
    const mine = this.#now.me; if (!personIsHere(e, mine)) { if (this.#myLeave()) return { kind: "removed", left: true }; const by = set.controls.find((h) => h.rec.type === "member_remove" && h.rec.person === mine)?.rec; return { kind: "removed", ...(by && "device" in by ? { by: this.people().find((p) => p.id === e.now.deviceOwner.get(by.device))?.name } : {}) } as Waiting; }
    if (!deviceIsHere(e, me)) return { kind: "removed", computer: true, ...(e.now.people.get(mine) && [...e.now.people.get(mine)!.devices.keys()].some((d) => deviceIsHere(e, d)) ? {} : { only: true as const }), ...(set.controls.some((h) => h.rec.type === "owner_return" && h.rec.person === mine && h.rec.new_device.device !== me && COUNT.has(e.verdicts.get(h.id)?.status ?? "")) ? { back: true as const } : {}) };
    const silent = this.silentSince(e.terms.keeper);
    if (!lines.length) {
      if (!this.online()) return { kind: "offline" };
      if (e.terms.keeper === me) return null; // the main computer needs nobody: all it writes is final
      const main = e.now.people.get(e.now.deviceOwner.get(e.terms.keeper) ?? "")?.name; return { kind: "alone", name: main ? `${main}'s computer` : "the main computer", ...(silent ? { silent: true as const, since: silent } : {}) };
    }
    const w = waitingForKeeper(set, me, this.#on), said = this.people().find((p) => p.id === e.now.owner)?.name;
    // Only the owner can put it in order, and nobody's computer is off: these say it as it is, and whom to ask.
    if (e.terms.keeper === me && this.core.writer?.waitsForOwner) return { kind: "ask_owner", restored: true, ...(said ? { name: said } : {}) };
    const later = this.core.refusals?.some((r) => r.code === "UNSUPPORTED_VERSION") ? { kind: "update" as const } : null; // of all these the least urgent
    if (!w) return later; if ((e.terms.split || e.terms.stopped) && !e.terms.sides?.waits) return { kind: "ask_owner", ...(said ? { name: said } : {}), waiting: w.waits };
    if (!e.terms.sides?.waits && (e.terms.keeper === me || this.#on.has(e.terms.keeper))) {
      // It is on: a new main computer that is about to begin, or a word still under way. That is over in a moment; if not, it does not do its work, and only another one helps.
      const t = this.clock(), by = `${e.terms.keeper} ${e.terms.term}`, what = new Set([...(w.lacks ?? []), ...(e.terms.started ? [] : ["to begin"])]), on = was && was.by === by && t >= was.looked && t - was.looked <= 2 * LOOK ? was : null;
      const same = new Set([...(on?.what ?? [])].filter((x) => what.has(x))), now = this.#held = on && same.size ? { ...on, what: same, looked: t } : { by, what, since: t, looked: t };
      this.#look ??= setTimeout(() => { this.#look = null; this.changed(); }, LOOK); this.#look.unref();
      return t - now.since < HOLDS ? later : { kind: "ask_owner", idle: true, ...(e.now.owner === mine ? { yours: true as const } : said ? { name: said } : {}), waiting: w.waits };
    }
    const owner = this.people().find((p) => p.id === e.now.deviceOwner.get(e.terms.keeper)); return { kind: "main_off", name: owner ? `${owner.name}'s computer` : "The main computer", since: silent ?? (this.note(`seen:${e.terms.keeper}`) || this.#start), waiting: w.waits, ...(silent ? { silent: true as const } : {}) };
  }
  rooms(): RoomSummary[] {
    const v = this.#now; if (v.summary) return v.summary;
    const all = [...v.rooms.values()].sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
    return (v.summary = all.map((r) => {
      const said = this.#said(r.doc), read = said.findIndex((m) => m.id === this.note(`read:${r.doc}`)), fresh = said.slice(read + 1).filter((m) => m.author !== v.me && !m.deleted), lost = said.filter((m) => v.refused.has(m.id)).length;
      const at = (v.entries.get(r.doc) ?? []).reduce((n, e) => (e.counts ? Math.max(n, e.n ?? Number.MAX_SAFE_INTEGER) : n), 0) || (Number.isFinite(r.at) ? r.at : Number.MAX_SAFE_INTEGER);
      return { recent: at, id: r.doc, kind: r.kind, ...(r.grows ? { grows: true } : {}), name: r.name, people: r.people, ...(r.left ? { left: r.left } : {}), unread: r.left ? 0 : fresh.length, mentions_me: !r.left && fresh.some((m) => m.mentions.includes(v.me)), ...(lost ? { not_sent: lost } : {}) };
    }));
  }
  room(id: string): RoomView | { failed: string } {
    const v = this.#now, have = v.rooms_.get(id); if (have) return have;
    const r = v.rooms.get(id), sum = this.rooms().find((x) => x.id === id); if (!r || !sum) return { failed: "You are no longer in this conversation." };
    const said = this.#said(id), by = new Map(said.map((m) => [m.id, m])), read = said.findIndex((m) => m.id === this.note(`read:${id}`)), first = said.slice(read + 1).find((m) => m.author !== v.me && !m.deleted); let time = this.#start;
    const messages = said.map((m): MessageView => {
      const closed = v.closed.has(m.id), to = m.reply ? by.get(m.reply) : undefined, code = v.refused.get(m.id), mine = m.author === v.me && !m.ai; if (!closed) time = m.at;
      return { id: m.id, from: m.author, time, text: m.text, mentions: m.mentions, files: [], ...(m.ai ? { ai_for: m.author } : {}), ...(v.unproven.has(m.id) ? { unproven: true } : {}), ...(m.edited ? { edited: true } : {}), ...(m.deleted ? { deleted: true } : {}), ...(closed ? { unreadable: { ask: r.people.filter((p) => p !== v.me) } } : {}),
        ...(to ? { reply_to: { id: to.id, from: to.author, text: to.text } } : {}), ...(mine ? { mine: { save: this.#save(m.last, r.people), ...(code ? { failed: { why: WHY[code] ?? "the main computer did not accept it.", retry: false } } : {}) } } : {}) };
    });
    const view: RoomView = { ...sum, messages, typing: [], older: "none", can_write: r.canWrite, ...(first ? { first_unread: first.id } : {}) }; v.rooms_.set(id, view); return view;
  }
  tasks(): TaskView[] {
    const v = this.#now; if (v.tasks_) return v.tasks_;
    return (v.tasks_ = v.tasks.map((t) => ({ id: t.id, title: t.title, status: t.status, notes: t.notes, by: t.by, save: this.#save(t.last), ...(v.unproven.has(t.id) ? { unproven: true } : {}), ...(t.who ? { who: t.who } : {}), ...(t.due ? { due: t.due } : {}), ...(t.from ? { from: t.from } : {}), ...(t.done_at ? { done_at: t.done_at } : {}), ...(t.chosen.length ? { chosen: t.chosen } : {}), ...(t.others.length ? { others: t.others.map(({ field, value, by, on }) => ({ field, value, by, ...(on === this.core.me ? { here: true } : {}), ...(t.set_by[field] ? { now_by: t.set_by[field] } : {}), ...(t.set_on[field] === this.core.me ? { now_here: true } : {}) })) } : {}) })));
  }

  // ---- somebody asks for a new owner ----
  #firstShown(id: Rid): { first: string; days: string[]; said?: true } { const n = this.note(`claim:${id}`); return n ? JSON.parse(n) as { first: string; days: string[] } : { first: new Date(this.clock()).toISOString(), days: [] }; }
  /** Every claim that has not ended, from the moment this computer holds it, with a number or without. */
  claims(): ClaimView[] {
    const v = this.#now; if (v.claims) return v.claims; const { set } = this.core, e = set.now, now = e.now, out: ClaimView[] = [], done = new Set<Rid>();
    if (personIsHere(e, v.me)) {
      for (const { id, rec } of set.controls) if ((rec.type === "owner_stop" || rec.type === "owner_change") && COUNT.has(e.verdicts.get(id)?.status ?? "")) { if (rec.type === "owner_stop") done.add(rec.claim); else { const at = e.verdicts.get(id)?.n; if (at !== undefined) for (const c of set.controls) if (c.rec.type === "owner_claim" && (e.verdicts.get(c.id)?.n ?? Infinity) < at) done.add(c.id); } }
      for (const { id, rec } of set.controls) {
        if (rec.type !== "owner_claim" || done.has(id) || e.verdicts.get(id)?.status === "refused" || now.claims.get(id)?.dead || !now.recovery.has(rec.trusted) /* the key it was signed with is no more: it can never come true */) continue;
        const by = [...new Set([now.deviceOwner.get(rec.device), now.recovery.get(rec.trusted)?.person])].filter((p) => p !== undefined), since = this.#firstShown(id).first;
        out.push({ id, by, owner: now.owner, next: rec.new_owner, since, earliest: new Date(Date.parse(since) + NOTICE_DAYS * DAY).toISOString(), can_stop: v.me === now.owner, ...(now.given(rec) ? { given: true as const } : {}) });
      }
    }
    return (v.claims = out);
  }
  async stopClaim(id: string): Promise<void> { if (!this.claims().some((c) => c.id === id && c.can_stop)) throw new Error("This has already ended."); await this.#act((a) => a.make("owner_stop", { claim: id })); this.changed(); }
  /** Counts the days a claim stood on this screen, and says so for its person when the time is up. Called by the host all the time; does something once a day. */
  async daily(): Promise<void> {
    await this.docs.tend();
    const today = new Date(this.clock()).toDateString();
    for (const c of this.claims().filter((x) => !x.given)) {
      const n = this.#firstShown(c.id); if (!n.days.includes(today)) { n.days.push(today); this.note(`claim:${c.id}`, JSON.stringify(n)); }
      if (n.said || this.clock() < Date.parse(c.earliest) || n.days.length < NOTICE_OPEN_DAYS || c.can_stop || c.next === this.#now.me || c.by.includes(this.#now.me) || !this.core.set.now.now.claims.has(c.id)) continue;
      await this.#act((a) => a.make("claim_seen", { claim: c.id })).catch((e: Error) => { if (e.name !== "NotAllowed") throw e; }); // this computer may not speak for its person yet
      this.note(`claim:${c.id}`, JSON.stringify({ ...n, said: true }));
    }
  }

  // ---- people coming in and going ----
  /** Given by the host: it has the lines. */
  gate: { reach: string[]; look(peer: string): Promise<void>; answer(peer: string, typed: string | null): Promise<void>; /** finds out where this computer can be called, before an invitation is written */ ready?(): Promise<void>; /** answer.ts */ takeAnswer?(text: string): Promise<void>; calling?(): { name: string; failed?: true }[] } | null = null;
  #invites(): { id: string; name: string; text: string; moved?: true }[] { return Object.keys(this.notes).filter((k) => k.startsWith("invite:")).map((k) => ({ id: k.slice(7), ...(JSON.parse(this.notes[k]!) as { name: string; text: string; moved?: true }) })); }
  door(): DoorView {
    const { now, state } = this.core.set.now, open = this.#invites().filter((i) => { const x = now.invites.get(i.id); return !x?.used && !now.revoked.has(i.id) && !this.core.set.now.early.revoked.has(i.id); }), asking = [...this.core.desk.requests].map(([id, r]) => { const as = open.find((i) => i.id === r.join.invite_id)?.name; return { id, name: r.join.name, ready: !!r.numbers, ...(as ? { invited_as: as } : {}), ...(this.core.desk.expected.get(r.join.invite_id) === id ? { answered: true as const } : {}), invite: r.join.invite_id }; }).sort((a, b) => Number(!!b.answered) - Number(!!a.answered));
    return { company: state.name, role: now.people.get(this.#now.me)?.role ?? "member", roles: Object.fromEntries([...now.people.values()].map((p) => [p.person, p.role])), ...(this.gate?.calling?.().length ? { calling: this.gate.calling() } : {}), invited: open.map(({ id, name, moved }) => ({ id, name, ...(moved ? { moved } : {}), asking: asking.filter((a) => a.invite === id).length, ...(this.core.desk.crowded.has(id) ? { crowded: true as const } : {}) })), asking: asking.map(({ invite: _, ...a }) => a) };
  }
  async invite(name: string): Promise<string> {
    const who = name.trim(); if (!who) throw new Error("Write their name first."); if (!this.gate) throw new Error("This computer can't be reached by others yet.");
    await this.gate.ready?.(); const key = newIdentity(), invite_id = b64e(crypto.getRandomValues(new Uint8Array(16))); await this.#act((a) => a.make("invite", { invite_id, role: "member", invite_pub: key.sign.pub }));
    const text = invitationMessage({ team: this.core.set.team, team_name: this.core.set.now.state.name, invite_id, key: key.sign, inviter: this.core.me, reach: this.gate.reach }, this.me().name); this.note(`invite:${invite_id}`, JSON.stringify({ name: who, text })); this.changed(); return text;
  }
  /** Any colleague may help the owner back in. */
  async wayBack(): Promise<string> { if (!this.gate) throw new Error("This computer can't be reached by others yet."); await this.gate.ready?.(); return placeMessage({ team: this.core.set.team, team_name: this.core.set.now.state.name, reach: this.gate.reach }, this.me().name); }
  async invitation(id: string): Promise<string> { const i = this.#invites().find((x) => x.id === id); if (!i) throw new Error("This invitation is gone. Make a new one."); if (i.moved) { this.note(`invite:${id}`, JSON.stringify({ name: i.name, text: i.text })); this.changed(); } return i.text; }
  /** The network gave this computer another address: the open invitations name the old one. Same invitations, new text; whoever has the old one can't call here with it. */
  moved(): void {
    const open = new Set(this.door().invited.map((i) => i.id)); if (!this.gate) return;
    for (const i of this.#invites()) { const inv = open.has(i.id) ? readMessage(i.text) : null; if (inv) this.note(`invite:${i.id}`, JSON.stringify({ name: i.name, text: invitationMessage({ ...inv, reach: this.gate.reach }, this.me().name), moved: true })); } this.changed();
  }
  async cancelInvite(id: string): Promise<void> { await this.#act((a) => a.make("invite_revoke", { invite_id: id })); this.note(`invite:${id}`, ""); this.changed(); }
  async look(asking: string): Promise<void> { await this.gate?.look(asking); }
  async letIn(asking: string, numbers: string): Promise<void> { if (this.#notNow) throw new Error(this.#notNow); /* before the numbers count, so they go on waiting at the door */ await this.gate?.answer(asking, numbers); this.changed(); }
  async refuse(asking: string): Promise<void> { await this.gate?.answer(asking, null); this.changed(); }
  async takeAnswer(text: string): Promise<void> { if (this.#notNow) throw new Error(this.#notNow); if (!this.gate?.takeAnswer) throw new Error("This can't be done here yet."); await this.gate.takeAnswer(text); this.changed(); }
  async removePerson(person: PersonId): Promise<void> {
    const { now } = this.core.set.now, with_ = [...new Set(now.goesWith(person, [], now.isOwners(this.core.me)).map((d) => now.deviceOwner.get(d)!))].filter((p) => p !== person).map((p) => now.people.get(p)?.name ?? "somebody"); // nothing on the screens lets a computer in for somebody else yet; if a record did, nobody is locked out without a word
    if (with_.length) throw new Error(`They let in a computer of ${with_.join(", ")}, and that one would be locked out as well. This version can't ask about it yet, so nobody was taken out.`);
    try { await this.#act((a) => a.removeMember(person)); } catch (e) { if ((e as { code?: string }).code === "KEEPER") throw new Error("Their computer is the main computer. Name another main computer first."); throw e; } this.changed(); }

  /** The record with which this person left, if it counts. */
  #myLeave(): Held | undefined { const { set } = this.core, me = this.#now.me; return set.controls.find((h) => h.rec.type === "member_leave" && set.now.now.deviceOwner.get(h.rec.device) === me && COUNT.has(set.now.verdicts.get(h.id)?.status ?? "")); }
  leaving(): LeaveView {
    const { set, me } = this.core, e = set.now, { now } = e, mine = this.#now.me, gone = !personIsHere(e, mine), left = gone ? this.#myLeave() : undefined;
    if (left && !this.note(TOLD)) return { state: "telling" };
    if (gone || !deviceIsHere(e, me)) return { state: "out" };
    if (now.owner === mine) return { state: "not_yet", why: this.people().filter((p) => !p.removed).length > 1 ? "You own this team. Hand it over first, under People, at the name of whoever is to own it." : "Nobody else is in this team. If you don't need it any more, delete it from this computer.", here: this.#withoutMe() };
    if (now.people.get(mine)?.devices.has(e.terms.keeper)) return { state: "not_yet", why: `${e.terms.keeper === me ? "This computer" : "Another computer of yours"} is the main computer of the team. You can leave when ${now.people.get(now.owner)?.name ?? "the owner"} has named another main computer.` };
    return this.note(LEAVING) ? { state: "waits", ...(this.#twoSides ? { why: "You leave when it is settled who the owner is" } : {}) } : { state: "possible" };
  }
  /** For the host: that computer of someone else said that I am out. It never sends the number of my leaving, so this is how I know that they have it. */
  toldOut(by: DeviceId): void { const e = this.core.set.now, who = e.now.deviceOwner.get(by); if (!who || who === this.#now.me || !this.#myLeave() || this.note(TOLD) === "main") return; this.note(TOLD, by === e.terms.keeper ? "main" : "some"); this.changed(); }
  /** I am out and the main computer knows it: nothing is left to say. Whoever was taken out by others has nothing to say at all. */
  get silent(): boolean { return !this.#myLeave() || this.note(TOLD) === "main"; }
  /** What it means for the team when the owner takes it off this computer. */
  #withoutMe(): string[] {
    const { set, me } = this.core, e = set.now, mine = this.#now.me, here = this.people().filter((p) => !p.removed), other = [...e.now.people.get(mine)!.devices.keys()].some((d) => d !== me && deviceIsHere(e, d)), out: string[] = [];
    if (here.length === 1 && !other) return ["Nobody else is in this team, so its messages and tasks are gone for good."];
    out.push(other ? "You stay the owner, on your other computer." : "Your team goes on without you, but nobody can invite or take out people any more."); if (e.terms.keeper === me) out.push("New things then get no common order any more."); if (this.#onlyHere()) out.push("Something you wrote has not reached anyone yet. It is gone then too."); return out;
  }
  /** Is there something of mine that nobody else has? */
  #onlyHere(): boolean {
    const { set, me, reports } = this.core, e = set.now, last = new Map<ScopeId, { id: Rid; dseq: number }>(); if (this.core.pending().length || this.docs.onlyHere) return true;
    for (const h of set) if (h.rec.type === "change" && h.rec.device === me && COUNT.has(e.verdicts.get(h.id)?.status ?? "") && h.rec.dseq > (last.get(h.rec.scope)?.dseq ?? 0)) last.set(h.rec.scope, { id: h.id, dseq: h.rec.dseq });
    return [...last.values()].some(({ id }) => statusOf(set, me, reports, id).status.word === "Saved here");
  }
  /** The wish is on this disk first. It becomes a record, which nobody can take back, only when someone else's computer is there and has all I wrote. */
  async leaveTeam(): Promise<void> {
    const l = this.leaving(); if (l.state === "not_yet") throw new Error(l.why); if (l.state !== "possible") return;
    this.note(LEAVING, "1"); await this.saveNotes(); await this.leaveIfReached(); this.changed();
  }
  async stayInTeam(): Promise<void> { if (this.leaving().state !== "waits") throw new Error("You have left already. Someone in the team can invite you again."); this.note(LEAVING, ""); await this.saveNotes(); this.changed(); }
  /** For the host, whenever something has changed. True: it was done just now. */
  async leaveIfReached(): Promise<boolean> {
    if (!this.note(LEAVING)) return false; const { state } = this.leaving();
    if (state === "not_yet") { this.note(LEAVING, ""); this.changed(); return false; } // became the owner or the main computer meanwhile: the wish does not lie in wait
    if (state !== "waits") return false;
    const e = this.core.set.now, mine = this.#now.me; if (!this.#lines.some((d) => deviceIsHere(e, d) && e.now.deviceOwner.get(d) !== mine) || this.#onlyHere()) return false; // or it would be lost for them
    try { await this.#act((a) => a.leave()); } catch (err) { if (["TWO_SIDES", "PUT_BACK"].includes((err as { code?: string }).code ?? "")) return false; throw err; }
    this.changed(); return true;
  }
  /** Given by the host: ends this team's part of the program and takes its store and keys off this computer. */
  wipe: (() => Promise<void>) | null = null;
  async deleteHere(): Promise<void> {
    const l = this.leaving(); if (l.state === "telling") throw new Error("Your team has not heard yet that you left. Try again when this computer has reached it."); if (l.state !== "out" && !(l.state === "not_yet" && l.here)) throw new Error("This computer is still in the team. Leave the team first.");
    if (!this.wipe) throw new Error("This can't be done here."); await this.wipe();
  }

  async setRole(person: PersonId, role: "admin" | "member"): Promise<void> {
    const { now } = this.core.set.now; if (this.#now.me !== now.owner) throw new Error("Only the owner can change this."); if (person === now.owner || !now.people.has(person)) throw new Error("This person's role can't be changed.");
    if (now.people.get(person)!.role !== role) await this.#act((a) => a.make("role_set", { person, role })); this.changed();
  }

  // ---- each person's computers ----
  computers(): Record<PersonId, ComputerView[]> {
    const { set, me, author } = this.core, on = this.#on, e = set.now, now = e.now, mine = this.#now.me, my = now.people.get(mine)?.role, can = new Set(author.unconfirmed().filter((u) => u.mine || u.scopes.includes("team")).map((u) => u.device)), out: Record<PersonId, ComputerView[]> = {};
    for (const p of now.people.values()) out[p.person] = [...p.devices.keys()].filter((d) => deviceIsHere(e, d)).map((d) => {
      const main = e.terms.keeper === d, let_in = [...now.addedBy].flatMap(([x, by]) => { const person = now.deviceOwner.get(x)!; return by === d && person !== p.person && deviceIsHere(e, x) && now.letIn.has(x) ? [{ id: x, person, confirmed: !now.unconfirmed.has(x) }] : []; });
      const may = !main && d !== me && (p.person === mine || my === "owner" || (my === "admin" && p.role === "member"));
      return { id: d, ...(d === me ? { this_one: true as const } : {}), ...(main ? { main: true as const } : {}), here: d === me || on.has(d), confirmed: !now.unconfirmed.has(d), ...(can.has(d) ? { can_confirm: true as const } : {}), ...(may ? { can_remove: true as const } : {}), ...(((no) => (!no ? { can_main: true as const } : no === OFF ? { can_main: "off" as const } : {}))(this.#noMain(d))), ...(let_in.length ? { let_in } : {}) };
    });
    return out;
  }
  /** Why this computer can't become the main one; "": it can. By its own line, not by what a colleague says: whoever is only said to be on might not number (T-B14). */
  #noMain(id: DeviceId): string {
    const e = this.core.set.now, { now } = e; if (!now.isOwners(this.core.me) || !personIsHere(e, this.#now.me)) return "Only the owner can choose the main computer.";
    if (this.#notNow) return this.#notNow; if (this.#stuck()) return "First put the order of your team's words right. LiOS shows a button for it at the top.";
    if (!deviceIsHere(e, id)) return "This computer is no longer in the team."; if (e.terms.keeper === id) return "This is the main computer already.";
    if (now.unconfirmed.has(id)) return "Confirm this computer first."; return id === this.core.me || this.#lines.includes(id) ? "" : OFF;
  }
  /** Only the owner. Every word is kept; what has no place yet gets it from the new one. */
  async nameMain(id: string): Promise<void> {
    const no = this.#noMain(id); if (no) throw new Error(no);
    try { await this.#act((a) => a.assignKeeper(id)); } catch (x) { if ((x as { code?: string }).code === "LIMIT") throw new Error("Too many computers were chosen one after the other, and none of them began. Wait until one of them is on."); throw x; } finally { this.changed(); }
  }
  async confirmComputer(id: string): Promise<void> {
    await this.#act((a) => { const u = a.unconfirmed().find((x) => x.device === id); if (!u) throw new Error("This computer is already confirmed, or it is gone."); return u.mine ? a.confirm(id) : u.scopes.map((s) => a.confirm(id, s)); }); this.changed();
  }
  async removeComputer(id: string, also: string[]): Promise<void> { for (const d of [...also, id]) await this.#act((a) => a.retire(d)); this.changed(); }

  // ---- doing: each resolves when it is on this disk ----
  async #put(r: Room, kind: "chat" | "task", content: ChatContent | TaskContent): Promise<void> {
    if (!r.canWrite) throw new Error("You can't write here any more.");
    await this.core.write({ doc: r.doc, scope: r.scope, kind, content: canonical(content) }); this.changed();
  }
  #room(id: string): Room { const r = this.#now.rooms.get(id); if (!r) throw new Error("You are no longer in this conversation."); return r; }
  #mine(id: string, message: string): Said { const m = this.#said(id).find((x) => x.id === message); if (!m || m.author !== this.#now.me) throw new Error("This message is not here any more."); if (!this.core.set.has(m.id)) throw new Error("Wait a moment: this message is still being saved."); return m; }
  async send(room: string, m: { text: string; mentions: PersonId[]; files: File[]; reply_to?: string }): Promise<void> {
    if (m.files.length) throw new Error("Files can't be sent yet.");
    const last = this.#said(room).findLast((x) => this.core.set.has(x.id));
    await this.#put(this.#room(room), "chat", { op: "say", text: m.text, mentions: m.mentions, at: new Date().toISOString(), ...(last ? { after: last.id } : {}), ...(m.reply_to ? { reply: m.reply_to } : {}) });
  }
  async retry(): Promise<void> { throw new Error("This message was refused. Write it again if you still may."); }
  async editMessage(room: string, message: string, text: string): Promise<void> { const m = this.#mine(room, message); await this.#put(this.#room(room), "chat", { op: "edit", message: m.id, text, mentions: mentionsIn(text, this.people(), m.mentions) }); }
  async deleteMessage(room: string, message: string): Promise<void> { await this.#put(this.#room(room), "chat", { op: "delete", message: this.#mine(room, message).id }); }
  read(room: string, up_to: string): void { const said = this.#said(room), key = `read:${room}`, was = said.findIndex((m) => m.id === this.note(key)); if (said.findIndex((m) => m.id === up_to) > was) { this.note(key, up_to); this.changed(); } }
  typing(): void {}
  async older(): Promise<void> {}
  async openFile(): Promise<void> { throw new Error("Files are not here yet."); }
  async cancelFile(): Promise<void> { throw new Error("Files are not here yet."); }
  async createRoom(r: { kind: "channel" | "private"; name?: string; people: PersonId[] }): Promise<string> {
    if (r.kind === "channel") { const name = r.name!.trim().normalize("NFC"); if (!mayWriteName(name)) throw new Error("This name can't be used: it is longer than 80 characters or has hidden characters in it. Type it instead of pasting it."); return this.#create("channel", "team", name); }
    const want = [...new Set([this.#now.me, ...r.people])].sort().join(), have = [...this.#now.rooms.values()].filter((x) => x.kind === "private" && !x.grows && x.left !== "removed" && (x.canWrite || x.left === "by me") && [...x.people].sort().join() === want).sort((a, b) => a.at - b.at)[0];
    if (have) { this.note(`left:${have.doc}`, ""); this.changed(); return have.doc; }
    const half = this.#half().find((s) => [...s.members].sort().join() === want); if (half) return this.#create("chat", half.scope, "");
    const [s] = await this.#act((a) => a.createScope("chat", r.people)); return this.#create("chat", (s!.rec as { scope: ScopeId }).scope, "");
  }
  /** Private chats THIS computer began (another one of mine may just not have its document yet) that were begun but have no document: the disk was full, or LiOS ended in between. */
  #half(): { scope: ScopeId; members: PersonId[] }[] {
    const { set } = this.core, mine = this.#now.me, has = new Set(set.controls.flatMap((h) => (h.rec.type === "doc_create" ? [h.rec.scope] : [])));
    return set.controls.flatMap((h) => (h.rec.type === "scope_create" && h.rec.skind === "chat" && !has.has(h.rec.scope) && h.rec.device === this.core.me && set.now.now.scopes.get(h.rec.scope)?.members.has(mine) ? [{ scope: h.rec.scope, members: h.rec.members }] : []));
  }
  /** On start: finishes them, so nobody meets a chat that is there and cannot be opened. */
  async finishChats(): Promise<void> { for (const s of this.#half()) await this.#create("chat", s.scope, ""); }
  async #create(dkind: "channel" | "chat" | "project", scope: ScopeId, title: string): Promise<DocId> { const [h] = await this.#act((a) => a.createDoc(dkind, scope, EVERYONE, title)); this.changed(); return (h!.rec as { doc: DocId }).doc; }
  async leaveRoom(room: string): Promise<void> {
    const r = this.#room(room); if (r.kind === "private") await this.#act((a) => a.leaveScope(r.scope)); this.note(`left:${room}`, "1"); await this.saveNotes(); this.changed();
  }

  async createTask(t: { title: string; who?: PersonId; due?: string; notes?: string; from?: TaskView["from"] }): Promise<string> {
    // The team's list is one an owner or admin made; until there is one, my own. A list someone else made may be seen by few, or be closed to us tomorrow.
    const mine = this.#now.me, open = this.#now.taskDocs.filter((d) => d.canWrite && d.scope === "team"), doc = (open.find((d) => d.official) ?? open.find((d) => d.by === mine))?.doc ?? (await this.#create("project", "team", "Tasks")), r = this.#now.taskDocs.find((d) => d.doc === doc)!;
    const h = await this.core.write({ doc, scope: r.scope, kind: "task", content: canonical({ op: "set", set: { title: t.title, ...(t.who ? { who: t.who } : {}), ...(t.due ? { due: t.due } : {}), ...(t.notes ? { notes: t.notes } : {}) }, over: [], at: new Date().toISOString(), ...(t.from ? { from: { label: t.from.label } } : {}) }) });
    this.changed(); return h?.id ?? "";
  }
  async changeTask(id: string, c: Partial<Pick<TaskView, "title" | "status" | "due" | "notes">> & { who?: PersonId | null }): Promise<void> { await this.#set(id, { ...c, ...(c.due !== undefined ? { due: c.due || null } : {}) } as Partial<Fields>); }
  async deleteTask(id: string): Promise<void> { await this.#set(id, { gone: true }); }
  async settleTask(id: string, set: Partial<Fields>): Promise<void> { await this.#set(id, set); }
  async #set(id: string, set: Partial<Fields>): Promise<void> {
    const v = this.#now, t = v.tasks.find((x) => x.id === id); if (!t) throw new Error("Someone deleted this task."); if (!this.core.set.has(id)) throw new Error("Wait a moment: this task is still being saved.");
    const doc = (this.core.set.get(id)!.rec as Change).doc; await this.#put(v.taskDocs.find((d) => d.doc === doc)!, "task", change(t, set, new Date().toISOString()));
  }
}
