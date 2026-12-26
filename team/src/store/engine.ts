// The part of the store that owns SQLite. Every call blocks, so it runs in a worker (serve.ts), never on the thread that draws.
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { Database, type SQLQueryBindings } from "bun:sqlite";
import { systemFlusher, type Flusher } from "./flush.ts";
import { isDiskFull, StoreDamagedError, StoreFailedError, StoreInUseError, StoreNewerError, type Entry, type Opened, type Page, type RecordKeys, type StoredRecord, type Where } from "./types.ts";

/** The live files sit in a folder of their own, so a damaged set moves aside in one rename. */
const LIVE = "current", ASIDE = "damaged";
const DB = "store.db", WAL = "store.db-wal", MARK = "committed", CLOSING = "store.db.closing";
/**
 * How a store gets from one form to the next: STEPS[0] makes form 2 out of form 1. A step may only add: older rows keep their columns and checksums, because
 * the check before and after it is the same. The number stands for everything in the store, also for the files the rest of LiOS keeps in it (writeAtomic):
 * whoever changes what is in one of those adds a step here, even an empty one, so that an older LiOS leaves them alone. A finished step is never changed again. This LiOS writes the last form.
 */
const STEPS: ((db: Database) => void)[] = [];
const SCHEMA = 1 + STEPS.length;
/** `form-1`: the store as it was in form 1, whole, beside `current`. Stays until the change after the next one has succeeded. */
const COPY = "form-";
/** The mark: number of the last committed entry, as crc32 + u64, in two slots written in turn. A half-written slot leaves the other. */
const SLOT_BYTES = 12, SLOT_APART = 4096;
const PAGE_ROWS = 256, PAGE_BYTES = 1024 * 1024;

export interface EngineOptions {
  flusher?: Flusher;
  /** Tests only: runs once on the open database. */
  prepare?: (db: Database) => void;
}

interface Row { n: number; id: string | null; type: string | null; scope: string | null; doc: string | null; device: string | null; dseq: number | null; bytes: Uint8Array; crc: number }
interface FileRow { name: string; n: number; bytes: Uint8Array; crc: number }

const crcOf = (keys: unknown[], bytes: Uint8Array): number => Bun.hash.crc32(bytes, Bun.hash.crc32(JSON.stringify(keys)));
const rowCrc = (r: Omit<Row, "crc">): number => crcOf([r.n, r.id, r.type, r.scope, r.doc, r.device, r.dseq], r.bytes);
/** A damaged page can turn a blob into text or NULL, so the type is checked too. */
const intact = (r: Row): boolean => r.bytes instanceof Uint8Array && rowCrc(r) === r.crc;
const fileIntact = (f: FileRow): boolean => f.bytes instanceof Uint8Array && crcOf([f.name, f.n], f.bytes) === f.crc;
const fromRow = (r: Row): StoredRecord => ({
  n: r.n, bytes: r.bytes, id: r.id ?? undefined, type: r.type ?? undefined, scope: r.scope ?? undefined,
  doc: r.doc ?? undefined, device: r.device ?? undefined, dseq: r.dseq ?? undefined,
});
const toRow = (n: number, bytes: Uint8Array, k: RecordKeys): Omit<Row, "crc"> =>
  ({ n, id: k.id ?? null, type: k.type ?? null, scope: k.scope ?? null, doc: k.doc ?? null, device: k.device ?? null, dseq: k.dseq ?? null, bytes });
const COLUMNS = "n, id, type, scope, doc, device, dseq, bytes, crc";

export class Engine {
  readonly opened: Opened;
  #db: Database;
  #flusher: Flusher;
  #mark = -1; // the only file opened here. Never open the main file or -shm: closing one drops SQLite's locks.
  #slot = 0;
  #durable = 0;

