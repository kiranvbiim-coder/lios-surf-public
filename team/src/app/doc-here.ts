// Who has a document open right now, and where they write (CONTRACT 10, `presence`): sealed with the key of the document's people, signed by the
// computer, passed on, never kept. It gives no right and proves nothing about what was read.
import sodium from "libsodium-wrappers";
import { PRESENCE_MAX_PER_SECOND, type DeviceId, type DocId, type Message, type PersonId } from "../contract.ts";
import { b64d, b64e, canonical, concat, parseStrict, tag } from "../codec.ts";
import type { Author } from "../core/author.ts";
import { mayReceive } from "../core/evaluate.ts";
import type { RecordSet } from "../core/held.ts";
import { isObject, isText, only } from "./entry.ts";

export type Presence = Extract<Message, { t: "presence" }>;
export interface Caret { anchor: string; head: string }
interface There { k: number; at: number; moved: number; caret: Caret | null }
/** Said again so often while it is open; forgotten after so long without a word. */
export const BEAT_MS = 5000, GONE_MS = 16_000;
const signed = ({ sig: _, ...m }: Omit<Presence, "sig"> & { sig?: string }) => concat(tag("presence"), canonical(m));

export class DocsHere {
  readonly #there = new Map<string, There>(); /** passed on already, by signature */ readonly #seen = new Set<string>(); readonly #rate = new Map<DeviceId, number[]>(); #k = 0;
  constructor(private set: RecordSet, private author: Author, private clock: () => number) {}
  /** `at` null: closed. Null: it can't be said now, without a key for these people. */
  say(doc: DocId, at: { caret: Caret | null; moved: number } | null): Presence | null {
    const d = this.set.now.now.docs.get(doc), key = d && this.author.writeKey(d.scope), { me } = this.author; if (!d || !key || !mayReceive(this.set.now, me.id, d.scope)) return null;
    this.#k = Math.max(this.#k + 1, this.clock());
    const place = { team: this.set.team, scope: d.scope, epoch: key.epoch, kid: key.kid, doc, device: me.id, dseq: 0 }, plain = canonical({ k: this.#k, ...(at ? { moved: at.moved, ...(at.caret ? { anchor: at.caret.anchor, head: at.caret.head } : {}) } : { gone: true }) });
    const m = { t: "presence" as const, scope: d.scope, doc, device: me.id, kid: key.kid, ct: this.author.ring.layer.encrypt(place, key.key, plain) };
    return { ...m, sig: b64e(sodium.crypto_sign_detached(signed(m), me.sign.secret)) };
  }
  /** Who may have it: also for passing on. */
  mayHave(m: Presence, to: DeviceId): boolean { return mayReceive(this.set.now, to, m.scope); }
  /** False: nothing in it, or not true. Then it is not passed on either. */
  take(m: Presence): boolean {
    const e = this.set.now, d = e.now.docs.get(m.doc); if (m.device === this.author.me.id || !d || d.scope !== m.scope || !mayReceive(e, m.device, m.scope) || this.#seen.has(m.sig)) return false;
    const now = this.clock(), last = (this.#rate.get(m.device) ?? []).filter((t) => now - t < 1000); if (last.length >= PRESENCE_MAX_PER_SECOND) return false;
    const pub = e.now.people.get(e.now.deviceOwner.get(m.device)!)?.devices.get(m.device)?.sign_pub; if (!pub) return false;
    try { if (!sodium.crypto_sign_verify_detached(b64d(m.sig), signed(m), b64d(pub))) return false; } catch { return false; }
    this.#rate.set(m.device, [...last, now]); // only what is really theirs: else junk in their name would silence them
    this.#seen.add(m.sig); if (this.#seen.size > 2000) for (const s of this.#seen) { this.#seen.delete(s); if (this.#seen.size <= 1000) break; }
    const key = this.author.ring.get(m.scope, m.kid); if (!key) return true; // the main computer passes on what it can't read
    const kids = e.now.scopes.get(m.scope)?.keys ?? [], epoch = kids.indexOf(m.kid) + 1 || key.epoch, b = this.author.ring.layer.decrypt({ team: this.set.team, scope: m.scope, epoch, kid: m.kid, doc: m.doc, device: m.device, dseq: 0 }, key.key, m.ct); if (!b) return false;
    let v: unknown; try { v = parseStrict(b); } catch { return false; } if (!isObject(v) || !only(v, ["k", "moved", "anchor", "head", "gone"]) || !Number.isInteger(v.k)) return false;
    const id = `${m.doc} ${m.device}`, was = this.#there.get(id), k = v.k as number; if (was && k <= was.k) return false; // an old one again
    if (v.gone === true) this.#there.set(id, { k, at: 0, moved: 0, caret: null });
    else this.#there.set(id, { k, at: now, moved: Number.isInteger(v.moved) ? (v.moved as number) : 0, caret: isText(v.anchor, 1000) && isText(v.head, 1000) ? { anchor: v.anchor, head: v.head } : null });
    return true;
  }
  /** One line for each person, their computer that moved last. */
  in(doc: DocId): { person: PersonId; caret: Caret | null; moved: number }[] {
    const e = this.set.now, out = new Map<PersonId, { person: PersonId; caret: Caret | null; moved: number; at: number }>(), now = this.clock();
    for (const [id, t] of this.#there) {
      const [of, device] = id.split(" ") as [DocId, DeviceId]; if (now - t.at > GONE_MS) { if (t.at && now - t.at > 10 * GONE_MS) this.#there.delete(id); continue; }
      const person = e.now.deviceOwner.get(device), d = e.now.docs.get(doc); if (of !== doc || !person || !d || !mayReceive(e, device, d.scope)) continue; // out by now
      const was = out.get(person); if (!was || (t.caret && !was.caret) || t.at > was.at) out.set(person, { person, caret: t.caret, moved: t.moved, at: t.at });
    }
    return [...out.values()].map(({ at: _, ...x }) => x);
  }
}
