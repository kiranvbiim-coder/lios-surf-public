// The way in for two people at home, where only one more step helps: the newcomer's LiOS makes a text, the inviter pastes it, and both call at once.
// It says where the newcomer's computer can be called, for one invitation and one key, and is over after an hour. It gives no right at all: the three
// numbers and the inviter's yes stay as they are. Whoever changes it, or makes one without the invitation, gets nothing called.
import { b64d, b64e, canonical, concat, parseStrict, tag } from "../codec.ts";
import type { B64, Connection, DeviceId, InviteId, TeamId } from "../contract.ts";
import { b16, b32, b64sig, fits, from, list, signKey, text } from "../core/fields.ts";
import type { Invitation } from "../core/join.ts";
import { deviceIdOf, verify, type Identity } from "../core/records.ts";
import sodium from "libsodium-wrappers";
import { dialable } from "./reach.ts";

/** What a person reads when a pasted answer can't be used. */
export const ANSWER_WRONG = {
  other: "This answer is for another invitation.", old: "This answer is too old. Ask for a new one.", computer: "Make the answer on the computer where you want to come in.", broken: "This is not a whole answer. Copy the whole message once more.",
} as const;
export const ANSWER_LASTS = 3_600_000, NO_DIRECT_CALL = "This computer's internet connection doesn't allow a direct call. Come in once in the same Wi-Fi.", NO_DIRECT_CALL_THERE = "The computer that invited you can't be called from here: it is off, or its internet connection doesn't allow a direct call. Ask whether LiOS is open there. If it is, come in once in the same Wi-Fi.";
/** Why a newcomer's line is closed when more ask with his invitation than have a place. */
export const CROWDED = "others are waiting";
const MARK = "lios-answer1.", CLOCKS = 3_600_000; // two computers' clocks may differ
interface Body { team: TeamId; invite_id: InviteId; sign_pub: B64; at: string[]; made: number }
export interface Answer extends Body { device: DeviceId }
const data = (b: Body) => concat(tag("answer"), canonical(b)), sign = (d: Uint8Array, secret: Uint8Array) => b64e(sodium.crypto_sign_detached(d, secret));

/** A code in a message, after its mark: mail programs break it into lines, so its pieces are joined until they make a whole one. */
export function codeIn<T>(message: string, mark: string, read: (code: string) => T | null): T | null {
  const at = message.indexOf(mark), parts = (at < 0 ? message.trimStart() : message.slice(at + mark.length)).slice(0, 20_000).split(/\s+/, 60); let code = "";
  for (const p of parts) { const piece = /^[A-Za-z0-9_-]*/.exec(p)![0]; code += piece; const v = code ? read(code) : null; if (v || piece.length < p.length) return v; }
  return null;
}
export function answerMessage(i: Invitation, me: Identity, at: string[], now = Date.now()): string {
  const body: Body = { team: i.team, invite_id: i.invite_id, sign_pub: me.sign.pub, at: at.slice(0, 4), made: now }, d = data(body);
  return `My answer to the invitation to "${i.team_name}" in LiOS.\nIn LiOS, open People, choose "Paste an answer", and paste this whole message. It is good for one hour.\n\n${MARK}${b64e(canonical({ ...body, mine: sign(d, me.sign.secret), invited: sign(d, i.key.secret) }))}`;
}
/** `invited`: the public key of an invitation of this team that is still open. `inTeam`: this computer is in already. Throws the sentence for the person. */
export function readAnswer(message: string, team: TeamId, invited: (id: InviteId) => B64 | null, inTeam: (d: DeviceId) => boolean, now = Date.now()): Answer {
  const a = codeIn(message, MARK, (code) => { try { const v = parseStrict(b64d(code)); return fits(v, { must: { team: b32, invite_id: b16, sign_pub: signKey, at: list(text, 1, 4), made: from(1), mine: b64sig, invited: b64sig } }) ? (v as unknown as Body & { mine: B64; invited: B64 }) : null; } catch { return null; } });
  if (!a) throw new Error(ANSWER_WRONG.broken);
  const { mine, invited: proof, ...body } = a, d = data(body), key = a.team === team ? invited(a.invite_id) : null, device = deviceIdOf(a.sign_pub);
  if (!key) throw new Error(ANSWER_WRONG.other); if (!verify(d, proof, key)) throw new Error(ANSWER_WRONG.broken); if (!verify(d, mine, a.sign_pub) || inTeam(device)) throw new Error(ANSWER_WRONG.computer);
  if (now - a.made > ANSWER_LASTS || a.made - now > CLOCKS) throw new Error(ANSWER_WRONG.old);
  return { ...body, device };
}

