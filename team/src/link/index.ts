// The real link (CONTRACT 10): iroh in a small Rust program of its own (link/). QUIC with TLS 1.3; both computers prove their
// device keys there, so `remote` is the id of the key that was proved. No server is asked anything unless `relay` is set.
import type { B64, Connection, DeviceId, Transport } from "../contract.ts";
import { b64d, b64e } from "../codec.ts";
import { deviceIdOf } from "../core/records.ts";
import { LinkConnection } from "./connection.ts";
import { ASK, message, Program, TELL } from "./program.ts";
import { CHANGED, type Proven } from "./proven.ts";

export interface LinkOptions {
  /** The device's Ed25519 secret: libsodium's 64 bytes, or only the 32 of its seed. */
  secret: Uint8Array;
  /** The program built from link/. With its sum it is started only if it is that one (proven.ts). */
  program: string | Proven;
  /** It was another one: told once, and this link starts nothing any more. */
  refused?: (why: string) => void;
  /** Where to listen, such as "0.0.0.0:41022" and "[::]:41022". Left out: every network of this computer, any free port. An invitation stays good only with a fixed port. */
  bind?: string[];
  /** A relay of the owner's choice ("https://..."). Left out: none. */
  relay?: string;
  log?: (line: string) => void;
}
/** `open`: the router let LiOS open a port. `behind`: it did, but the provider has another router in front of it, so it does not help. */
export interface RouterState { state: "off" | "asking" | "open" | "behind" | "refused"; outside?: string }

export interface Link extends Transport {
  /** Where this computer can be reached now, as `ip:port`: its networks, the router's port if one is open, and where team mates see it (that one often needs both to dial). */
  addresses(): string[];
  /** Tells every change: another network, the router. */
  onAddresses(cb: (addresses: string[]) => void): void;
  /** `lios1.<sign_pub>@<addresses>`: what an invitation carries and `connect` takes. Other addresses of the same computer can be put in. */
  address(at?: string[]): string;
  /** The team's computers. They have no limit on connections, tell each other where they are seen, may send files, and leave a relay for a direct line. */
  trust(sign_pubs: B64[]): void;
  /** Opens a port on the router at home, or closes it. Off until called. */
  router(on: boolean): void;
  onRouter(cb: (s: RouterState) => void): void;
  /** Finds LiOS computers in the same network and is found. Off until called. Everybody in this network then sees the device id and address. */
  nearby(on: boolean): void;
  /** A hint where a computer may be. `connect` uses what was found by itself. */
  onNearby(cb: (device: DeviceId, addresses: string[]) => void): void;
  stop(): Promise<void>;
}

const ADDRESS = /^lios1\.([A-Za-z0-9_-]{43})@(.*)$/;
export const addressText = (sign_pub: B64, at: string[]): string => `lios1.${sign_pub}@${at.join(",")}`;
/** The same ports as last time, for `bind`: the others and open invitations know them. IPv4 and IPv6 have one each. */
export const samePorts = (at: string[]): string[] => [["0.0.0.0", false], ["[::]", true]].flatMap(([ip, v6]) => { const a = at.find((x) => x.startsWith("[") === v6); return a ? [`${ip}:${a.split(":").at(-1)}`] : []; });
const PORT_TRIES = 15; // 200 ms apart: 3 s, longer than the program needs to leave
const flag = (on: boolean) => new Uint8Array([on ? 1 : 0]);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

export function irohLink(options: LinkOptions): Link { return new IrohLink(options); }

class IrohLink implements Link {
  #program: Program | null = null; #ready = Promise.withResolvers<void>(); #stopped = false; #refused = false; #failures = 0;
  /** The port of last time is taken: how often it was tried again, the wait before the next time, what the program said. */
  #asked = 0; #again: ReturnType<typeof setTimeout> | null = null; #cannot = "";
  #sign_pub = ""; #at: string[] = []; #router: RouterState = { state: "off" };
  #lines = new Map<number, LinkConnection>(); #dialling = new Map<number, { resolve(c: Connection): void; reject(e: Error): void }>(); #next = 2;
  #listener: ((c: Connection) => void) | null = null; #trusted = new Uint8Array(); #wantRouter = false; #wantNearby = false;
  #onAddresses: ((a: string[]) => void)[] = []; #onRouter: ((s: RouterState) => void)[] = []; #onNearby: ((d: DeviceId, a: string[]) => void)[] = [];
  constructor(private o: LinkOptions) { if (![32, 64].includes(o.secret.length)) throw new Error("the secret has 32 or 64 bytes"); }

