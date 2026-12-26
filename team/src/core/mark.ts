// How a computer notices at its start that its disk came back from an old copy, or was copied to another machine (CONTRACT 5.4).
// The host keeps a small mark beside the device keys, where no backup takes it: a word that changes at every start, at every end and once an
// hour, and what this computer had signed. The same word lies on the disk; an old copy of the disk still has an old one.
import type { AnyRecord, B64, DeviceId, Rid } from "../contract.ts";
import { b64e, tag } from "../codec.ts";
import { randomId, sha256 } from "./records.ts";

/** Beside the keys. `own`: the last control records signed here, noted before they are sent; `head`: the last order that others are known to have. */
/**
 * `end`: the last order here that numbers more than words, noted before anybody is sent it: every order names the one before it and what it numbers, so this one id proves all of them. It may be
 * older than the last one (the place for the keys was locked, or two came within a second). `term`: the highest one known here.
 * `out`: the last computers that are out, so that an old disk takes none of them for one of the team; `names`: who else is in, for the question on the screen. `open`: lost times that nobody has given back yet.
 * `sure`: nobody has come or gone since this mark was written, as far as it was possible to write it: without it a later removal may be missing here, so nobody who came after a backup is let in again before the person was asked.
 */
export interface Mark { word: B64; own: Rid[]; /** those of `own` that belong to a private conversation */ apart?: Rid[]; head: Rid | null; end?: Rid; term?: number; out?: DeviceId[]; names?: string[]; open?: Lost[]; sure?: true; machine?: { salt: B64; hash: B64 } }
/** Where the rows of words of these keys ended, by scope, before she went on: from there on two words may stand at one place. */
export interface Rows { device: DeviceId; ends: Record<string, number> }
/** What the mark said when its person, alone, went on without it (5.4). It ends when all of it is here again, or when they give it up. */
export interface Lost { own: Rid[]; apart?: Rid[]; /** none: a mark from before `end` */ end?: Rid; names?: string[]; /** see Mark */ sure?: true }
export const LOST_MAX = 20, OUT_MAX = 50, NAMES_MAX = 20;
/** On the disk. `next` is written first, then the mark, then `now`: whatever crash comes between, one of the two is the mark's word. `now` is empty until the first mark is known to be saved. `decided`: the question of this very mark is answered; `stays`: the computer this one was copied from goes on. */
export interface StartWord { now: B64; next?: B64; decided?: B64; stays?: boolean; damaged?: boolean; /** decided: on without what nobody could give back, and that is not done yet */ over?: boolean; /** and it is done: a term of its own has begun */ holes?: boolean }
/** The disk was damaged, and what was still right of it is in a new store: an old disk, with holes (src/app/place.ts). No mark has this word. */
export const DAMAGED: StartWord = { now: "damaged", damaged: true };
/** Everything these records name and nobody has here. A backup ends somewhere; a damaged disk also has holes in the middle, which no mark knows of. */
export function holes(team: Rid, all: Iterable<{ rec: AnyRecord }>, has: (id: Rid) => boolean): Rid[] {
  const out = new Set<Rid>(), name = (id: Rid) => { if (id !== team && !has(id)) out.add(id); };
  for (const { rec: r } of all) {
    if (r.type === "team_genesis") continue;
    if (r.type === "order") { name(r.prev); for (const i of r.items) if (i.scope === "team") name(i.id); continue; } // of private chats of others only the number is here
    name(r.last); if (r.type === "change") name(r.dprev);
  }
  if (!has(team)) out.add(team);
  return [...out];
}
export type Found = "same" | "put back" | "other machine";
/** Why `goOn` does nothing now. NOBODY: no one of the team has been heard. OTHERS: somebody is known to have the last numbers, and has not given them back. */
/** The place for the keys did not take that somebody is put out. Asked for once more, it is done all the same. */
export class NotNoted extends Error { readonly code = "NOT_NOTED"; constructor() { super("not noted beside the keys"); this.name = "NotNoted"; } }
export type NotYet = "NOT_HELD" | "OTHER_MACHINE" | "NOBODY" | "OTHERS";
export const OWN_MAX = 50, HOUR = 3_600_000, /** and this often while orders are signed */ BUSY = 300_000;

const hash = (salt: B64, machine: string): B64 => b64e(sha256(tag("machine"), new TextEncoder().encode(`${salt} ${machine}`)));
export const machineMark = (machine: string): Mark["machine"] => { const salt = randomId(); return { salt, hash: hash(salt, machine) }; };
/** Is this the machine of this mark? Without a number of the machine nobody can say, so yes. */
export const isHere = (mark: Mark | undefined, machine: string | undefined): boolean => !mark?.machine || machine === undefined || hash(mark.machine.salt, machine) === mark.machine.hash;
/** `machine`: something that belongs to this machine alone and does not move with its disk. Never sent, never kept as it is. */
export function found(mark: Mark | undefined, disk: StartWord | null, machine: string | undefined, has: (id: Rid) => boolean): Found {
  if (!isHere(mark, machine)) return "other machine";
  if (!mark) return disk?.now ? "put back" : "same"; // none yet
  return disk && (mark.word === disk.now || mark.word === disk.next) && missing(mark, has).length === 0 ? "same" : "put back";
}
/** What was signed or known here and is not on this disk. */
export const missing = (mark: Mark | undefined, has: (id: Rid) => boolean): Rid[] => (mark ? [...new Set([...mark.own, ...(mark.head ? [mark.head] : []), ...(mark.end ? [mark.end] : [])])].filter((id) => !has(id)) : []);
