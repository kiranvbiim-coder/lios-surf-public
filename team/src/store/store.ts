// LocalStore (CONTRACT 8.1). This side never touches the disk: a worker owns SQLite and does everything that can block.
// Entries stay here until the worker says they are on the disk, so a full disk or a dead worker loses none of them.
import { resolve } from "node:path";
import { GROUP_COMMIT_MAX_MS, MAX_RECORD_BYTES, type LocalStore } from "../contract.ts";
import type { Durability } from "./flush.ts";
import {
  isDiskFull, StoreFailedError, StoreInUseError, unpack,
  type Answer, type Call, type Entry, type Opened, type Ops, type RecordKeys, type StoredRecord, type Where,
} from "./types.ts";

/** An unasked commit starts this long after the first append, which leaves the rest of the second for the disk. */
const GROUP_COMMIT_START_MS = GROUP_COMMIT_MAX_MS / 2;
/** One save message holds at most this much, so a large import does not hold up this thread or the worker in one piece. */
const SAVE_BYTES = 4 * 1024 * 1024, SAVE_ENTRIES = 2000;

export interface StoreOptions {
  /** Told when commits are weaker than "full" here, when saving fails and nobody is waiting for it, and when a record changed on disk. Default: console.warn. */
  report?: (text: string) => void;
  /** The worker script, if it is not beside this file (a bundled app). It must call serve(). */
  worker?: string | URL;
}