  constructor(dir: string, opts: EngineOptions = {}) {
    this.#flusher = opts.flusher ?? systemFlusher();
    const live = join(dir, LIVE);
    const created = mkdirSync(live, { recursive: true, mode: 0o700 });
    if (created) for (let d = dirname(live); d.length >= dirname(created).length; d = dirname(d)) { syncPath(d); if (d === dirname(d)) break; }
    putBack(live);
    const size = existsSync(join(live, DB)) ? statSync(join(live, DB)).size : 0;
    // SQLite would start a new database here, and drop the -wal of an empty one.
    if (size === 0 && existsSync(join(live, MARK))) throw new StoreDamagedError("the database file is missing or empty", readMark(live).last ?? 0, live);
    this.#db = new Database(join(live, DB), { create: true, readwrite: true });
    try {
      this.opened = this.#open(live, size > 0);
      opts.prepare?.(this.#db);
    } catch (e) {
      // Closing normally would write the -wal into the main file. A damaged store must stay as found.
      if (e instanceof StoreDamagedError || e instanceof StoreNewerError) closeUntouched(this.#db, live); else this.#db.close();
      if (this.#mark >= 0) closeSync(this.#mark);
      if (codeOf(e).startsWith("SQLITE_BUSY")) throw new StoreInUseError(`${dir} is open in another process`);
      throw e;
    }
  }

  #open(live: string, existed: boolean): Opened {
    const db = this.#db;
    db.run("PRAGMA busy_timeout = 0");
    db.run("PRAGMA locking_mode = EXCLUSIVE");
    // Every check comes before any write.
    const { version, last, promised } = existed ? this.#check(live) : { version: 0, last: 0, promised: 0 };
    const mode = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode = WAL").get()?.journal_mode;
    db.run("PRAGMA synchronous = FULL");
    db.run("PRAGMA fullfsync = ON");
    db.run("PRAGMA checkpoint_fullfsync = ON");
    const pragma = (name: string) => Object.values(db.query<Record<string, number>, []>(`PRAGMA ${name}`).get() ?? {})[0];
    if (mode !== "wal" || pragma("synchronous") !== 2 || pragma("fullfsync") !== 1 || pragma("checkpoint_fullfsync") !== 1)
      throw new Error("SQLite did not take the durability settings");
    if (version > 0 && version < SCHEMA) this.#change(live, version, last);
    if (version === 0) db.transaction(() => {
      db.run(`CREATE TABLE records(n INTEGER PRIMARY KEY, id TEXT, type TEXT, scope TEXT, doc TEXT, device TEXT, dseq INTEGER, bytes BLOB NOT NULL, crc INTEGER NOT NULL) STRICT`);
      db.run("CREATE INDEX records_id ON records(id) WHERE id IS NOT NULL");
      db.run("CREATE INDEX records_seq ON records(scope, device, dseq) WHERE dseq IS NOT NULL");
      db.run("CREATE INDEX records_doc ON records(doc) WHERE doc IS NOT NULL");
      db.run("CREATE TRIGGER records_no_update BEFORE UPDATE ON records BEGIN SELECT RAISE(ABORT, 'records are append-only'); END");
      db.run("CREATE TRIGGER records_no_delete BEFORE DELETE ON records BEGIN SELECT RAISE(ABORT, 'records are append-only'); END");
      db.run("CREATE TABLE files(name TEXT PRIMARY KEY, n INTEGER NOT NULL, bytes BLOB NOT NULL, crc INTEGER NOT NULL) STRICT");
      db.run(`PRAGMA user_version = ${SCHEMA}`);
    }).immediate();
    this.#slot = readMark(live).slot;
    this.#mark = openSync(join(live, MARK), existsSync(join(live, MARK)) ? "r+" : "wx+", 0o600);
    this.#durable = promised ?? 0;
    try {
      syncPath(live);
      // After a kill, rows can sit in the system's memory only. A checkpoint syncs -wal and the main file before the mark promises them.
      if (existed) db.query("PRAGMA wal_checkpoint(TRUNCATE)").all();
      this.#settle(last);
    } catch (e) {
      if (!existed || !isDiskFull(e as { code?: string })) throw e;
      return { last, durability: this.#flusher.durability, readOnly: { why: (e as Error).message, diskFull: true } }; // a full disk must not stop people from reading
    }
    return { last, durability: this.#flusher.durability };
  }

  /**
   * SQLite silently ignores everything after a bad -wal frame and has no page checksums, so its own check is not enough.
   * integrity_check, not quick_check: only the first compares the indexes with the rows, and a bad index makes lookups miss records.
   */
  #check(live: string): { version: number; last: number; promised: number | null } {
    const db = this.#db;
    let last = 0, promised: number | null = null;
    let reason = "";
    try {
      const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version;
      if (version > SCHEMA) throw new StoreNewerError(`form ${version}, this LiOS knows ${SCHEMA}`); // nothing else in it can be judged from here
      const own = db.query<{ integrity_check: string }, []>("PRAGMA integrity_check").all().map((r) => r.integrity_check).join("; ");
      promised = readMark(live).last; // read under SQLite's lock, so no other process is moving it
      if (own !== "ok") reason = `SQLite: ${own.slice(0, 300)}`;
      if (version > 0) { const seen = this.#rows(); reason ||= seen.reason; last = seen.last; }
      if (promised === null && last > 0) reason ||= `the file "${MARK}" is missing or unreadable`;
      if (promised !== null && last < promised) reason ||= "the database ends before the last committed entry";
      if (!reason) return { version, last, promised };
    } catch (e) {
      if (!/^SQLITE_(CORRUPT|NOTADB|IOERR_SHORT_READ|ERROR|FORMAT|SCHEMA)/.test(codeOf(e))) throw e;
      reason ||= `${codeOf(e)}: ${(e as Error).message}`;
    }
    throw new StoreDamagedError(reason, Math.max(0, (promised ?? last) - last), live);
  }

  /** Reads every entry and compares it with its checksum. */
  #rows(): { last: number; count: number; reason: string } {
    let last = 0, count = 0, reason = "";
    for (const r of this.#db.query<Row, []>(`SELECT ${COLUMNS} FROM records ORDER BY n`).iterate()) {
      if (!intact(r)) reason ||= `record ${r.n} does not match its checksum`;
      last = r.n; count++;
    }
    for (const f of this.#db.query<FileRow, []>("SELECT name, n, bytes, crc FROM files").iterate()) {
      if (!fileIntact(f)) reason ||= `file ${f.name} does not match its checksum`;
      last = Math.max(last, f.n); count++;
    }
    return { last, count, reason };
  }

  /** From an older form to this one. The store has been checked. First a whole copy, on the disk; then all steps in one transaction, checked again before it ends. */
  #change(live: string, from: number, last: number): void {
    const db = this.#db, dir = dirname(live), made = join(dir, `${COPY}${from}`), making = join(dir, `${COPY}making`);
    try {
      rmSync(making, { recursive: true, force: true });
      mkdirSync(making, { mode: 0o700 });
      db.query("VACUUM INTO ?").run(join(making, DB)); // with what is still in the -wal
      const copy = new Database(join(making, DB));
      try { copy.run("PRAGMA journal_mode = WAL"); } finally { copy.close(); } // VACUUM does not keep this, and the older LiOS could not open it without
      copyFileSync(join(live, MARK), join(making, MARK));
      for (const f of [join(making, DB), join(making, MARK), making]) syncPath(f);
      rmSync(made, { recursive: true, force: true }); // from an earlier try; the store itself is still in the old form
      renameSync(making, made);
      syncPath(dir);
      db.transaction(() => {
        const before = this.#rows().count;
        for (const step of STEPS.slice(from - 1)) step(db);
        const now = this.#rows();
        if (now.reason || now.count !== before || now.last !== last) throw new Error(`the change to form ${SCHEMA} did not keep everything: ${now.reason || `${now.count} of ${before} entries`}`);
        db.run(`PRAGMA user_version = ${SCHEMA}`);
      }).immediate();
    } catch (e) {
      rmSync(making, { recursive: true, force: true });
      if (isDiskFull(e as { code?: string })) throw new StoreFailedError("no room to change the store to its new form", true, []);
      throw e;
    }
    for (const old of readdirSync(dir)) if (old.startsWith(COPY) && old !== `${COPY}${from}`) rmSync(join(dir, old), { recursive: true, force: true });
  }

  /** All or nothing, and on the disk when it returns. */
  save(entries: Entry[]): void {
    this.#db.transaction(() => {
      const record = this.#db.query(`INSERT INTO records(${COLUMNS}) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const file = this.#db.query("INSERT INTO files(name, n, bytes, crc) VALUES(?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET n = excluded.n, bytes = excluded.bytes, crc = excluded.crc");
      for (const e of entries) {
        if ("name" in e) { file.run(e.name, e.n, e.bytes, crcOf([e.name, e.n], e.bytes)); continue; }
        const r = toRow(e.n, e.bytes, e.keys);
        record.run(r.n, r.id, r.type, r.scope, r.doc, r.device, r.dseq, r.bytes, rowCrc(r));
      }
    }).immediate();
    this.#settle(entries.at(-1)!.n);
  }

