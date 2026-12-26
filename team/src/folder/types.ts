// What the shared folder asks of the rest of the engine. All of it is passed in, so nothing here depends on how core is built.
import type { DeviceId, Rid, ScopeId } from "../contract.ts";

/** A key and its name (CONTRACT 2: `kid`). */
export interface Key { kid: string; key: Uint8Array }
export interface BoxPair { pub: string; secret: Uint8Array }
export interface Computer { device: DeviceId; box_pub: string }

/** A record on this computer's disk. `n` = its place in the order it was saved; `mine` = this computer signed it. */
export interface Saved { n: number; id: Rid; scope: ScopeId; mine: boolean; bytes: Uint8Array; /** Computers that may not read this scope any more, or not yet, and are told this one record of it all the same: that they are out. */ tell?: Computer[] }
/** new: it is on this disk now. had: it was there before. waiting: something it needs is not here yet. refused: it will never count.
 * left: not kept, and nothing waits for it; its file is opened again only when `numbered` names it. */
export type Fate = "new" | "had" | "waiting" | "refused" | "left";

/**
 * While this computer waits between two sides of a dispute about who owns the team. Then nothing newer than the parting goes into the folder, no name and no
 * size either; and `everyone`, `carriers` and `readers` are only those who are in on both sides, `team` a key from before (CONTRACT 6.3).
 */
export interface Between { /** Was this record there before the two parted? */ before(id: Rid): boolean; key(kid: string): boolean }

export interface FolderRecords {
  /** null or missing: this computer does not wait. */
  between?(): Between | null;
  /** Names this very store. Another name means the places `n` start again. */
  readonly store: string;
  after(n: number, most: number): Promise<Saved[]>;
  get(ids: Rid[]): Promise<Saved[]>;
  /** Unchecked bytes (CONTRACT 8.1), one answer for each. "new" only after the commit returned. */
  take(list: Uint8Array[]): Promise<Fate[]>;
  /** Records that others count and that are not on this disk. */
  numbered?(): Rid[];
  /** This disk was put back to an earlier day: records this computer wrote may be missing here. */
  putBack?(): boolean;
  /** Nobody else gets this one from here as long as it stands so: it stays on the list. */
  holdBack?(id: Rid): boolean;
  /** Private scopes of which this computer has something. */
  apart?(): ScopeId[];
  /** What this computer has, for those who may know (the `have` of CONTRACT 10). Nothing here looks inside. */
  note?(scope: ScopeId): Uint8Array | null;
  /** `at`: when it said so, by its own clock. */
  heard?(from: DeviceId, note: Uint8Array, at: number): void;
}

export interface FolderKeys {
  device(): DeviceId;
  sign_pub(): string;
  sign(data: Uint8Array): string;
  /** Everything sealed to one of these is for this computer: its own keys, earlier ones, and a recovery key while it is in use. */
  boxes(): BoxPair[];
  /** The team key to write with. null: a new one has to be made first. */
  team(): Key | null;
  teamKeys(): Key[];
  /** Of these, those older than the one of `team`. Only they are locked under it: whoever can still open a file may have been taken out since, and must not find a newer one in it. */
  older(): Key[];
  /** Every present computer of the team and every recovery key, by `box_pub`. */
  everyone(): string[];
  /** Keys held of private scopes; `now` = the one to write with. */
  scopes(): { scope: ScopeId; now: boolean; key: Key }[];
  /** A computer of the team now, one that was, or a name nobody knows. The last two are read later and only so many at a time. */
  known(device: DeviceId): "here" | "was" | "unknown";
  /** Whose computer it is, for what is said on the screen. */
  person?(device: DeviceId): string | null;
  /** Who carries private records without reading them: the main computer and the standby. */
  carriers(): Computer[];
  /** Whoever is in that scope, for the case that its key is not held here. */
  readers(scope: ScopeId): Computer[];
}

export interface Clock { now(): number; /** `off` ends it early, without an answer. */ sleep(ms: number, off?: AbortSignal): Promise<void> }
export const systemClock: Clock = { now: Date.now, sleep: (ms, off) => new Promise((r) => { const t = setTimeout(r, ms); off?.addEventListener("abort", () => clearTimeout(t)); }) };
/** What this side asks of a storage beyond the contract. `read`: never more than `most` bytes; a longer file is not the one that was asked for (null). `start`: only the start of a file, so that junk costs little. */
export interface ReadsStart { read(path: string, most?: number): Promise<{ bytes: Uint8Array; version: string } | null>; start?(path: string, bytes: number): Promise<Uint8Array | null> }

/** The storage is busy. Asking again before `waitMs` is over only makes it longer. */
export class TryLater extends Error { override name = "TryLater"; constructor(readonly waitMs = 0) { super(`busy, try again in ${waitMs} ms`); } }
/** There is a file with this name and other content. Nothing was changed. */
export class NameTaken extends Error { override name = "NameTaken"; constructor(path: string) { super(`${path} is there already`); } }
