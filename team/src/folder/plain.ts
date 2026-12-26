// The shared folder as an ordinary folder of this computer. The person's own program (Google Drive for desktop, OneDrive, Dropbox) or a network share
// keeps it in step with the others; this side never knows when, or whether that program runs at all.
import { constants, watch } from "node:fs";
import { lstat, mkdir, open, readdir, rename, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { SharedEntry, SharedStorage } from "../contract.ts";
import { systemFlusher, type Flusher } from "../store/flush.ts";
import { LONGEST_FOLDER, parseName } from "./names.ts";
import { NameTaken, TryLater, type ReadsStart } from "./types.ts";

/** The folder is not there: the drive is not connected, the sync program is not started, or it was moved. Not the same as an empty folder. */
export class FolderAway extends Error { override name = "FolderAway"; constructor(readonly root: string) { super(`the shared folder is not there: ${root}`); } }
export class PathTooLong extends Error { override name = "PathTooLong"; }
const OPENING = 4;
/** Whoever can write in the folder can put a link under a name of ours. It is never followed (Windows has no such flag; there `lstat` has to do). */
const NO_LINK = constants.O_NOFOLLOW ?? 0, READ = constants.O_RDONLY | NO_LINK, CHANGE = constants.O_RDWR | NO_LINK;
const TAKEN = new Set(["EEXIST", "EISDIR", "ELOOP", "ENOTEMPTY"]), code = (e: unknown): string | undefined => (e as { code?: string }).code;
const none = (e: unknown): null => { if (code(e) === "ENOENT") return null; throw e; };

export class PlainFolder implements SharedStorage, ReadsStart {
  /** Files being opened. One that is "online only" is fetched by the sync program first; that can take long and is never asked for twice. */
  readonly #opening = new Map<string, Promise<{ bytes: Uint8Array; version: string } | null>>();
  /** `aside`: a folder of LiOS outside the shared one, for files that are not finished, so no sync program ever sees them. */
  constructor(readonly root: string, readonly aside: string, readonly flusher: Flusher = systemFlusher()) {
    if (root.length > LONGEST_FOLDER) throw new PathTooLong(`the folder's path has ${root.length} characters, at most ${LONGEST_FOLDER} work everywhere`);
  }
  async #there(): Promise<void> { if (!(await stat(this.root).catch(() => null))?.isDirectory()) throw new FolderAway(this.root); }
  async #entry(path: string): Promise<SharedEntry | null> {
    const st = await lstat(join(this.root, path)).catch(none);
    return st?.isFile() ? { path, size: st.size, version: `${st.size}-${Math.round(st.mtimeMs * 1000)}` } : null;
  }
  async list(prefix: string): Promise<SharedEntry[]> {
    await this.#there();
    const names = (await readdir(this.root)).filter((n) => n.startsWith(prefix) && parseName(n)), out: SharedEntry[] = [];
    for (let i = 0; i < names.length; i += 64) for (const e of await Promise.all(names.slice(i, i + 64).map((n) => this.#entry(n)))) if (e) out.push(e);
    return out;
  }
  read(path: string, most = Infinity): Promise<{ bytes: Uint8Array; version: string } | null> {
    const key = `${most} ${path}`, now = this.#opening.get(key);
    if (now) return now;
    if (this.#opening.size >= OPENING) return Promise.reject(new TryLater(5000));
    const p = (async () => { await this.#there(); const e = await this.#entry(path), bytes = e && e.size <= most ? await this.#bytes(path, most) : null; return bytes && { bytes, version: e!.version }; })();
    this.#opening.set(key, p);
    p.catch(() => {}).finally(() => this.#opening.delete(key));
    return p;
  }
  /** null: not there, no plain file, or longer than that, also if it grows while it is read. */
  async #bytes(path: string, most: number): Promise<Uint8Array | null> {
    const f = await open(join(this.root, path), READ).catch((e) => (code(e) === "ELOOP" ? null : none(e))); if (!f) return null;
    try {
      const st = await f.stat(); if (!st.isFile() || st.size > most) return null;
      const b = new Uint8Array(st.size + 1); let n = 0;
      for (;;) { const { bytesRead } = await f.read(b, n, b.length - n, n); n += bytesRead; if (!bytesRead) return b.subarray(0, n); if (n > st.size) return null; }
    } finally { await f.close(); }
  }
  async start(path: string, bytes: number): Promise<Uint8Array | null> {
    const f = await open(join(this.root, path), READ).catch((e) => (code(e) === "ELOOP" ? null : none(e)));
    if (!f) return null;
    try { const b = new Uint8Array(bytes); return b.subarray(0, (await f.read(b, 0, bytes, 0)).bytesRead); } finally { await f.close(); }
  }
  /**
   * Written aside, flushed, then moved in: the sync program meets a finished file. Where that is another disk (a network share, Google's own drive letter),
   * moving is not possible; then it is written in place, and whoever sees half of it refuses it. A half file of exactly these bytes is finished, any other content stays,
   * and so does whatever is no plain file: a folder or a link under that name, which anybody can make who can write here.
   */
  async save(path: string, bytes: Uint8Array): Promise<{ version: string }> {
    if (parseName(path)?.path !== path) throw new RangeError(`not a name of ours: ${path}`);
    await this.#there();
    const to = join(this.root, path);
    if (await lstat(to).catch(none)) {
      const old = await this.#bytes(path, bytes.length);
      if (!old || !halfOf(old, bytes)) throw new NameTaken(path);
      if (old.length !== bytes.length || Buffer.compare(old, bytes)) await this.#write(to, bytes, CHANGE);
    } else {
      await mkdir(this.aside, { recursive: true });
      const tmp = join(this.aside, path);
      await this.#write(tmp, bytes, "w");
      try { await rename(tmp, to); } catch (e) {
        await unlink(tmp).catch(() => {});
        if (code(e) === "ENOENT" || code(e) === "ENOSPC") throw e;
        try { await this.#write(to, bytes, "wx"); } catch (x) { throw TAKEN.has(code(x) ?? "") ? new NameTaken(path) : x; } // "wx" follows no link
      }
    }
    return { version: (await this.#entry(path))!.version };
  }
  async #write(path: string, bytes: Uint8Array, flag: "w" | "wx" | number): Promise<void> {
    const f = await open(path, flag, 0o600);
    try { await f.writeFile(bytes); if (this.flusher.flush(f.fd) !== 0) throw new Error("the disk did not confirm"); } finally { await f.close(); }
  }
  /** Quick when it works. Many of these programs and most network shares tell little, so the list is read as well. */
  notice(prefix: string, cb: (e: SharedEntry) => void): () => void {
    try {
      const w = watch(this.root, (_, name) => { if (name && name.startsWith(prefix) && parseName(name)) void this.#entry(name).then((e) => e && cb(e), () => {}); });
      w.on("error", () => w.close());
      return () => w.close();
    } catch { return () => {}; }
  }
  /** There are no locks between computers in such a folder, and a lock file would itself become a conflict copy. Nothing here needs one. */
  async lock(): Promise<null> { return null; }
}
/** The start of `whole`, then nothing or zeros. */
export function halfOf(b: Uint8Array, whole: Uint8Array): boolean {
  if (b.length > whole.length) return false;
  let i = 0;
  while (i < b.length && b[i] === whole[i]) i++;
  for (; i < b.length; i++) if (b[i] !== 0) return false;
  return true;
}