  /**
   * After a failed save the entries may be in the database all the same (written, but the flush failed).
   * Then the row with that number is the same entry. A named file counts as saved if this or a later version is there.
   */
  alreadySaved(entries: Entry[]): boolean[] {
    return entries.map((e) => {
      if ("name" in e) return (this.#db.query<{ n: number }, [string]>("SELECT n FROM files WHERE name = ?").get(e.name)?.n ?? -1) >= e.n;
      return this.#db.query<{ crc: number }, [number]>("SELECT crc FROM records WHERE n = ?").get(e.n)?.crc === rowCrc(toRow(e.n, e.bytes, e.keys));
    });
  }

  page(where: Where, after: number, upTo: number): Page {
    const tests = ["n > ?", "n <= ?"], values: SQLQueryBindings[] = [after, Math.min(upTo, this.#durable)];
    for (const k of ["id", "type", "scope", "doc", "device", "dseq"] as const) if (where[k] !== undefined) { tests.push(`${k} = ?`); values.push(where[k]!); }
    if (where.from !== undefined) { tests.push("dseq >= ?"); values.push(where.from); }
    if (where.to !== undefined) { tests.push("dseq <= ?"); values.push(where.to); }
    // Sizes first: 256 records can be 256 MB, and a page crosses to the other thread in one piece.
    const found = this.#db.query<{ n: number; size: number }, SQLQueryBindings[]>(`SELECT n, length(bytes) AS size FROM records WHERE ${tests.join(" AND ")} ORDER BY n LIMIT ${PAGE_ROWS}`).all(...values);
    const page: Page = { rows: [], bad: [], next: null };
    const get = this.#db.query<Row, [number]>(`SELECT ${COLUMNS} FROM records WHERE n = ?`);
    let bytes = 0;
    for (const { n, size } of found) {
      if ((bytes += size) > PAGE_BYTES && page.next !== null) return page;
      const r = get.get(n);
      if (r && intact(r)) page.rows.push(fromRow(r)); else page.bad.push(n);
      page.next = n;
    }
    if (found.length < PAGE_ROWS) page.next = null;
    return page;
  }

  file(name: string): Uint8Array | null {
    const f = this.#db.query<FileRow, [string]>("SELECT name, n, bytes, crc FROM files WHERE name = ?").get(name);
    if (!f) return null;
    if (!fileIntact(f)) throw new Error(`file ${name} changed on disk since the store was opened`);
    return f.bytes;
  }

  /**
   * Order matters: SQLite's own sync has already handed the rows to the drive, then the mark is written, then one flush.
   * F_FULLFSYNC empties the whole drive cache (documented by Apple, not observable here), so it covers rows and mark alike,
   * and the mark can never promise rows the disk lacks. Needs the whole folder on one volume.
   */
  #settle(last: number): void {
    const slot = new Uint8Array(SLOT_BYTES), view = new DataView(slot.buffer);
    view.setBigUint64(4, BigInt(last));
    view.setUint32(0, Bun.hash.crc32(slot.subarray(4)));
    if (writeSync(this.#mark, slot, 0, SLOT_BYTES, this.#slot * SLOT_APART) !== SLOT_BYTES) throw new Error(`could not write "${MARK}"`);
    this.#slot ^= 1;
    const rc = this.#flusher.flush(this.#mark);
    if (rc !== 0) throw new Error(`the drive refused to flush (${rc})`);
    this.#durable = last;
  }
  close(): void {
    this.#db.close();
    closeSync(this.#mark);
  }
}

/** The number promised so far and where to write next. last = null: no slot is readable. */
function readMark(dir: string): { last: number | null; slot: number } {
  const path = join(dir, MARK);
  const file = existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
  let last: number | null = null, slot = 0;
  for (const k of [0, 1]) {
    const s = file.subarray(k * SLOT_APART, k * SLOT_APART + SLOT_BYTES);
    if (s.length < SLOT_BYTES || Bun.hash.crc32(s.subarray(4)) !== s.readUInt32BE(0)) continue;
    const n = Number(s.readBigUInt64BE(4));
    if (last === null || n > last) { last = n; slot = 1 - k; } // the newer slot is never the one overwritten
  }
  return { last, slot };
}

/** Closes without SQLite's usual tidying: it leaves the files of a database alone when the name no longer leads to it. Tested in damage.test.ts. */
function closeUntouched(db: Database, live: string): void {
  renameSync(join(live, DB), join(live, CLOSING));
  try { db.close(); } finally { putBack(live); }
}
/** Also after a kill in the middle of the above. */
function putBack(live: string): void {
  if (existsSync(join(live, CLOSING)) && !existsSync(join(live, DB))) renameSync(join(live, CLOSING), join(live, DB));
}

/** Moves a damaged store out of the way in one step and returns where it is. Deletes nothing. The next open starts empty. */
export function setAside(dir: string): string {
  const damage = (() => { try { new Engine(dir).close(); return null; } catch (e) { return e; } })();
  if (!damage) throw new Error("this store is not damaged");
  if (!(damage instanceof StoreDamagedError)) throw damage;
  mkdirSync(join(dir, ASIDE), { recursive: true, mode: 0o700 });
  let k = 1;
  while (existsSync(join(dir, ASIDE, String(k)))) k++;
  const to = join(dir, ASIDE, String(k));
  renameSync(join(dir, LIVE), to);
  syncPath(join(dir, ASIDE));
  syncPath(dir);
  return to;
}

/** Reads what can still be read from a damaged store, before or after setAside. Leaves the files as they are. */
export class Salvage {
  #db: Database | null = null;
  #top = 0;
  constructor(private folder: string) {
    putBack(folder);
    this.#top = readMark(folder).last ?? 0;
    if (!existsSync(join(folder, DB)) || statSync(join(folder, DB)).size === 0) return;
    const db = this.#db = new Database(join(folder, DB), { readwrite: true });
    try {
      db.run("PRAGMA locking_mode = EXCLUSIVE");
      this.#top = Math.max(this.#top, db.query<{ n: number | null }, []>("SELECT max(n) AS n FROM records").get()?.n ?? 0);
    } catch (e) {
      if (codeOf(e).startsWith("SQLITE_BUSY")) { this.close(); throw new StoreInUseError(`${folder} is open in another process`); }
    }
  }
  /** One row at a time, by number: a bad page then costs only its own rows. `bad` can include numbers that were named files. */
  page(after: number): Page {
    const page: Page = { rows: [], bad: [], next: null };
    for (let n = after + 1, bytes = 0; n <= this.#top; n++) {
      let r: Row | null = null;
      try { r = this.#db?.query<Row, [number]>(`SELECT ${COLUMNS} FROM records WHERE n = ?`).get(n) ?? null; } catch {}
      if (r && intact(r)) { page.rows.push(fromRow(r)); bytes += r.bytes.length; } else page.bad.push(n);
      if (bytes >= PAGE_BYTES || page.rows.length + page.bad.length >= PAGE_ROWS) { page.next = n; break; }
    }
    return page;
  }
  /** A named file, if it is still as it was written. */
  file(name: string): Uint8Array | null {
    try { const f = this.#db?.query<FileRow, [string]>("SELECT name, n, bytes, crc FROM files WHERE name = ?").get(name); return f && fileIntact(f) ? f.bytes : null; } catch { return null; }
  }
  close(): void { if (this.#db) closeUntouched(this.#db, this.folder); this.#db = null; }
}

const codeOf = (e: unknown): string => String((e as { code?: string } | null)?.code ?? "");
function syncPath(path: string): void {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}
