// What this computer remembers of the shared folder: which files it has read, what it still has to write. It can be thrown away at any time;
// it is then made again from the folder and the records here. Nothing secret is in it: keys only as they were found, sealed.
import { Database, type SQLQueryBindings } from "bun:sqlite";
import { existsSync, renameSync } from "node:fs";
import { b64d, b64e } from "../codec.ts";
import type { DeviceId } from "../contract.ts";
import { fileName, type Name } from "./names.ts";

/** sent: ours, not seen in the folder yet. done: everything in it is on this disk. waits: a record in it needs something that is not here. gone: was here, is lost. */
export type FileState = "sent" | "done" | "waits" | "gone";
/** `path`: the name it was written under. `at_path`, `version`: where it was read; empty if its content came with a pack. `at`: its writer's clock. */
export interface Row { path: string; device: DeviceId; from: number; to: number; pack: boolean; own: boolean; state: FileState; at_path: string; version: string; hash: string; size: number; at: number; miss: number; since: number; tries: number; next: number }
export type Brief = Pick<Row, "state" | "at_path" | "version" | "miss">;
/** A file that does not open. closed: no key for it here. damaged: not what its name says, or half of it. */
export interface Odd { found: string; version: string; path: string; device: DeviceId; why: "closed" | "damaged" | "not read" | "too large"; hint: string; tries: number; next: number }
export interface Sent { path: string; bytes: Uint8Array; version: string | null; since: number; odd: number }

const TABLES = `
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, device TEXT NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL, pack INTEGER NOT NULL, own INTEGER NOT NULL, state TEXT NOT NULL, at_path TEXT NOT NULL DEFAULT '', version TEXT NOT NULL DEFAULT '',
  hash TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, miss INTEGER NOT NULL DEFAULT 0, since INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, next INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS by_device ON files(device, a);
CREATE TABLE IF NOT EXISTS odd(found TEXT NOT NULL, version TEXT NOT NULL, path TEXT NOT NULL, device TEXT NOT NULL, why TEXT NOT NULL, hint TEXT NOT NULL, tries INTEGER NOT NULL, next INTEGER NOT NULL, PRIMARY KEY(found, version));
CREATE INDEX IF NOT EXISTS odd_of ON odd(path);
CREATE TABLE IF NOT EXISTS ids(path TEXT PRIMARY KEY, ids BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS outbox(path TEXT PRIMARY KEY, bytes BLOB NOT NULL, version TEXT, since INTEGER NOT NULL, odd INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS pending(id BLOB PRIMARY KEY, due INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS came(id BLOB PRIMARY KEY) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS links(kid TEXT NOT NULL, under TEXT NOT NULL, ct TEXT NOT NULL, PRIMARY KEY(kid, under, ct)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS locks(id TEXT NOT NULL, hint TEXT NOT NULL, box INTEGER NOT NULL, ct TEXT NOT NULL, PRIMARY KEY(id, hint, ct)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS handed(path TEXT NOT NULL, id TEXT NOT NULL, hint TEXT NOT NULL, PRIMARY KEY(path, id, hint)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS shut(lock TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY(lock, path)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS strange(path TEXT PRIMARY KEY, device TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS parked(id BLOB NOT NULL, path TEXT NOT NULL, PRIMARY KEY(id, path)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS parked_in ON parked(path);
CREATE TABLE IF NOT EXISTS quiet(id TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS named(device TEXT NOT NULL, k INTEGER NOT NULL, since INTEGER NOT NULL, PRIMARY KEY(device, k)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS bad(path TEXT PRIMARY KEY, since INTEGER NOT NULL, said INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS answer(path TEXT NOT NULL, by TEXT NOT NULL, PRIMARY KEY(path, by)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS claim(path TEXT NOT NULL, by TEXT NOT NULL, state TEXT NOT NULL, day INTEGER NOT NULL DEFAULT 0, heard INTEGER NOT NULL DEFAULT 0, ids BLOB, PRIMARY KEY(path, by));`;
const ROW = "path, device, a AS [from], b AS [to], pack, own, state, at_path, version, hash, size, at, miss, since, tries, next";

