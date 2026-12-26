// The keys the shared folder needs, found by looking through its files: team keys behind doors and links, and the keys of private parts behind locks.
import type { DeviceId, ScopeId, TeamId } from "../contract.ts";
import { b64d, b64e, canonical } from "../codec.ts";
import { boxTo, DOOR_LEAST, hint, lockUnder, MOST, newKey, sha, unbox, unlockUnder, type Head, type Lock } from "./format.ts";
import sodium from "libsodium-wrappers";
import type { FolderState } from "./state.ts";
import type { FolderKeys, Key } from "./types.ts";

export class FolderRing {
  readonly #found = new Map<string, Key>(); readonly #locks = new Map<string, Key>();
  constructor(readonly at: TeamId, readonly keys: FolderKeys, readonly s: FolderState) {}

  // ---- the team's keys ----
  /** For opening files: those held, and those found in files. Only what core holds itself is ever passed on (`older`). */
  team(): Key[] { const all = new Map(this.#found); for (const k of this.keys.teamKeys()) all.set(k.kid, k); return [...all.values()]; }
  fits(path: string, said: string): boolean { return this.team().some((k) => hint(k.key, path) === said); }
  /**
   * What a file told about keys, as it stood there. Call inside a transaction. By whom: of somebody who is in (`here`) all of it; of one who is out (`was`) only what opens
   * that very file; of a stranger nothing.
   */
  keep(path: string, key: Key, door: Uint8Array | undefined, head: Pick<Head, "links" | "locks" | "parts">, by: "here" | "was" | "unknown" = "here"): void {
    if (by === "unknown") return;
    if (by === "was") {
      const own = new Set(head.parts.flatMap((p) => (p.lock === undefined ? [] : [p.lock])));
      for (const l of head.locks) if (own.has(l.id)) { if (!this.s.locksOf(l.id).length) this.s.quiet(l.id); if (l.by) this.s.lock(l.id, l.by.hint, false, l.by.ct); for (const t of l.to) this.s.lock(l.id, t.hint, true, t.box); }
      return;
    }
    const have = new Set(this.team().map((k) => k.kid));
    if (door && !have.has(key.kid)) this.s.link(key.kid, "door", b64e(door));
    for (const l of head.links) if (!have.has(l.kid)) this.s.link(l.kid, key.kid, l.ct);
    for (const l of head.locks) this.s.notQuiet(l.id);
    for (const l of head.locks) { if (l.by) this.s.lock(l.id, l.by.hint, false, l.by.ct); for (const t of l.to) { this.s.lock(l.id, t.hint, true, t.box); if (!l.by) this.s.handed(path, l.id, t.hint); } }
  }
  /** Opens every team key that can be reached from those held. */
  learn(): void {
    const have = new Map(this.team().map((k) => [k.kid, k])), links = this.s.links();
    for (let more = true; more; ) {
      more = false;
      for (const l of links) if (!have.has(l.kid)) {
        const under = have.get(l.under), k = l.under === "door" ? this.#box(l.ct) : under && unlockUnder(this.at, l.kid, l.ct, under, "link");
        if (k && k.kid === l.kid) { have.set(k.kid, k); this.#found.set(k.kid, k); more = true; }
      }
    }
  }
  #box(ct: string): Key | null { try { return unbox(b64d(ct), this.keys.boxes()); } catch { return null; } }

  // ---- the keys of private parts ----
  /** null: not for this computer, or not yet. */
  lock(id: string): Key | null {
    const known = this.#locks.get(id);
    if (known) return known;
    for (const l of this.s.locksOf(id)) {
      const x = l.box ? undefined : this.keys.scopes().find((x) => hint(x.key.key, id) === l.hint), k = l.box ? this.#box(l.ct) : x && unlockUnder(this.at, id, l.ct, x.key, "lock");
      if (k && k.kid === id) { this.#locks.set(id, k); return k; }
    }
    return null;
  }
  /**
   * The key for what this computer writes in a scope. A new one whenever the scope's key or those who may open it change. It is locked under the scope's key,
   * for those who come later, and sealed to every computer of the scope as well: the scope's key itself travels in records inside such a part.
   */
  lockFor(scope: ScopeId): { key: Key; lock: Lock } {
    const under = this.keys.scopes().find((x) => x.scope === scope && x.now)?.key, me = this.keys.device(), to = new Map(this.keys.carriers().map((c) => [c.device, c.box_pub]));
    for (const c of this.keys.readers(scope)) to.set(c.device, c.box_pub);
    to.set(me, this.keys.boxes()[0]!.pub);
    const basis = b64e(sha(canonical(["2", under?.kid ?? "", ...[...to.keys()].sort()]))), was = JSON.parse(this.s.get(`mine ${scope}`) ?? "null") as { basis: string; lock: Lock } | null, old = was?.basis === basis ? this.lock(was.lock.id) : null;
    if (was && old) return { key: old, lock: was.lock };
    const key = newKey(), lock: Lock = { id: key.kid, ...(under ? { by: { hint: hint(under.key, key.kid), ct: lockUnder(this.at, key, under, "lock") } } : {}), to: filled([...to].map(([d, pub]) => ({ hint: hint(key.key, d), box: b64e(boxTo(key.key, pub)) }))) };
    this.#locks.set(key.kid, key);
    this.s.tx(() => { this.keep("", key, undefined, { links: [], locks: [lock], parts: [] }); this.s.set(`mine ${scope}`, JSON.stringify({ basis, lock })); });
    return { key, lock };
  }
  /** One record for computers that open nothing else of its scope: a key of its own, under no other key. */
  lockTo(to: { device: DeviceId; box_pub: string }[]): { key: Key; lock: Lock } {
    const key = newKey(); return { key, lock: { id: key.kid, to: filled(to.map((c) => ({ hint: hint(key.key, c.device), box: b64e(boxTo(key.key, c.box_pub)) }))) } };
  }
  readonly #scopeOf = new Map<string, ScopeId>();
  /**
   * The scope of a private part, by the scope's key its own key lies under. null: that key is not held here. The hint alone proves nothing: whoever is in one chat could point
   * from the part of another chat to it, and its key would then be handed to the wrong people. So the key is really opened that way.
   */
  #scope(id: string): ScopeId | null {
    const known = this.#scopeOf.get(id); if (known) return known;
    for (const l of this.s.locksOf(id)) if (!l.box) { const x = this.keys.scopes().find((x) => hint(x.key.key, id) === l.hint && unlockUnder(this.at, id, l.ct, x.key, "lock")); if (x) { this.#scopeOf.set(id, x.scope); return x.scope; } }
    return null;
  }
  /**
   * Who must be able to open the private parts that are there already: a new main computer or standby all of them, and whoever came into a scope later those of that scope
   * (over a line they get all of it as well, 5.1). Whoever can open them seals their keys to those who lack them. The scope's own key is not enough: it comes to them in a
   * record that core can only judge with the ones before it, and these lie in the older parts.
   */
  handOver(): Lock[] {
    const s = this.s, carriers = this.keys.carriers(), ids = s.lockIds(), out: Lock[] = [], scopes = this.keys.scopes(), readers = new Map([...new Set(scopes.map((x) => x.scope))].map((x) => [x, this.keys.readers(x)])),
      basis = b64e(sha(canonical(["2", ...ids, ...carriers.map((c) => c.device), ...scopes.map((x) => x.key.kid).sort(), ...[...readers].flatMap(([x, l]) => l.map((c) => `${x} ${c.device}`)).sort()])));
    if (s.get("carried") === basis) return out;
    for (const id of ids) {
      if (out.length === MOST.handed) break; // the rest with the next file
      const key = this.lock(id), has = new Set(s.locksOf(id).map((l) => l.hint)), scope = key && this.#scope(id), all = new Map([...carriers, ...((scope && readers.get(scope)) || [])].map((c) => [c.device, c])), to = key ? [...all.values()].filter((c) => c.device !== this.keys.device() && !has.has(hint(key.key, c.device))) : [];
      if (key && to.length) out.push({ id, to: to.map((c) => ({ hint: hint(key.key, c.device), box: b64e(boxTo(key.key, c.box_pub)) })) });
    }
    if (!out.length) s.tx(() => s.set("carried", basis));
    return out;
  }
}
/** Filled up in steps with entries for nobody, in no order, so that a colleague outside a private chat can't count who is in it. */
function filled(to: Lock["to"]): Lock["to"] {
  let n = DOOR_LEAST; while (n < to.length) n *= 2;
  while (to.length < n) to.push({ hint: b64e(sodium.randombytes_buf(16)), box: b64e(boxTo(sodium.randombytes_buf(32), b64e(sodium.crypto_box_keypair().publicKey))) });
  return to.sort((a, b) => (a.hint < b.hint ? -1 : 1));
}
