// Scope keys (CONTRACT 2). `KeyLayer` is all the rest of the engine asks of it, so another library can stand behind it.
import sodium from "libsodium-wrappers";
import { UNJUDGED_KEYS_PER_SIGNER, type B64, type DeviceId, type Rekey, type ScopeId, type TeamId, type Wrap } from "../contract.ts";
import { b64d, b64e, canonical, concat, parseStrict, tag } from "../codec.ts";
import { fits, b32, from, text } from "./fields.ts";
import { Secret, sha256, type BoxKeys, type Held } from "./records.ts";

await sodium.ready;

export interface ScopeKey { epoch: number; kid: B64; key: Secret }
export interface At { team: TeamId | "genesis"; scope: ScopeId }
/** Everything the lock of a change is bound to. */
export interface Place { team: TeamId; scope: ScopeId; epoch: number; kid: B64; doc: string; device: string; dseq: number }
export interface Recipient { id: string; box_pub: B64 }

export interface KeyLayer {
  newKey(epoch: number): ScopeKey;
  /** The key, sealed to each recipient. */
  grant(at: At, key: ScopeKey, to: Recipient[]): Wrap[];
  /** null: not for these keys, damaged, or it says another team or scope than the record that carried it. */
  open(at: At, sealed: B64, me: BoxKeys): ScopeKey | null;
  lockPrevious(at: At, next: ScopeKey, previous: ScopeKey): Rekey["prev"];
  openPrevious(at: At, next: ScopeKey, prev: Rekey["prev"]): Secret | null;
  encrypt(place: Place, key: Uint8Array, plain: Uint8Array): B64;
  decrypt(place: Place, key: Uint8Array, ct: B64): Uint8Array | null;
}

const NONCE = 24;
const lock = (plain: Uint8Array, aad: Uint8Array, key: Uint8Array): B64 => {
  const nonce = sodium.randombytes_buf(NONCE);
  return b64e(concat(nonce, sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(plain, aad, null, nonce, key)));
};
const unlock = (ct: B64, aad: Uint8Array, key: Uint8Array): Uint8Array | null => {
  try {
    const b = b64d(ct);
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(null, b.subarray(NONCE), aad, b.subarray(0, NONCE), key);
  } catch { return null; }
};
export const kidOf = (key: Uint8Array): B64 => b64e(sha256(tag("kid"), key).slice(0, 16));
const placeAad = (p: Place) => canonical({ team: p.team, scope: p.scope, epoch: p.epoch, kid: p.kid, doc: p.doc, device: p.device, dseq: p.dseq });
const prevAad = (at: At, kid: B64, prev_kid: B64) => canonical({ team: at.team, scope: at.scope, kid, prev_kid });

export const sodiumKeys: KeyLayer = {
  newKey(epoch) { const key = new Secret(sodium.randombytes_buf(32)); return { epoch, kid: kidOf(key), key }; },
  grant(at, key, to) {
    const plain = canonical({ team: at.team, scope: at.scope, epoch: key.epoch, key: b64e(key.key) });
    return to.map((r) => ({ to: r.id, sealed: b64e(sodium.crypto_box_seal(plain, b64d(r.box_pub))) }));
  },
  open(at, sealed, me) {
    try {
      const v = parseStrict(sodium.crypto_box_seal_open(b64d(sealed), b64d(me.pub), me.secret));
      if (!fits(v, { must: { team: text, scope: text, epoch: from(1), key: b32 } }) || v.team !== at.team || v.scope !== at.scope) return null;
      const key = new Secret(b64d(v.key as string));
      return { epoch: v.epoch as number, kid: kidOf(key), key };
    } catch { return null; }
  },
  lockPrevious: (at, next, previous) => ({ kid: previous.kid, ct: lock(previous.key, prevAad(at, next.kid, previous.kid), next.key) }),
  openPrevious(at, next, prev) {
    const key = unlock(prev.ct, prevAad(at, next.kid, prev.kid), next.key);
    return key && kidOf(key) === prev.kid ? new Secret(key) : null;
  },
  encrypt: (place, key, plain) => lock(plain, placeAad(place), key),
  decrypt: (place, key, ct) => unlock(ct, placeAad(place), key),
};