export class FolderState {
  /** Set when the file was unusable and a new one was started. */
  startedOver = false;
  private constructor(readonly db: Database, readonly onCommit: () => void) { db.run(TABLES); }
  /** `onCommit`: for tests, called after each transaction. */
  static open(file: string | Database, onCommit: () => void = () => {}): FolderState {
    if (typeof file !== "string") return new FolderState(file, onCommit);
    const start = () => {
      const db = new Database(file, { create: true });
      try {
        db.run("PRAGMA journal_mode=WAL"); db.run("PRAGMA synchronous=FULL"); db.run("PRAGMA fullfsync=ON");
        if ((db.query("PRAGMA quick_check(1)").get() as { quick_check: string }).quick_check !== "ok") throw new Error("damaged");
        return new FolderState(db, onCommit);
      } catch (e) { db.close(); throw e; }
    };
    try { return start(); } catch (e) {
      if (!existsSync(file)) throw e;
      for (const end of ["", "-wal", "-shm"]) if (existsSync(file + end)) renameSync(file + end, `${file}.damaged${end}`);
      const s = start(); s.startedOver = true;
      return s;
    }
  }
  close(): void { this.db.close(); }
  tx<T>(f: () => T): T { const r = this.db.transaction(f)(); this.onCommit(); return r; }
  #run(sql: string, ...a: SQLQueryBindings[]): void { this.db.query(sql).run(...a); }
  #all<T>(sql: string, ...a: SQLQueryBindings[]): T[] { return this.db.query(sql).all(...a) as T[]; }
  #one<T>(sql: string, ...a: SQLQueryBindings[]): T | null { return this.db.query(sql).get(...a) as T | null; }

