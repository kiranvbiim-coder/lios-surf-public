// Files that stay damaged, half or missing. Who has waited too long says so in its next file. Whoever holds the records writes them again under a new name
// and says that too; then nobody waits for the damaged file any more. What others say here is believed only as far as it can do no harm: a report makes
// someone write (so many a day), "written again" ends the waiting of the one who asked, and nobody keeps from writing because another claims to have done it.
import type { DeviceId } from "../contract.ts";
import type { Head } from "./format.ts";
import { fileName, parseName } from "./names.ts";
import { name32, raw, type FolderState, type Row } from "./state.ts";
import type { FolderKeys, FolderRecords } from "./types.ts";

/** damaged_file: `asked` is asked to write it again; null: its writer is out or has it no more, so everyone who has it is asked. lost_file: nobody who uses this folder has it. */
export interface Damaged { kind: "damaged_file" | "lost_file"; /** person who wrote it */ from: string | null; asked: string | null; path: string; since: number }
type Limits = { grace: number; badAfter: number; asksPerDay: number };
type Files = Record<DeviceId, number[]>;
const DAY = 24 * 3_600_000, MOST = 1000, SAID = 200;
const files = (paths: string[]): Files | undefined => { if (!paths.length) return undefined; const f: Files = {}; for (const p of paths) { const n = parseName(p); if (n) (f[n.device] ??= []).push(n.from); } return f; };
/** What is no name of a file is left out, before anything of it is kept. */
function paths(f: Files = {}): string[] { const out: string[] = []; for (const [d, ks] of Object.entries(f)) for (const k of ks) { const p = fileName(d, k); if (out.length < MOST && parseName(p)?.path === p) out.push(p); } return out; }

export class Damage {
  constructor(readonly s: FolderState, readonly keys: FolderKeys, readonly limits: Limits) {}

  // ---- the one who waits ----
  /** `bad`: files that are there and do not open. `named`: files others speak of and that are not there; sync programs can be hours late with them. */
  waitsFor(bad: Iterable<string>, named: Iterable<string>, now: number): void {
    const s = this.s, late = new Set(named), all = new Set([...bad, ...late]);
    s.tx(() => {
      for (const b of s.bad()) if (!all.delete(b.path)) s.notBad(b.path); else if (!b.said && now - b.since >= (late.has(b.path) ? this.limits.grace : this.limits.badAfter)) { s.sayBad(b.path); s.set("tell", "yes"); }
      for (const path of all) if (parseName(path)?.path === path && !parseName(path)!.pack) s.newBad(path, now);
    });
  }
  /** For the screen. */
  list(): Damaged[] {
    const s = this.s, me = this.keys.device(), writers = s.writers(), here = (d: DeviceId) => d !== me && this.keys.known(d) === "here", who = (d: DeviceId) => this.keys.person?.(d) ?? null;
    return s.bad().filter((b) => b.said).map(({ path, since }) => {
      const { device } = parseName(path)!, users = [...new Set([...writers, device])].filter(here), no = new Set(s.answers(path)), from = who(device);
      return users.every((d) => no.has(d)) ? { kind: "lost_file", from, asked: null, path, since } : { kind: "damaged_file", from, asked: users.includes(device) && !no.has(device) ? from : null, path, since };
    });
  }
  /** The person has seen that it is lost. */
  noted(path: string): void { const n = parseName(path); if (n) this.s.tx(() => { this.#over(path); }); }
  #over(path: string): void { const n = parseName(path)!; this.s.put(n, n.device === this.keys.device(), "gone"); this.s.notBad(path); }

  // ---- what the head of a file says ----
  hear(by: DeviceId, head: Head, now: number): void {
    const s = this.s, me = this.keys.device();
    if (by === me || this.keys.known(by) !== "here") return;
    for (const path of paths(head.bad)) if (s.claimsOf(by) < MOST) s.claim(path, by, Math.floor(now / DAY));
    for (const path of paths(head.again)) { s.heardAgain(path); if (s.isBad(path) && !s.isDone(path)) this.#over(path); }
    for (const path of paths(head.cannot)) if (s.isBad(path)) s.answer(path, by);
  }
  say(): Pick<Head, "bad" | "again" | "cannot"> {
    const s = this.s, out: Pick<Head, "bad" | "again" | "cannot"> = {}, bad = files(s.bad().filter((b) => b.said).slice(-SAID).map((b) => b.path)), again = files(s.claimsIn("again", SAID)), cannot = files(s.claimsIn("cannot", SAID));
    if (bad) out.bad = bad; if (again) out.again = again; if (cannot) out.cannot = cannot;
    return out;
  }

  // ---- the one who is asked ----
  /** A file of ours that nobody can open, and that this put-back disk does not know: perhaps what was in it is gone. Whoever waits for it hears that. */
  unknown(path: string): void { const s = this.s, me = this.keys.device(); s.tx(() => { if (s.claim(path, me, 0)) { s.decide(path, me, "cannot", 0, []); s.set("tell", "yes"); } }); }
  /** Puts the records of reported files on the list again. Each file once for each who reports it, and so many a day: someone who reports good files makes nobody write for ever. */
  async answer(records: FolderRecords, now: number): Promise<void> {
    const s = this.s, me = this.keys.device(), day = Math.floor(now / DAY), left = new Map<DeviceId, number>();
    for (const c of s.newClaims()) {
      const n = left.get(c.by) ?? this.limits.asksPerDay - s.askedOn(c.by, day);
      if (n <= 0) continue;
      const row = s.file(c.path), own = parseName(c.path)!.device === me, from = row ? this.#from(row) : [], ids = from.flatMap((p) => s.ids(p));
      if (row?.state === "sent" || (!row && !own && c.day >= day)) continue; // on its way; or not here yet, which says nothing on the first day
      left.set(c.by, n - 1);
      const have = (await records.get(ids.map(name32))).map((r) => raw(r.id)), can = from.length > 0 && (have.length > 0 || !ids.length);
      // With a part that is closed to this computer it writes what it has, and does not say that this was all.
      const whole = can && !from.some((p) => s.isShut(p));
      s.tx(() => { s.decide(c.path, c.by, whole ? "want" : own && row?.state === "gone" ? "again" : "cannot", day, have); if (can) for (const id of have) s.want(id, own ? 0 : now + this.limits.grace); if (!whole) s.set("tell", "yes"); });
    }
  }
  /** Written again, by us or by someone whose file was opened here: `now`, these are being written in this very step. */
  settle(nowWriting: Uint8Array[] = []): void {
    const s = this.s, soon = new Set(nowWriting.map(name32));
    for (const c of s.wantedClaims()) if (c.ids.every((id) => soon.has(name32(id)) || !s.isPending(id))) { s.decided(c.path, c.by, "again"); if (!c.heard && !soon.size) s.set("tell", "yes"); }
  }
  /** Where its records were read: the file, or the packs it came with (which of a pack's records were in it is not known). */
  #from(row: Row): string[] { return row.state === "gone" ? [] : row.at_path ? [row.path] : this.s.packsOf(row); }
}
