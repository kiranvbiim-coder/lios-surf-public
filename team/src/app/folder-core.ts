// What the shared folder (src/folder) gets from core and gives to it: records and keys out of the Computer, and what a file brought back into it.
// The folder is no computer and speaks for none. Each record in it stands by its own signature, each report for the computer that signed the file.
import type { DeviceId, Heads, LocalStore, Rid, ScopeId } from "../contract.ts";
import { b64e, canonical, parseStrict } from "../codec.ts";
import type { Computer } from "../core/computer.ts";
import { deviceIsHere, mayReceive, type Evaluation } from "../core/evaluate.ts";
import { headsFor, tellsOut } from "../core/exchange.ts";
import { isMessage } from "../core/messages.ts";
import { encode, type Held } from "../core/records.ts";
import type { Between, Computer as Peer, Fate, FolderKeys, FolderRecords, Saved } from "../folder/types.ts";
import sodium from "libsodium-wrappers";

/** What this layer uses of core. The last three came with it (docs/resume/folder-hook.patch). */
export type FolderCore = Pick<Computer, "me" | "set" | "author" | "ring" | "writer" | "reports" | "peers" | "held" | "returning" | "numbered"> & {
  takeFromFolder(list: Uint8Array[]): Promise<Fate[]>;
  heardInFolder(from: DeviceId, heads: Heads, all: boolean): Promise<void>;
  folderRead(): Promise<void>;
  withoutFolder(): Promise<void>;
};
const evaluation = (c: FolderCore): Evaluation | null => (c.set.has(c.set.team) ? c.set.now : null);
const peersOf = (e: Evaluation, ds: Iterable<DeviceId>): Peer[] => [...ds].flatMap((d) => { const p = e.now.deviceOwner.get(d), x = p && e.now.people.get(p)?.devices.get(d); return x ? [{ device: d, box_pub: x.box_pub }] : []; });
const good = (e: Evaluation, id: Rid): boolean => ["accepted", "now"].includes(e.verdicts.get(id)?.status ?? "");

// ---- between two sides (CONTRACT 6.3): only what was there before they parted ----
const parted = new WeakMap<Evaluation, { ids: Set<Rid>; kids: Set<string> }>();
export function betweenOf(c: FolderCore): Between | null {
  const e = evaluation(c), sides = e?.terms.sides; if (!e || !sides?.waits) return null;
  let p = parted.get(e);
  if (!p) {
    const ids = new Set<Rid>([c.set.team]), kids = new Set<string>();
    for (const o of e.terms.pathTo(sides.from)) if (o.rec.type === "order") { ids.add(o.id); for (const i of o.rec.items) ids.add(i.id); }
    for (const h of c.set.controls) if (ids.has(h.id)) { const r = h.rec as { kid?: string; rekey?: { kid: string }; epoch1?: { kid: string } }; for (const kid of [r.kid, r.rekey?.kid, r.epoch1?.kid]) if (kid) kids.add(kid); }
    parted.set(e, p = { ids, kids });
  }
  const { ids, kids } = p; return { before: (id) => ids.has(id), key: (kid) => kids.has(kid) };
}
/**
 * Stays here for now: what counts only on the other side, whose people are not all in on ours (6.3); and what core keeps but passes on to nobody
 * (CONTRACT 9), from somebody who is out or whom nobody knows.
 */
function heldBack(c: FolderCore, id: Rid): boolean {
  const e = evaluation(c); if (!e || good(e, id)) return false;
  if (e.terms.sides && !e.terms.sides.waits && e.others().some((v) => good(v, id))) return true;
  return !e.positions.has(id) && ["NOT_MEMBER", "BAD_SIGNATURE", "UNKNOWN_DEVICE"].includes(e.verdicts.get(id)?.code ?? "");
}

// ---- what each has: the reports ----
/** The later of two reports of one computer, row by row: an older file may be opened after a newer one, and a private part tells only of its own chat. */
export function laterOf(a: Heads | undefined, b: Heads): Heads {
  if (!a) return b;
  const seqs: Heads["seqs"] = { ...a.seqs };
  for (const [scope, row] of Object.entries(b.seqs)) { const have = Object.hasOwn(seqs, scope) ? { ...seqs[scope] } : {}; for (const [d, h] of Object.entries(row)) if (!Object.hasOwn(have, d) || have[d]!.dseq < h.dseq) have[d] = h; seqs[scope] = have; }
  const newer = b.orders.term > a.orders.term || (b.orders.term === a.orders.term && b.orders.n >= a.orders.n);
  return { orders: newer ? b.orders : a.orders, seqs, loose: Object.hasOwn(b.seqs, "team") ? b.loose : a.loose };
}
const mine = new WeakMap<Evaluation, Heads>();
/** What this computer has of one scope. The team's part goes to everybody, so it says nothing of private chats, not even that a record exists. */
function noteOf(c: FolderCore, scope: ScopeId): Uint8Array | null {
  const e = evaluation(c); if (!e) return null;
  let h = mine.get(e); if (!h) mine.set(e, h = headsFor(c.set, c.me));
  if (scope === "team") return canonical({ orders: h.orders, seqs: { team: h.seqs.team ?? {} }, loose: h.loose.filter((id) => c.set.get(id)?.scope === "team") });
  const row = h.seqs[scope]; return row && Object.keys(row).length ? canonical({ orders: { term: 0, n: 0, id: c.set.team }, seqs: { [scope]: row }, loose: [] }) : null;
}
export const noteIn = (note: Uint8Array): Heads | null => { try { const heads = parseStrict(note) as Heads; return isMessage({ t: "have", heads }) ? heads : null; } catch { return null; } };

