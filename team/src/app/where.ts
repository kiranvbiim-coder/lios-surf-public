// Where can this computer be reached from outside? The ONE place that knows: whoever needs it asks `outside`. Two sources today, and another one goes in
// here without anything else changing: what the computer knows by itself (public IPv6, a public IPv4), and the small LiOS server that says
// "you come from this address" (link/src/bin/lios-where.rs). It is asked over the link's own socket, or the port would be wrong.
import { lookup } from "node:dns/promises";
import type { Connection } from "../contract.ts";
import { dialable } from "./reach.ts";

/** `lios1.<key>@<ip:port>` of the LiOS address server. Its key is here, so nobody else can answer in its place, whatever the name leads to. */
export const ADDRESS_SERVER = "lios1.2eMBq_gG3b3CKfbWZuwrzO5MhM5ADqoEKHB7mRuJdWk@192.0.2.10:3478";
/** The same one by name, so that it can move without a new LiOS. The number above is the second try: the name may not be known, or lead nowhere. */
const NAME = "meet.example.com", FOR_MS = 3_600_000; let known: { at: number; ip: string } | null = null;
export async function byName(look: () => Promise<string> = async () => (await lookup(NAME, 4)).address, now = Date.now()): Promise<string[]> {
  if (!known || now - known.at > FOR_MS || now < known.at) { const ip = await Promise.race([look().catch(() => ""), Bun.sleep(2000).then(() => "")]); known = { at: now, ip: /^\d+(\.\d+){3}$/.test(ip) && isPublic(`${ip}:3478`) ? ip : "" }; }
  return known.ip && !ADDRESS_SERVER.includes(`@${known.ip}:`) ? [ADDRESS_SERVER.replace(/@.*/, `@${known.ip}:3478`), ADDRESS_SERVER] : [ADDRESS_SERVER];
}
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|192\.0\.[02]\.|198\.1[89]\.)/;
/** Can somebody in another network send something there? */
export const isPublic = (a: string, here = false): boolean => dialable(a, here) && ((here && /^127\./.test(a)) || (a.startsWith("[") ? /^\[[23]/.test(a) && !/^\[2001:(db8|0?:)|^\[2002:/i.test(a) : !PRIVATE.test(a)));

interface Asking { connect(address: string): Promise<Connection>; addresses(): string[] }
/** What the server says, or null. It may lie: then the calls fail, and nothing else. */
export async function askServer(link: Asking, server: string, here = false, ms = 5000): Promise<string | null> {
  let c: Connection | null = null, late = false; const dial = link.connect(server).then((x) => { if (late) void x.close(); else c = x; return x; });
  try {
    const said = await Promise.race([dial.then((x) => new Promise<string>((ok, no) => { x.onReceive((f) => ok(f.length < 64 ? new TextDecoder().decode(f) : "")); x.onClosed(() => no(new Error("closed"))); })), Bun.sleep(ms).then(() => "")]);
    return isPublic(said, here) ? said : null;
  } catch { return null; } finally { late = true; dial.catch(() => {}); void (c as Connection | null)?.close(); }
}
/** `server` empty: only what this computer knows by itself. At most four, IPv6 first (the lasting one and the private-mode one). */
export async function outside(link: Asking, server: string, here = false): Promise<string[]> {
  let told: string | null = null; for (const one of server === ADDRESS_SERVER ? await byName() : server ? [server] : []) if ((told = await askServer(link, one, here))) break;
  const own = link.addresses().filter((a) => isPublic(a, here)).sort((a, b) => Number(b.startsWith("[")) - Number(a.startsWith("[")));
  return [...new Set([...(told ? [...own.slice(0, 3), told] : own)])].slice(0, 4);
}

/** A phone network forgets a port after 35 to 70 s of silence, and then the text that names it leads nowhere. */
export const ASK_EVERY_MS = 25_000;
/**
 * Keeps the port that a text names while somebody is expected with it, by asking again over the same socket, and tells when the text no longer fits.
 * `look` is `outside`: with `find_address` off it asks nobody, here too. Nobody expected: it stops by itself and nothing is asked any more.
 */
export class Kept {
  #named: string[] = []; #timer: Timer | null = null; #busy = false;
  constructor(private o: { look(): Promise<string[]>; wanted(): boolean; /** the text has to be made anew, with these */ changed(at: string[]): void; every_ms?: number }) {}
  /** A text with these addresses was made just now. */
  named(at: string[]): void { this.#named = at; this.#timer ??= setInterval(() => void this.#look(), this.o.every_ms ?? ASK_EVERY_MS); }
  async #look(): Promise<void> {
    if (!this.o.wanted()) return this.stop(); if (this.#busy) return; this.#busy = true; const named = this.#named;
    try { const at = await this.o.look(); if (this.#timer && this.#named === named && this.o.wanted() && at.some((a) => !named.includes(a))) { this.#named = at; this.o.changed(at); } } // the server silent for once: fewer addresses, but no other one, and so no change
    catch { /* asked again in 25 s */ } finally { this.#busy = false; }
  }
  stop(): void { if (this.#timer) clearInterval(this.#timer); this.#timer = null; }
}