class StoreWorker {
  #worker: Bun.Worker;
  #calls = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  #id = 0;
  #gone: Error | null = null;
  constructor(script: string | URL | undefined, onGone: (e: Error) => void = () => {}) {
    this.#worker = new Worker(script ?? new URL("./worker.ts", import.meta.url)) as unknown as Bun.Worker;
    this.#worker.unref();
    let why = "";
    const gone = () => {
      if (this.#gone) return;
      const e = this.#gone = new Error(`the store's worker stopped${why ? `: ${why}` : ""}`);
      this.#drop(e);
      onGone(e);
    };
    this.#worker.onmessage = (event: unknown) => {
      const { data } = event as { data: Answer };
      const c = this.#calls.get(data.id);
      if (!c) return;
      this.#calls.delete(data.id);
      if (!this.#calls.size) this.#worker.unref();
      if ("error" in data) c.reject(unpack(data.error)); else c.resolve(data.result);
    };
    this.#worker.onerror = (e) => { why = e.message.split("\n")[0]!; }; // "close" follows, once the database is released
    this.#worker.addEventListener("close", gone);
  }
  /** The process stays alive while a call is open, and only then. */
  call<K extends keyof Ops>(op: K, ...args: Parameters<Ops[K]>): Promise<ReturnType<Ops[K]>> {
    if (this.#gone) return Promise.reject(this.#gone);
    return new Promise((resolve, reject) => {
      if (!this.#calls.size) this.#worker.ref();
      this.#calls.set(++this.#id, { resolve: resolve as (v: unknown) => void, reject });
      this.#worker.postMessage({ id: this.#id, op, args } satisfies Call);
    });
  }
  async end(): Promise<void> {
    await this.call("close").catch(() => {});
    this.#gone ??= new Error("the store is closed");
    this.#drop(this.#gone);
    this.#worker.terminate();
  }
  #drop(e: Error): void {
    const calls = [...this.#calls.values()];
    this.#calls.clear();
    for (const c of calls) c.reject(e);
  }
}

const OPEN_TRIES = 6;
const openHere = new Set<string>();

export async function openStore(folder: string, opts: StoreOptions = {}): Promise<SqliteStore> {
  const dir = resolve(folder);
  if (openHere.has(dir)) throw new StoreInUseError(`${dir} is already open in this process`);
  openHere.add(dir);
  let store: SqliteStore | null = null;
  const worker = new StoreWorker(opts.worker, (e) => store?.workerGone(e));
  try {
    let opened: Opened | null = null;
    // Two programs that start together can each hold half of SQLite's lock and both be refused. So ask again, after a random pause.
    for (let tries = 1; !opened; tries++) {
      try {
        opened = await worker.call("open", dir);
      } catch (e) {
        if (!(e instanceof StoreInUseError) || tries === OPEN_TRIES) throw e;
        await Bun.sleep(20 + Math.random() * 80);
      }
    }
    return store = new SqliteStore(worker, opened, opts.report ?? console.warn, () => openHere.delete(dir));
  } catch (e) {
    await worker.end();
    openHere.delete(dir);
    throw e;
  }
}

/** After a StoreDamagedError and the user's yes: moves the damaged files aside (deletes nothing) and returns their folder. The next open starts empty. */
export async function setAsideDamagedStore(folder: string, script?: string | URL): Promise<string> {
  const dir = resolve(folder);
  if (openHere.has(dir)) throw new StoreInUseError(`${dir} is open in this process`);
  const worker = new StoreWorker(script);
  try { return await worker.call("setAside", dir); } finally { await worker.end(); }
}

/** Every record of a damaged store (`folder` of the error, or what setAsideDamagedStore returned) that still matches its checksum. `unreadable` gets the other numbers. */
export async function* readDamagedStore(folder: string, unreadable: (n: number) => void = () => {}, script?: string | URL): AsyncGenerator<StoredRecord> {
  const worker = new StoreWorker(script);
  try {
    for (let after: number | null = 0; after !== null;) {
      const page: Awaited<ReturnType<Ops["salvage"]>> = await worker.call("salvage", resolve(folder), after);
      page.bad.forEach(unreadable);
      yield* page.rows;
      after = page.next;
    }
  } finally {
    await worker.end();
  }
}

/** A named file of a damaged store, or null if it is not there or no longer right. */
export async function readDamagedFile(folder: string, name: string, script?: string | URL): Promise<Uint8Array | null> {
  const worker = new StoreWorker(script);
  try { return await worker.call("salvageFile", resolve(folder), name); } finally { await worker.end(); }
}

export class SqliteStore implements LocalStore {
  readonly durability: Durability;
  #next: number; // one number line for records and named files
  #durable: number;
  #pending: Entry[] = [];
  #sending: Entry[] = [];
  #waiting: { upTo: number; resolve: () => void; reject: (e: Error) => void }[] = [];
  #due = false; // send what is pending as soon as the worker is free
  #timer: Timer | null = null;
  #soon: Timer | null | ReturnType<typeof setImmediate> = null;
  #failed: StoreFailedError | null = null;
  #closing: Promise<void> | null = null;

  /** Use openStore(). */
  constructor(private worker: StoreWorker, opened: Opened, private report: (text: string) => void, private released: () => void) {
    this.durability = opened.durability;
    this.#next = opened.last + 1;
    this.#durable = opened.last;
    if (opened.readOnly) {
      this.#failed = new StoreFailedError(opened.readOnly.why, opened.readOnly.diskFull, []);
      report(`store: opened for reading only: ${opened.readOnly.why}`);
    }
    if (this.durability === "barrier") report("store: this computer cannot flush the drive's cache; the newest commits can be lost in a power cut");
  }

  /** Set once saving has failed (or the store could only be opened for reading). Carries the unsaved entries. */
  get failed(): StoreFailedError | null { return this.#failed; }

  // ---- LocalStore ----
  append(rec: Uint8Array, keys: RecordKeys = {}): void {
    if (rec.length === 0 || rec.length > MAX_RECORD_BYTES) throw new Error(`a record is 1 to ${MAX_RECORD_BYTES} bytes, not ${rec.length}`);
    // Refused here, one by one: inside a commit a bad key would fail everybody's entries.
    for (const k of [keys.id, keys.type, keys.scope, keys.doc, keys.device]) if (k !== undefined) checkName(k);
    if (keys.dseq !== undefined && !Number.isSafeInteger(keys.dseq)) throw new Error(`dseq must be a whole number, not ${keys.dseq}`);
    this.#add({ n: this.#next, bytes: rec.slice(), keys: { ...keys } });
  }
  /** Resolves when everything appended before this call is on the disk. Calls made close together share one flush. */
  commit(): Promise<void> {
    if (this.#failed) return Promise.reject(this.#failed);
    const upTo = this.#next - 1;
    if (upTo <= this.#durable) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.#waiting.push({ upTo, resolve, reject });
      this.#due = true;
      this.#soon ??= setImmediate(() => { this.#soon = null; this.#send(); });
    });
  }
  async *readAll(): AsyncGenerator<Uint8Array> {
    for await (const r of this.readRecords()) yield r.bytes;
  }
  async writeAtomic(name: string, bytes: Uint8Array): Promise<void> {
    checkName(name);
    this.#add({ n: this.#next, bytes: bytes.slice(), name });
    await this.commit();
  }
  async readFile(name: string): Promise<Uint8Array | null> {
    this.#mustBeOpen();
    return this.worker.call("file", name);
  }
  /** Commits what is left. Rejects if that failed; the store is released either way. */
  close(): Promise<void> {
    return this.#closing ??= (async () => {
      await null; // #closing is set before anything else runs, so no append can slip in
      try {
        await this.commit();
      } finally {
        await this.worker.end();
        this.released();
      }
    })();
  }

  // ---- beyond LocalStore ----
  /** Commits first, then gives every committed record in append order. Good ones all come; if any changed on disk, it ends with an error naming them. */
  async *readRecords(where: Where = {}): AsyncGenerator<StoredRecord> {
    this.#mustBeOpen();
    await this.commit().catch(() => {}); // a failed store can still be read
    const bad: number[] = [];
    yield* this.#read(where, bad);
    if (bad.length) throw new Error(`records ${bad.slice(0, 20).join(", ")} changed on disk since the store was opened; all others were read`);
  }
  /** Committed records only. One that changed on disk since the open is reported and left out. */
  async find(where: Where): Promise<StoredRecord[]> {
    const bad: number[] = [], out: StoredRecord[] = [];
    for await (const r of this.#read(where, bad)) out.push(r);
    if (bad.length) this.report(`store: records ${bad.slice(0, 20).join(", ")} changed on disk since the store was opened`);
    return out;
  }
  /** For the `unsaved` entries of an earlier failure, on the reopened store: saves those that did not get there after all, in their order. */
  async saveAgain(unsaved: Entry[]): Promise<void> {
    this.#mustBeOpen();
    if (this.#failed) throw this.#failed;
    const there = await this.worker.call("alreadySaved", unsaved);
    unsaved.forEach((e, i) => { if (!there[i]) this.#add({ ...e, n: this.#next }); });
    await this.commit();
  }
  /** Called by the worker's owner. */
  workerGone(e: Error): void { if (!this.#failed) this.#fail(e); }

  // ---- inside ----
  async *#read(where: Where, bad: number[]): AsyncGenerator<StoredRecord> {
    const end = this.#durable;
    for (let after: number | null = 0; after !== null;) {
      this.#mustBeOpen();
      const page: Awaited<ReturnType<Ops["page"]>> = await this.worker.call("page", where, after, end);
      bad.push(...page.bad);
      yield* page.rows;
      after = page.next;
    }
  }
  #mustBeOpen(): void { if (this.#closing) throw new Error("the store is closed"); }
  #add(e: Entry): void {
    this.#mustBeOpen();
    if (this.#failed) throw this.#failed;
    this.#pending.push(e);
    this.#next++;
    // Not unref'd: a process that ends by itself first saves what it holds.
    this.#timer ??= setTimeout(() => { this.#timer = null; this.#due = true; this.#send(); }, GROUP_COMMIT_START_MS);
  }
  /** One save at a time: what comes meanwhile goes together in the next one. */
  #send(): void {
    if (!this.#due || this.#sending.length || !this.#pending.length || this.#failed) return;
    let count = 0, bytes = 0;
    while (count < this.#pending.length && count < SAVE_ENTRIES && bytes < SAVE_BYTES) bytes += this.#pending[count++]!.bytes.length;
    const batch = this.#sending = this.#pending.splice(0, count);
    if (!this.#pending.length) {
      this.#due = false;
      if (this.#timer) { clearTimeout(this.#timer); this.#timer = null; }
    }
    this.worker.call("save", batch).then(() => {
      this.#durable = batch.at(-1)!.n;
      this.#sending = [];
      const ready = this.#waiting.filter((w) => w.upTo <= this.#durable);
      this.#waiting = this.#waiting.filter((w) => w.upTo > this.#durable);
      for (const w of ready) w.resolve();
      this.#send();
    }, (e) => { if (!this.#failed) this.#fail(e); });
  }
  #fail(e: Error & { code?: string }): void {
    const failed = this.#failed = new StoreFailedError(e.message, isDiskFull(e), [...this.#sending, ...this.#pending]);
    this.#sending = []; this.#pending = [];
    if (this.#timer) { clearTimeout(this.#timer); this.#timer = null; }
    const waiting = this.#waiting;
    this.#waiting = [];
    if (!waiting.length) this.report(`store: ${failed.message}`);
    for (const w of waiting) w.reject(failed);
  }
}

/** Plain ASCII: other text can come back from the database changed (a lone surrogate does), which would look like damage. */
function checkName(s: string): void { if (!/^[\x20-\x7e]{1,200}$/.test(s)) throw new Error("keys and file names are 1 to 200 plain ASCII characters"); }
