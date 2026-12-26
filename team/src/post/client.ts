// The requests of this computer to the post office (docs/POST-OFFICE.md, server/post). It proves itself with its device key and holds a session; what the post
// office says is never believed about rights or content: the team's records decide those.
import { FolderAway } from "../folder/plain.ts";
import { TryLater } from "../folder/types.ts";

export interface Signer { sign_pub(): string; sign(data: Uint8Array): string }
/** The post office said no, in words that may be shown. `code`: the system's word for the same thing with a folder, so that the screen says the same. */
export class Refused extends Error { override name = "Refused"; constructor(readonly status: number, message: string, readonly code = "") { super(message); } }
const CODES: Record<number, string> = { 403: "EACCES", 507: "ENOSPC" };
/** A proxy in front of a post office that is not running answers these. */
const GONE = new Set([502, 503, 504]);

/** This computer itself: the only place a post office may be asked without TLS. */
const HERE = new Set(["127.0.0.1", "localhost", "[::1]"]);
/** As a number of seconds or as a date; nothing sensible: the caller's own pause. */
const waitOf = (said: string): number => Math.max(0, (/^\d+$/.test(said) ? Number(said) * 1000 : Date.parse(said) - Date.now()) || 0);

export class PostClient {
  #token: Promise<string> | null = null;
  /** The relay for live lines, as the post office says it with a session; null: none. */
  relay: string | null = null;
  /** The post office as its proofs name it: scheme, host and port. */
  readonly origin: string;
  constructor(readonly url: string, readonly signer: Signer, readonly fetch: (url: string, init: RequestInit) => Promise<Response> = globalThis.fetch) {
    const at = new URL(url);
    if (at.protocol !== "https:" && !(at.protocol === "http:" && HERE.has(at.hostname))) throw new Refused(0, "A post office is asked over https only.");
    this.origin = at.origin;
  }

  /** A proof is good once and for one thing: it signs what it is for, this post office and a number that the post office uses up (POST-OFFICE.md 3). */
  async #proof(what: "session" | "code" | "enter" | "start-over", ...more: string[]) {
    const nonce = await this.#open<string>("nonce"), words = ["lios-post:" + what, this.origin, nonce, ...more].join("\n");
    return { nonce, sign_pub: this.signer.sign_pub(), sig: this.signer.sign(new TextEncoder().encode(words)) };
  }
  async #send(path: string, init: RequestInit): Promise<Response> {
    let response: Response;
    // A session and sealed files follow nobody to another address.
    try { response = await this.fetch(`${this.url}/${path}`, { ...init, redirect: "error" }); } catch { throw new FolderAway(this.url); }
    if (response.ok) return response;
    if (GONE.has(response.status)) throw new FolderAway(this.url);
    if (response.status === 429) throw new TryLater(waitOf(response.headers.get("retry-after") ?? ""));
    const said = (await response.json().catch(() => null)) as { error?: unknown } | null;
    throw new Refused(response.status, typeof said?.error === "string" ? said.error : "The post office could not do that.", CODES[response.status]);
  }
  /** A request without a session: getting in. */
  async #open<T>(what: string, body: object = {}): Promise<T> {
    return (await (await this.#send(what, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as T;
  }
  /** `waiting`: another computer of this person has to let this one in first. */
  async enter(email: string, code: string, name: string): Promise<{ device: string; waiting: boolean }> {
    const address = email.trim().toLowerCase(); // as the post office writes it: that is what is signed
    return this.#open("enter", { email: address, code, name, ...(await this.#proof("enter", address)) });
  }
  /** The code that is mailed is good for this computer only, so this computer signs the asking. */
  async askForCode(email: string): Promise<void> {
    const address = email.trim().toLowerCase();
    await this.#open("code", { email: address, ...(await this.#proof("code", address)) });
  }
  /** No other computer is left. Answers when this one takes the account. */
  async startOver(): Promise<number> { return this.#open("startOver", await this.#proof("start-over")); }
  token(): Promise<string> {
    return (this.#token ??= (async () => {
      const got = await this.#open<{ token: string; relay: string | null }>("session", await this.#proof("session"));
      this.relay = got.relay && /^(https|wss):\/\//i.test(got.relay) ? got.relay : null; // what the post office says is taken over TLS only
      return got.token;
    })().catch((e) => { this.#token = null; throw e; }));
  }
  /** A request with the session, which is made anew once when the post office does not know it any more. */
  async request(path: string, init: RequestInit): Promise<Response> {
    for (let again = true; ; again = false) {
      const sent = this.#token ?? this.token();
      try { return await this.#send(path, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${await sent}` } }); } catch (e) {
        if (!again || !(e instanceof Refused) || e.status !== 401) throw e;
        if (this.#token === sent) this.#token = null;
      }
    }
  }
  async call<T>(what: string, body: object = {}): Promise<T> {
    return (await (await this.request(what, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as T;
  }
}