  get(k: string): string | null { return this.#one<{ v: string }>("SELECT v FROM meta WHERE k=?", k)?.v ?? null; }
  number(k: string): number { return Number(this.get(k) ?? 0); }
  set(k: string, v: string | number): void { this.#run("INSERT OR REPLACE INTO meta VALUES(?,?)", k, String(v)); }
  like(start: string): { k: string; v: string }[] { return this.#all("SELECT k, v FROM meta WHERE k>=?1 AND k<?1||char(1114111)", start); }
  unset(k: string): void { this.#run("DELETE FROM meta WHERE k=?", k); }
  /** Everything about the folder is unknown again, except whether a person still has to say yes. */
  forget(): void { const asks = this.get("asks"); for (const t of ["meta", "files", "odd", "ids", "outbox", "pending", "came", "links", "locks", "handed", "shut", "strange", "parked", "quiet", "named", "bad", "answer", "claim"]) this.db.run(`DELETE FROM ${t}`); if (asks !== null) this.set("asks", asks); }

  // ---- files ----
  #rows(where: string, ...a: SQLQueryBindings[]): Row[] { return this.#all<Row>(`SELECT ${ROW} FROM files ${where}`, ...a).map((r) => ({ ...r, pack: !!r.pack, own: !!r.own })); }
  waits(): Row[] { return this.#rows("WHERE state='waits'"); }
  /** The files of this computer that are in no pack yet, oldest first; at most so many. */
  loose(me: DeviceId, most: number): Row[] { return this.#rows("WHERE device=?1 AND pack=0 AND state<>'gone' AND a>(SELECT ifnull(max(b),0) FROM files WHERE device=?1 AND pack=1 AND state<>'gone') ORDER BY a LIMIT ?2", me, most); }
  /** Files of this computer after that number. */
  after(me: DeviceId, k: number): number { return this.#one<{ n: number }>("SELECT count(*) AS n FROM files WHERE device=? AND pack=0 AND state<>'gone' AND a>?", me, k)!.n; }
  /** Of each computer: the latest time that is not in the future, and whether there was one in the future. */
  times(now: number): { device: DeviceId; at: number | null; ahead: number }[] { return this.#all("SELECT device, max(iif(at>0 AND at<=?1,at,NULL)) AS at, max(at>?1) AS ahead FROM files WHERE state<>'gone' GROUP BY device", now); }
  /** Of each file only what a look at the folder compares; there can be a hundred thousand. */
  brief(): Map<string, Brief> { return new Map((this.db.query("SELECT path, state, at_path, version, miss FROM files").values() as [string, FileState, string, string, number][]).map(([path, state, at_path, version, miss]) => [path, { state, at_path, version, miss }])); }
  has(path: string): boolean { return this.#one("SELECT 1 FROM files WHERE path=?", path) !== null; }
  file(path: string): Row | null { return this.#rows("WHERE path=?", path)[0] ?? null; }
  put(n: Name, own: boolean, state: FileState, o: Partial<Pick<Row, "at_path" | "version" | "hash" | "size" | "at">> = {}, ids?: Uint8Array[]): void {
    this.#run("INSERT OR REPLACE INTO files(path,device,a,b,pack,own,state,at_path,version,hash,size,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", n.path, n.device, n.from, n.to, Number(n.pack), Number(own), state, o.at_path ?? "", o.version ?? "", o.hash ?? "", o.size ?? 0, o.at ?? 0);
    if (ids) this.#run("INSERT OR REPLACE INTO ids VALUES(?,?)", n.path, Buffer.concat(ids));
    this.#run("DELETE FROM odd WHERE path=?", n.path);
    if (!n.pack) this.#run("DELETE FROM named WHERE device=? AND k=?", n.device, n.from);
  }
  ids(path: string): Uint8Array[] {
    return split(this.#one<{ ids: Uint8Array }>("SELECT ids FROM ids WHERE path=?", path)?.ids ?? new Uint8Array(0));
  }
  /** Its content came with a pack. */
  cover(device: DeviceId, k: number, own: boolean): void { const path = fileName(device, k); if (!this.file(path)) this.put({ path, device, from: k, to: k, pack: false }, own, "done"); }
  missed(path: string, miss: number, since: number): void { this.#run("UPDATE files SET miss=?, since=? WHERE path=?", miss, since, path); }
  later(path: string, tries: number, next: number): void { this.#run("UPDATE files SET tries=?, next=? WHERE path=?", tries, next, path); }
  /** The same content, now found there. */
  found(path: string, at_path: string, version: string): void { this.#run("UPDATE files SET at_path=?, version=?, state=iif(state='sent','done',state), miss=0, since=0 WHERE path=?", at_path, version, path); }
  /** What the file was good for has to be done again: its records are the caller's business, keys that were handed over in it count as not handed over. */
  lost(r: Row): void {
    this.#run("UPDATE files SET state='gone', at_path='', version='' WHERE path=?", r.path); this.#run("DELETE FROM ids WHERE path=?", r.path); this.notStrange(r.path); this.unpark(r.path);
    this.#run("DELETE FROM locks WHERE box=1 AND (id, hint) IN (SELECT id, hint FROM handed WHERE path=?)", r.path); this.#run("DELETE FROM handed WHERE path=?", r.path); this.unset("carried");
    if (r.own && !r.pack) this.set("tell", "yes"); // the others should stop looking for it
  }
  unread(path: string): void { for (const t of ["files", "ids", "shut", "strange", "parked"]) this.#run(`DELETE FROM ${t} WHERE path=?`, path); }
  /** What was only known through that pack has to be read by itself now. */
  uncover(p: Row): void { this.#run("DELETE FROM files WHERE device=? AND pack=0 AND at_path='' AND state='done' AND a>=? AND b<=?", p.device, p.from, p.to); }
  /** The highest file read of each other computer, the one heard of last first. */
  farthest(me: DeviceId, only: (d: DeviceId) => boolean = () => true, most = Infinity): Record<DeviceId, number> { return Object.fromEntries(this.#all<{ device: string; k: number }>("SELECT device, max(b) AS k FROM files WHERE state='done' AND pack=0 AND device<>? GROUP BY device ORDER BY max(rowid) DESC", me).filter((r) => only(r.device)).slice(0, most).map((r) => [r.device, r.k])); }
  highest(me: DeviceId, below: number): number { return this.#one<{ k: number | null }>("SELECT max(b) AS k FROM files WHERE device=? AND b<?", me, below)!.k ?? 0; }
  lostOf(me: DeviceId): number[] { return this.#all<{ k: number }>("SELECT a AS k FROM files WHERE device=? AND state='gone' AND pack=0 ORDER BY a DESC LIMIT 200", me).map((r) => r.k); }

  odds(): Odd[] { return this.#all("SELECT * FROM odd"); }
  odd(found: string, version: string, n: Name, why: Odd["why"], hint: string, tries: number, next: number): void { this.#run("INSERT OR REPLACE INTO odd VALUES(?,?,?,?,?,?,?,?)", found, version, n.path, n.device, why, hint, tries, next); }
  notOdd(found: string, version: string): void { this.#run("DELETE FROM odd WHERE found=? AND version=?", found, version); }
  tryClosedAgain(): void { this.#run("DELETE FROM odd WHERE why='closed'"); }

  // ---- what has to be written ----
  outbox(): Sent[] { return this.#all("SELECT * FROM outbox ORDER BY rowid"); }
  send(n: Name, bytes: Uint8Array, hash: string, visit: number, at: number, ids: Uint8Array[]): void { this.#run("INSERT INTO outbox(path,bytes,since) VALUES(?,?,?)", n.path, bytes, visit); this.put(n, true, "sent", { hash, size: bytes.length, at }, ids); }
  sentAs(path: string, version: string, visit: number): void { this.#run("UPDATE outbox SET version=?, since=? WHERE path=?", version, visit, path); }
  taken(path: string, n: number): void { this.#run("UPDATE outbox SET odd=? WHERE path=?", n, path); }
  settled(path: string): void { this.#run("DELETE FROM outbox WHERE path=?", path); }
  want(id: Uint8Array, due: number): void { this.#run("INSERT INTO pending VALUES(?,?) ON CONFLICT DO UPDATE SET due=min(due,excluded.due)", id, Math.floor(due)); }
  /** It is in the folder: someone has written it and it was opened here. */
  inFolder(id: Uint8Array): void { this.#run("DELETE FROM pending WHERE id=?", id); }
  due(now: number, most: number): Uint8Array[] { return this.#all<{ id: Uint8Array }>("SELECT id FROM pending WHERE due<=? LIMIT ?", now, most).map((r) => r.id); }
  get waiting(): number { return this.#one<{ n: number }>("SELECT count(*) AS n FROM pending")!.n; }
  isPending(id: Uint8Array): boolean { return this.#one("SELECT 1 FROM pending WHERE id=?", id) !== null; }
  arrived(id: Uint8Array): void { this.#run("INSERT OR IGNORE INTO came VALUES(?)", id); }
  /** Did this record come out of the folder? Asked once for each. */
  tookFromFolder(id: Uint8Array): boolean { return this.#one("DELETE FROM came WHERE id=? RETURNING 1", id) !== null; }

  // ---- keys as they were found, and files somebody named ----
  // Several under one name are all kept: a wrong one, by mistake or on purpose, must not stand in the way of the right one.
  link(kid: string, under: string, ct: string): void { this.#run("INSERT OR IGNORE INTO links VALUES(?,?,?)", kid, under, ct); }
  links(): { kid: string; under: string; ct: string }[] { return this.#all("SELECT * FROM links"); }
  lock(id: string, hint: string, box: boolean, ct: string): void { this.#run("INSERT OR IGNORE INTO locks VALUES(?,?,?,?)", id, hint, Number(box), ct); }
  handed(path: string, id: string, hint: string): void { this.#run("INSERT OR IGNORE INTO handed VALUES(?,?,?)", path, id, hint); }
  /** The keys that were handed over in that file. */
  handedIn(path: string): { id: string; hint: string; ct: string }[] { return this.#all("SELECT h.id, h.hint, l.ct FROM handed h JOIN locks l ON l.id=h.id AND l.hint=h.hint AND l.box=1 WHERE h.path=?", path); }
  /** Those that may be handed over. */
  lockIds(): string[] { return this.#all<{ id: string }>("SELECT DISTINCT id FROM locks WHERE id NOT IN (SELECT id FROM quiet)").map((r) => r.id); }
  locksOf(id: string): { hint: string; box: number; ct: string }[] { return this.#all("SELECT hint, box, ct FROM locks WHERE id=?", id); }
  shut(lock: string, path: string): void { this.#run("INSERT OR IGNORE INTO shut VALUES(?,?)", lock, path); }
  shuts(): { lock: string; path: string }[] { return this.#all("SELECT * FROM shut"); }
  /** Files by somebody nobody here knows yet. What their heads say was not believed; once their computer is known they are read again. */
  strange(path: string, device: DeviceId): void { this.#run("INSERT OR REPLACE INTO strange VALUES(?,?)", path, device); }
  notStrange(path: string): void { this.#run("DELETE FROM strange WHERE path=?", path); }
  strangers(): { path: string; device: DeviceId }[] { return this.#all("SELECT * FROM strange"); }
  /** Records that were left in their file (`left`). */
  park(id: Uint8Array, path: string): void { this.#run("INSERT OR IGNORE INTO parked VALUES(?,?)", id, path); }
  unpark(path: string): void { this.#run("DELETE FROM parked WHERE path=?", path); }
  parkedWith(id: Uint8Array): string[] { return this.#all<{ path: string }>("SELECT path FROM parked WHERE id=?", id).map((r) => r.path); }
  /** Locks out of files by somebody who is out: they open what is in those files, and are handed over to nobody. */
  quiet(id: string): void { this.#run("INSERT OR IGNORE INTO quiet VALUES(?)", id); }
  notQuiet(id: string): void { this.#run("DELETE FROM quiet WHERE id=?", id); }
  isShut(path: string): boolean { return this.#one("SELECT 1 FROM shut WHERE path=?", path) !== null; }
  opened(path: string): void { this.#run("DELETE FROM shut WHERE path=?", path); }
  // ---- damaged files (damage.ts) ----
  /** Files this computer waits for in vain; `said`: the others have been told. */
  bad(): { path: string; since: number; said: number }[] { return this.#all("SELECT * FROM bad ORDER BY rowid"); }
  isBad(path: string): boolean { return this.#one("SELECT 1 FROM bad WHERE path=?", path) !== null; }
  newBad(path: string, now: number): void { this.#run("INSERT OR IGNORE INTO bad(path, since) VALUES(?,?)", path, Math.floor(now)); }
  sayBad(path: string): void { this.#run("UPDATE bad SET said=1 WHERE path=?", path); }
  notBad(path: string): void { this.#run("DELETE FROM bad WHERE path=?", path); this.#run("DELETE FROM answer WHERE path=?", path); }
  answer(path: string, by: DeviceId): void { this.#run("INSERT OR IGNORE INTO answer VALUES(?,?)", path, by); }
  answers(path: string): DeviceId[] { return this.#all<{ by: DeviceId }>("SELECT by FROM answer WHERE path=?", path).map((r) => r.by); }
  /** Others who wait in vain. new: not looked at. want: its records are on the list. again: they are in the folder under another name. cannot: not here. */
  claim(path: string, by: DeviceId, day: number): boolean { return this.db.query("INSERT OR IGNORE INTO claim(path, by, state, day) VALUES(?,?,'new',?)").run(path, by, day).changes > 0; }
  claimsOf(by: DeviceId): number { return this.#one<{ n: number }>("SELECT count(*) AS n FROM claim WHERE by=? AND state='new'", by)!.n; }
  newClaims(): { path: string; by: DeviceId; day: number }[] { return this.#all("SELECT path, by, day FROM claim WHERE state='new' ORDER BY rowid"); }
  askedOn(by: DeviceId, day: number): number { return this.#one<{ n: number }>("SELECT count(*) AS n FROM claim WHERE by=? AND day=? AND state<>'new'", by, day)!.n; }
  decide(path: string, by: DeviceId, state: "want" | "again" | "cannot", day: number, ids: Uint8Array[]): void { this.#run("UPDATE claim SET state=?, day=?, ids=? WHERE path=? AND by=?", state, day, Buffer.concat(ids), path, by); }
  decided(path: string, by: DeviceId, state: "again"): void { this.#run("UPDATE claim SET state=?, ids=NULL WHERE path=? AND by=?", state, path, by); }
  heardAgain(path: string): void { this.#run("UPDATE claim SET heard=1 WHERE path=?", path); }
  wantedClaims(): { path: string; by: DeviceId; heard: number; ids: Uint8Array[] }[] { return this.#all<{ path: string; by: DeviceId; heard: number; ids: Uint8Array }>("SELECT path, by, heard, ids FROM claim WHERE state='want'").map((r) => ({ ...r, ids: split(r.ids) })); }
  claimsIn(state: "again" | "cannot", most: number): string[] { return this.#all<{ path: string }>("SELECT path, max(rowid) AS n FROM claim WHERE state=? GROUP BY path ORDER BY n DESC LIMIT ?", state, most).map((r) => r.path); }
  /** Computers with a file here that opened. */
  writers(): DeviceId[] { return this.#all<{ device: DeviceId }>("SELECT DISTINCT device FROM files WHERE at>0").map((r) => r.device); }
  packsOf(r: Row): string[] { return this.#all<{ path: string }>("SELECT path FROM files WHERE device=? AND pack=1 AND state='done' AND a<=? AND b>=?", r.device, r.from, r.from).map((x) => x.path); }
  isDone(path: string): boolean { return this.#one("SELECT 1 FROM files WHERE path=? AND state='done'", path) !== null; }

  name(device: DeviceId, k: number, now: number): void { if (k > 0 && !this.file(fileName(device, k))) this.#run("INSERT OR IGNORE INTO named VALUES(?,?,?)", device, k, Math.floor(now)); }
  unname(device: DeviceId, k: number): void { this.#run("DELETE FROM named WHERE device=? AND k=?", device, k); }
  isNamed(device: DeviceId, k: number): boolean { return this.#one("SELECT 1 FROM named WHERE device=? AND k=?", device, k) !== null; }
  named(): { device: DeviceId; k: number; since: number }[] { return this.#all("SELECT * FROM named"); }
}
const split = (b: Uint8Array): Uint8Array[] => Array.from({ length: b.length / 32 }, (_, i) => b.subarray(i * 32, i * 32 + 32));
export const raw = (id: string): Uint8Array => b64d(id);
export const name32 = (id: Uint8Array): string => b64e(id);