// When each of the two calls. A phone that shares its internet connection (and any Linux that does so without a firewall of its own) gives a computer behind it ANOTHER
// port for a far address whose packets came first: they lie in its memory of connections as its own, and the place is taken. The text then names a port that is
// no longer ours towards him, for as long as either side goes on sending. It forgets after 30 s of silence of both. So: by the clock, every 90 s both are quiet for 35 s
// (a call sends for 15 s, so nothing begins from second 30 on), then one begins and the other follows 3 s later; whose turn it is to be first changes each time, since
// nobody can know which of the two sits behind such a phone. Between that both call all the time, and most people meet within a second of the paste.
const CYCLE = 90_000, LAST = 30_000, AGAIN = 80_000, LEAD = 3_000;
/** May a call to the other begin now? */
export const mayCall = (now: number, inviter: boolean): boolean => { const at = now % CYCLE, first = (Math.floor(now / CYCLE) % 2 === 0) === inviter; return at < LAST || at >= AGAIN + (first ? 0 : LEAD); };
/** So long until both orders were tried: only then "there is no way" may be said. */
export const NO_WAY_MS = 2 * CYCLE + 10_000;

/** The inviter's half of the call. Every ten seconds by the clock it calls the newcomer, who calls as well: that opens this side's router for him. The call itself need not get through. */
const ROUND = 10_000;
interface Call { a: Answer; name: string; since: number; open: number; failed: boolean }
export class Calling {
  readonly #all = new Map<InviteId, Call>(); #timer: Timer | null = null; #round = 0;
  /** `still`: the invitation is open. `there`: he has a line to us. */
  constructor(private o: { connect(address: string): Promise<Connection>; /** a call that got through, from the very key of the answer: the line for his wish to join (no right: the numbers decide) */ attach(c: Connection): void; failed_ms?: number; still(id: InviteId): boolean; there(d: DeviceId): boolean; changed(): void; here?: boolean; clock?: () => number }) {}
  #now(): number { return (this.o.clock ?? Date.now)(); }
  /** A newer answer to the same invitation takes the older one's place. */
  take(a: Answer, name: string): void { this.#all.set(a.invite_id, { a, name, since: this.#now(), open: 0, failed: false }); this.#timer ??= setInterval(() => this.look(), 500); if (mayCall(this.#now(), true)) this.#knock(this.#all.get(a.invite_id)!); }
  look(): void {
    const now = this.#now(); for (const [id, c] of this.#all) if (!this.o.still(id) || now - c.since > ANSWER_LASTS) { this.#all.delete(id); this.o.changed(); }
    for (const c of this.#all.values()) if (!c.failed && now - c.since > (this.o.failed_ms ?? NO_WAY_MS)) { c.failed = true; this.o.changed(); }
    if (!this.#all.size) { this.stop(); return; } if (!mayCall(now, true)) return; const round = Math.floor(now / ROUND); if (round === this.#round) return; this.#round = round;
    for (const c of this.#all.values()) if (!this.o.there(c.a.device)) this.#knock(c);
  }
  #knock(c: Call): void {
    const at = c.a.at.filter((x) => dialable(x, this.o.here)); if (c.open > 0 || !at.length) return; c.open++; // not a second call while one is on its way
    void this.o.connect(`lios1.${c.a.sign_pub}@${at.join()}`).then((x) => { if (x.remote === c.a.device && this.#all.get(c.a.invite_id) === c && !this.o.there(c.a.device)) this.o.attach(x); else void x.close("knocked"); }, () => {}).finally(() => { c.open--; });
  }
  get list(): { name: string; failed?: true }[] { return [...this.#all.values()].filter((c) => !this.o.there(c.a.device)).map((c) => ({ name: c.name, ...(c.failed ? { failed: true as const } : {}) })); }
  /** Whose answer counts for which invitation: one each, the newest. */
  get places(): [InviteId, DeviceId][] { return [...this.#all.values()].map((c) => [c.a.invite_id, c.a.device]); }
  stop(): void { this.#all.clear(); if (this.#timer) clearInterval(this.#timer); this.#timer = null; }
}