/** Every wrap in a control record. */
export function carried(h: Held): Wrap[] {
  const r = h.rec as Partial<{ wraps: Wrap[]; recovery_wraps: Wrap[]; rekey: Rekey }>;
  return [...(r.wraps ?? []), ...(r.recovery_wraps ?? []), ...(r.rekey?.wraps ?? []), ...(r.rekey?.recovery_wraps ?? [])];
}

/** The keys one computer (or one recovery key) can open, found by looking through records in any order. */
export class KeyRing {
  readonly #keys = new Map<string, ScopeKey>();
  readonly #links = new Map<string, { at: At; prev: Rekey["prev"]}[]>(); // under this key lies that older one
  readonly #unjudged = new Map<DeviceId, number>();
  /** Whose wraps this ring can open: this computer's, older ones of the same machine, or a recovery key while it is in use. */
  readonly #me = new Map<string, BoxKeys>();
  constructor(me: { id: string; box: BoxKeys }, readonly layer: KeyLayer = sodiumKeys) { this.#me.set(me.id, me.box); }
  /** After this, records seen before have to be learned again. */
  reader(id: string, box: BoxKeys): void { this.#me.set(id, box); }

  get(scope: ScopeId, kid: B64): ScopeKey | undefined { return this.#keys.get(`${scope}/${kid}`); }
  /** Every key of a scope that is held here, the newest first. */
  keysOf(scope: ScopeId): ScopeKey[] { return [...this.#keys].filter(([name]) => name.startsWith(`${scope}/`)).map(([, k]) => k).sort((a, b) => b.epoch - a.epoch); }
  add(at: At, k: ScopeKey): void {
    const name = `${at.scope}/${k.kid}`;
    if (this.#keys.has(name)) return;
    this.#keys.set(name, k);
    for (const l of this.#links.get(name) ?? []) this.#follow(l.at, k, l.prev);
  }
  /**
   * Opens what a record hands to me. `judged` = the evaluation let it through. Until then only so many keys per signer are opened,
   * so nobody can keep this computer busy or its memory full with keys that never count. false: over that limit, ask again once judged.
   */
  learn(h: Held, judged = false): boolean {
    const r = h.rec;
    if (r.type === "order" || r.type === "change") return true;
    if (r.type === "team_genesis") return this.#open({ team: "genesis", scope: "team" }, h.id, [...r.epoch1.wraps, ...r.epoch1.recovery_wraps], { epoch: 1, kid: r.epoch1.kid });
    const at = { team: r.team, scope: h.scope }, wraps = carried(h);
    const rekey = "rekey" in r ? r.rekey : undefined, mine = wraps.some((w) => this.#me.has(w.to));
    if (!rekey && !mine) return true;
    if (!judged) {
      const n = this.#unjudged.get(r.device) ?? 0;
      if (n >= UNJUDGED_KEYS_PER_SIGNER) return false;
      this.#unjudged.set(r.device, n + 1);
    }
    if (r.type === "scope_create") return this.#open(at, r.team, wraps, { epoch: 1, kid: r.kid });
    if (r.type === "key_grant") return this.#open(at, r.team, wraps, { epoch: r.epoch, kid: r.kid });
    if (!rekey) return this.#open(at, r.team, wraps);
    if (r.type === "owner_return") this.#open(at, r.team, r.wraps);
    const name = `${at.scope}/${rekey.kid}`, links = this.#links.get(name) ?? [];
    if (!links.some((l) => l.prev.ct === rekey.prev.ct)) this.#links.set(name, [...links, { at, prev: rekey.prev }]);
    const have = this.#keys.get(name);
    if (have) this.#follow(at, have, rekey.prev);
    else this.#open(at, r.team, wraps, rekey);
    return true;
  }
  #open(at: At, team: TeamId, wraps: Wrap[], says?: { epoch: number; kid: B64 }): true {
    for (const w of wraps) {
      const box = this.#me.get(w.to), k = box && this.layer.open(at, w.sealed, box);
      if (k && (!says || (says.epoch === k.epoch && says.kid === k.kid))) this.add({ team, scope: at.scope }, k);
    }
    return true;
  }
  #follow(at: At, k: ScopeKey, prev: Rekey["prev"]): void {
    if (this.#keys.has(`${at.scope}/${prev.kid}`)) return;
    const key = this.layer.openPrevious(at, k, prev);
    if (key) this.add(at, { epoch: Math.max(1, k.epoch - 1), kid: prev.kid, key }); // a guess: there may be keys between them. The kid names it
  }
}