/** `heard`: a computer of the team said in its newest file what it has; `at`: when, by its own clock. */
export function recordsOf(c: FolderCore, store: string, heard: (from: DeviceId, heads: Heads, at: number) => void = () => {}): FolderRecords {
  const { set } = c, list: Held[] = [], all = (): Held[] => { if (list.length < set.size) { let i = 0; for (const h of set) if (i++ >= list.length) list.push(h); } return list; };
  const writer = (h: Held): DeviceId => { const r = h.rec; return r.type === "order" ? r.keeper : r.type === "team_genesis" ? r.owner.device : r.device; };
  /** Whoever was taken out of a conversation or a document, and is not in it now: the same record as over a line. */
  const tell = (h: Held): Peer[] => { const e = h.rec.type === "scope_remove" ? evaluation(c) : null; return e ? peersOf(e, [...e.now.deviceOwner.keys()].filter((d) => tellsOut(e, h, d) && !mayReceive(e, d, h.scope))) : []; };
  const saved = (h: Held, n: number): Saved => ({ ...(h.rec.type === "scope_remove" ? { tell: tell(h) } : {}), n, id: h.id, scope: h.scope, mine: writer(h) === c.me || c.author.myOld.has(writer(h)), bytes: encode(h.rec) });
  return {
    store, between: () => betweenOf(c), putBack: () => c.writer.putBack || c.writer.held, holdBack: (id) => heldBack(c, id),
    after: async (n, most) => all().slice(n, n + most).map((h, i) => saved(h, n + i + 1)), // nothing is in the set before it is on the disk
    get: async (ids) => ids.flatMap((id) => { const h = set.get(id); return h ? [saved(h, set.arrival(id) + 1)] : []; }),
    take: (bytes) => c.takeFromFolder(bytes), numbered: () => c.numbered,
    note: (scope) => noteOf(c, scope),
    apart: () => { const e = evaluation(c); if (!e) return []; let h = mine.get(e); if (!h) mine.set(e, h = headsFor(set, c.me)); return Object.keys(h.seqs).filter((s) => s !== "team" && Object.keys(h!.seqs[s]!).length > 0); },
    heard: (from, note, at) => { const heads = noteIn(note); if (heads) heard(from, heads, at); },
  };
}

export function keysOf(c: FolderCore): FolderKeys {
  const sk = (k: { kid: string; key: Uint8Array }) => ({ kid: k.kid, key: k.key }), views = (): Evaluation[] => evaluation(c)?.views() ?? [];
  const peers = (ds: Iterable<DeviceId>): Peer[] => { const e = evaluation(c); return e ? peersOf(e, ds) : []; };
  const readers = (scope: ScopeId) => c.author.readers(scope).filter((d) => mayReceive(c.set.now, d.device, scope)); // while it waits: only who is in on both sides
  return {
    device: () => c.me, sign_pub: () => c.author.me.sign.pub, sign: (d) => b64e(sodium.crypto_sign_detached(d, c.author.me.sign.secret)),
    boxes: () => { const { old, next } = c.writer.keys; return [c.author.me.box, ...(next ? [next.box] : []), ...old.map((k) => k.box), ...(c.returning ? [c.returning.box] : [])]; },
    team: () => { const b = betweenOf(c), k = evaluation(c) && (b ? c.ring.keysOf("team").find((x) => b.key(x.kid)) : c.author.writeKey("team")); return k ? sk(k) : null; },
    teamKeys: () => c.ring.keysOf("team").map(sk), older: () => { const now = keysOf(c).team(), e = now && c.ring.get("team", now.kid)?.epoch; return e ? c.ring.keysOf("team").filter((k) => k.epoch < e).map(sk) : []; },
    everyone: () => { const e = evaluation(c); return e ? [...readers("team").map((d) => d.box_pub), ...[...e.now.recovery.values()].map((r) => r.box_pub).filter((b) => views().every((v) => [...v.now.recovery.values()].some((r) => r.box_pub === b)))] : []; },
    known: (d) => { const e = evaluation(c); return !e || !(e.now.deviceOwner.has(d) || e.now.goneDevices.has(d)) ? "unknown" : deviceIsHere(e, d) ? "here" : "was"; },
    person: (d) => evaluation(c)?.now.deviceOwner.get(d) ?? null,
    scopes: () => { const e = evaluation(c); return e ? [...e.now.scopes.keys()].filter((s) => s !== "team").flatMap((scope) => { const w = c.author.writeKey(scope)?.kid; return c.ring.keysOf(scope).map((k) => ({ scope, now: k.kid === w, key: sk(k) })); }) : []; },
    carriers: () => { const e = evaluation(c); if (!e) return []; const v = views(), of = (x: Evaluation) => [x.terms.keeper, ...(x.now.standby ? [x.now.standby] : [])]; return v.length ? peers(new Set(v.flatMap(of).filter((d) => mayReceive(e, d, "team")))) : peers(of(e)); },
    readers: (scope) => (evaluation(c) ? readers(scope).map((d) => ({ device: d.device, box_pub: d.box_pub })) : []),
  };
}
/** No folder any more. While there is a name, core waits at each start until the folder is read. */
export async function noFolder(c: FolderCore, store: LocalStore): Promise<void> { if ((await store.readFile("folder"))?.length) await store.writeAtomic("folder", new Uint8Array(0)); await c.withoutFolder(); }
/** Everything a file needs to know of a store: one that was put back or made anew is another one, so all of it is looked through again. */
export async function storeName(c: FolderCore, store: LocalStore, anew: boolean): Promise<string> {
  const have = anew ? null : await store.readFile("folder"); if (have?.length) return new TextDecoder().decode(have);
  const name = b64e(crypto.getRandomValues(new Uint8Array(16))); await store.writeAtomic("folder", new TextEncoder().encode(name)); return name;
}
