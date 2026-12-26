// What both sides of the store share: the thread that uses it and the worker that owns SQLite.
import type { Durability } from "./flush.ts";

/** Lookup columns. The caller knows them; the store only keeps them. */
export interface RecordKeys { id?: string; type?: string; scope?: string; doc?: string; device?: string; dseq?: number }
export interface StoredRecord extends RecordKeys { n: number; bytes: Uint8Array }
export interface Where extends RecordKeys { /** dseq from and to, both included */ from?: number; to?: number }
/** One thing to save. `n` is its place in the store; it lets a later saveAgain() see whether it got there after all. */
export type Entry = { n: number; bytes: Uint8Array; keys: RecordKeys } | { n: number; bytes: Uint8Array; name: string };

/** Another process (or another open store here) holds this folder. */
export class StoreInUseError extends Error { override name = "StoreInUseError"; }

/** A newer LiOS wrote this store. Nothing in it was touched. */
export class StoreNewerError extends Error { override name = "StoreNewerError"; }

/** The store lost or changed something it had promised. Its files are left exactly as found, in `folder`. */
export class StoreDamagedError extends Error {
  override name = "StoreDamagedError";
  constructor(readonly reason: string, readonly missing: number, readonly folder: string) {
    super(`store is damaged: ${reason}. ${missing} committed entries missing. Files left as found in ${folder}`);
  }
}

/** Saving failed. The store takes nothing more, but still reads. `unsaved` holds every entry not known to be saved: reopen, then saveAgain(unsaved). */
export class StoreFailedError extends Error {
  override name = "StoreFailedError";
  constructor(why: string, readonly diskFull: boolean, readonly unsaved: Entry[]) { super(`not saved: ${why}`); }
}

export interface Opened { last: number; durability: Durability; /** Set when the store can be read but not written. */ readOnly?: { why: string; diskFull: boolean } }
export interface Page { rows: StoredRecord[]; bad: number[]; /** Continue after this; null = the end. */ next: number | null }

/** The calls the worker answers, one at a time and in order. */
export interface Ops {
  open(dir: string): Opened;
  save(entries: Entry[]): void;
  alreadySaved(entries: Entry[]): boolean[];
  page(where: Where, after: number, upTo: number): Page;
  file(name: string): Uint8Array | null;
  close(): void;
  setAside(dir: string): string;
  salvage(folder: string, after: number): Page;
  salvageFile(folder: string, name: string): Uint8Array | null;
}
export interface Call { id: number; op: keyof Ops; args: unknown[] }
export interface PackedError { name: string; message: string; code?: string; damaged?: [string, number, string] }
export type Answer = { id: number; result: unknown } | { id: number; error: PackedError };

/** Errors lose their class on the way between threads. */
export function pack(e: unknown): PackedError {
  const { name, message, code } = e as Error & { code?: string };
  return { name, message, code, damaged: e instanceof StoreDamagedError ? [e.reason, e.missing, e.folder] : undefined };
}
export function unpack(p: PackedError): Error & { code?: string } {
  if (p.damaged) return new StoreDamagedError(...p.damaged);
  if (p.name === "StoreInUseError") return new StoreInUseError(p.message);
  if (p.name === "StoreNewerError") return new StoreNewerError(p.message);
  if (p.name === "StoreFailedError") return new StoreFailedError(p.message.replace(/^not saved: /, ""), true, []); // from opening: no room for the copy
  return Object.assign(new Error(p.message), { code: p.code });
}
export const isDiskFull = (e: { code?: string }): boolean => e.code === "SQLITE_FULL" || e.code === "ENOSPC" || e.code === "EDQUOT";