  // ---- Transport ----
  async connect(peer: string): Promise<Connection> {
    if (!ADDRESS.test(peer)) throw new Error(`not an address of a LiOS computer: ${peer.slice(0, 200)}`);
    const done = Promise.withResolvers<Connection>(), id = this.#next;
    this.#next += 2;
    this.#dialling.set(id, done); this.#hold();
    this.#start().then(() => this.#ask(ASK.connect, id, new TextEncoder().encode(peer)), (e: Error) => this.#dialled(id)?.reject(e));
    return done.promise.catch((e: Error) => { throw new Error(`connect to ${peer.slice(6, 12)} failed: ${e.message}`); });
  }
  async listen(onConnection: (c: Connection) => void): Promise<{ address: string; stop(): Promise<void> }> {
    if (this.#listener) throw new Error("already listening");
    this.#listener = onConnection; this.#hold();
    try { await this.#start(); } catch (e) { this.#listener = null; this.#hold(); throw e; }
    this.#ask(ASK.listen, 0, flag(true));
    /** Takes no new connections. Open ones stay open. */
    return { address: this.address(), stop: async () => { this.#listener = null; this.#ask(ASK.listen, 0, flag(false)); this.#hold(); } };
  }

  // ---- what the screens and the host want to know ----
  addresses(): string[] { return [...this.#at]; }
  address(at = this.#at): string { return addressText(this.#sign_pub, at); }
  onAddresses(cb: (a: string[]) => void): void { this.#onAddresses.push(cb); }
  onRouter(cb: (s: RouterState) => void): void { this.#onRouter.push(cb); cb(this.#router); }
  onNearby(cb: (d: DeviceId, a: string[]) => void): void { this.#onNearby.push(cb); }
  trust(keys: B64[]): void { this.#trusted = new Uint8Array(Buffer.concat(keys.map(b64d))); if (this.#program) this.#ask(ASK.trust, 0, this.#trusted); }
  router(on: boolean): void { this.#wantRouter = on; this.#switch(ASK.router, on); }
  nearby(on: boolean): void { this.#wantNearby = on; this.#switch(ASK.nearby, on); }
  async stop(): Promise<void> {
    this.#stopped = true; this.#listener = null;
    if (this.#again) { clearTimeout(this.#again); this.#again = null; this.#ready.reject(new Error("the link was stopped")); }
    await this.#program?.stop();
  }

  // ---- the program ----
  #ask(kind: number, id: number, body?: Uint8Array): void { this.#program?.send(message(kind, id, body)); }
  #switch(kind: number, on: boolean): void {
    this.#hold();
    if (this.#program) this.#ask(kind, 0, flag(on)); // a program that is starting reads it afterwards
    else if (on) this.#start().catch((e: Error) => this.o.log?.(e.message)); // #start itself asks for what is wanted
  }
  /** The program runs from the first use on. When it dies, everything that was on is switched on again, at the same port. */
  #start(): Promise<void> {
    if (this.#stopped) return Promise.reject(new Error("the link was stopped"));
    if (this.#refused) return Promise.reject(new Error(CHANGED));
    if (!this.#program && !this.#again) {
      this.#ready = Promise.withResolvers(); this.#ready.promise.catch(() => {});
      this.#asked = 0; this.#run();
    }
    return this.#ready.promise;
  }
  #run(): void {
    const lines = [...this.#bind().map((b) => `bind=${b}`), ...(this.o.relay ? [`relay=${this.o.relay}`] : [])];
    const p = this.#program = new Program(this.o.program, this.o.secret.slice(0, 32), lines, (k, id, b) => this.#heard(k, id, b), (l) => this.o.log?.(l));
    void p.ended.then((why) => this.#died(p, why));
    this.#ask(ASK.trust, 0, this.#trusted);
    if (this.#listener) this.#ask(ASK.listen, 0, flag(true));
    if (this.#wantRouter) this.#ask(ASK.router, 0, flag(true));
    if (this.#wantNearby) this.#ask(ASK.nearby, 0, flag(true));
    this.#hold();
  }
  /** Where to listen. Any free port was good the first time; afterwards others know it. Another program has it: any free one again. */
  #bind(): string[] {
    const any = this.#asked >= PORT_TRIES, port = (v6: boolean) => (any ? undefined : this.#at.find((a) => a.startsWith("[") === v6)?.split(":").at(-1));
    if (this.o.bind) return this.o.bind.map((b) => { const [, ip, given] = /^(.*):(\d+)$/.exec(b)!; return `${ip}:${any ? 0 : port(b.startsWith("[")) ?? given}`; });
    return [[false, "0.0.0.0"], [true, "[::]"]].flatMap(([v6, ip]) => (port(v6 as boolean) ? [`${ip}:${port(v6 as boolean)}`] : []));
  }
  #died(p: Program, why: string): void {
    if (this.#program !== p) return;
    this.#program = null;
    if (this.#cannot.includes("Failed to bind") && this.#asked < PORT_TRIES && !this.#stopped) { // after a crash the old program holds the port until it has said goodbye
      this.#asked++; this.#cannot = ""; this.#again = setTimeout(() => { this.#again = null; this.#run(); }, 200); return;
    }
    if (this.#cannot) { this.o.log?.(this.#cannot); this.#ready.reject(new Error(this.#cannot)); this.#cannot = ""; }
    this.#ready.reject(new Error(why));
    for (const id of [...this.#dialling.keys()]) this.#dialled(id)?.reject(new Error(why));
    for (const c of this.#lines.values()) c.ended(why);
    this.#lines.clear();
    this.#setRouter({ state: "off" });
    if (this.#stopped) return;
    this.o.log?.(why);
    if (why === CHANGED) { this.#refused = true; this.o.refused?.(why); return; }
    if (this.#listener || this.#wantRouter || this.#wantNearby) setTimeout(() => { if (!this.#stopped) this.#start().catch(() => {}); }, Math.min(10_000, 100 * 2 ** this.#failures++));
  }
  #heard(kind: number, id: number, body: Uint8Array): void {
    if (kind === TELL.frame) this.#lines.get(id)?.received(body);
    else if (kind === TELL.sent) this.#lines.get(id)?.sent(new DataView(body.buffer).getUint32(0));
    else if (kind === TELL.file) this.#lines.get(id)?.fileCame(body);
    else if (kind === TELL.file_sent) this.#lines.get(id)?.fileSent(text(body));
    else if (kind === TELL.route) this.#lines.get(id)?.routed(text(body));
    else if (kind === TELL.open) this.#opened(id, b64e(body.subarray(0, 32)), text(body.subarray(32)));
    else if (kind === TELL.closed) {
      const c = this.#lines.get(id);
      this.#dialled(id)?.reject(new Error(text(body)));
      this.#lines.delete(id); c?.ended(text(body)); this.#hold();
    } else if (kind === TELL.state) this.#state(text(body));
    else if (kind === TELL.found) { const [device, at] = text(body).split(" ") as [string, string]; for (const cb of this.#onNearby) cb(device, at.split(",")); }
    else if (kind === TELL.failed) this.#cannot = text(body); // it ends now: #died
  }
  #opened(id: number, sign_pub: B64, seenAt: string): void {
    const c = new LinkConnection(id, deviceIdOf(sign_pub), seenAt, (m) => this.#program?.send(m));
    const dialled = this.#dialled(id);
    if (!dialled && !this.#listener) return void this.#ask(ASK.cut, id); // it came while listening stopped
    this.#lines.set(id, c); this.#hold();
    if (dialled) dialled.resolve(c); else this.#listener!(c);
  }
  #dialled(id: number) { const d = this.#dialling.get(id); this.#dialling.delete(id); this.#hold(); return d; }
  #state(s: string): void {
    const [address, router] = s.split("\n") as [string, string], [, sign_pub, at] = ADDRESS.exec(address)!;
    const now = at ? at.split(",") : [], [state, outside] = router.split(" ") as [RouterState["state"], string?];
    const changed = now.join() !== this.#at.join();
    this.#sign_pub = sign_pub!; this.#at = now;
    this.#failures = 0; this.#ready.resolve();
    if (changed) for (const cb of this.#onAddresses) cb(this.addresses());
    this.#setRouter({ state, ...(outside ? { outside } : {}) });
  }
  #setRouter(s: RouterState): void {
    if (s.state === this.#router.state && s.outside === this.#router.outside) return;
    this.#router = s; for (const cb of this.#onRouter) cb(s);
  }
  /** An idle link does not keep the process alive. */
  #hold(): void { this.#program?.hold(!!this.#listener || this.#lines.size > 0 || this.#dialling.size > 0); }
}
