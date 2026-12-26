// One connection as the contract wants it. The network, the keys and the frames' lengths are the program's work; here are waiting and order.
import { MAX_FRAME_BYTES, type Connection, type DeviceId, type Frame } from "../contract.ts";
import { ASK, message } from "./program.ts";

const CLOSE_TIMEOUT_MS = 2000;
/** Bytes given to the program and not yet taken by the network. The same as ROOM in link/src/main.rs, which holds back the other direction. */
const ROOM = 2 * MAX_FRAME_BYTES;

/** The words for the screen, and the error of a piece that did not go. */
export const FILE_WAITS = "This file waits for a direct connection.";
export class WaitsForDirect extends Error { constructor() { super(FILE_WAITS); this.name = "WaitsForDirect"; } }

interface Out { bytes: Uint8Array; size: number; resolve(): void; reject(e: Error): void }

export class LinkConnection implements Connection {
  #waiting: Out[] = []; #given: Out[] = []; #room = ROOM;
  #in: Frame[] = [];
  #receiver: ((f: Frame) => void) | null = null;
  #delivering = false;
  #closing: string | null = null; #told = false;
  #closed: string | null = null;
  #tellClosed = false;
  #onClosed: ((reason: string) => void)[] = [];
  #timer: Timer | undefined;

  #onRoute: (() => void)[] = [];
  #files: { resolve(): void; reject(e: Error): void }[] = []; #onFile: ((piece: Uint8Array) => void) | null = null; #early: Uint8Array[] = [];

  constructor(readonly id: number, readonly remote: DeviceId, private at: string, private out: (m: Uint8Array) => void) {}

  // ---- how it runs ----
  /** Where the other computer's packets come from now, or "relay". */
  get seenAt(): string { return this.at; }
  /** A direct line that broke counts as direct until that is noticed, at most 15 seconds. */
  get route(): "direct" | "relay" { return this.at === "relay" ? "relay" : "direct"; }
  /** Told when `route` or `seenAt` changed. */
  onRoute(cb: () => void): void { this.#onRoute.push(cb); }

  // ---- pieces of files, beside the frames, which go first ----
  /** Resolves when the whole piece has arrived at the other computer. That it is saved there, only the other side can say. Not over a relay, unless asked: then it rejects with WaitsForDirect, also in the middle, and the
   *  piece has to be sent again, whole. It may then arrive twice: each piece has to say what it is. Only between computers of the team. */
  async sendFile(piece: Uint8Array, { over_relay = false } = {}): Promise<void> {
    if (piece.length === 0 || piece.length > MAX_FRAME_BYTES) throw new Error(`a piece has 1 to ${MAX_FRAME_BYTES} bytes, not ${piece.length}`);
    if (this.#closed !== null || this.#closing !== null) throw new Error(`connection is closed: ${this.#closed ?? this.#closing}`);
    const body = new Uint8Array(piece.length + 1); body[0] = over_relay ? 1 : 0; body.set(piece, 1);
    await new Promise<void>((resolve, reject) => { this.#files.push({ resolve, reject }); this.out(message(ASK.file, this.id, body)); });
  }
  onFile(cb: (piece: Uint8Array) => void): void { this.#onFile = cb; for (const p of this.#early.splice(0)) this.#piece(p); }
  #piece(p: Uint8Array): void {
    if (!this.#onFile) { this.#early.push(p); return; } // at most 8 MiB: more only comes after `took_file`
    const took = new Uint8Array(4); new DataView(took.buffer).setUint32(0, p.length);
    this.#onFile(p); if (this.#closed === null) this.out(message(ASK.took_file, this.id, took));
  }
  fileCame(p: Uint8Array): void { if (this.#closed === null) this.#piece(p); }
  fileSent(why: string): void { const f = this.#files.shift(); if (!why) f?.resolve(); else f?.reject(why.startsWith("waits") ? new WaitsForDirect() : new Error(why)); }
  routed(at: string): void { this.at = at; for (const cb of this.#onRoute) cb(); }

  // ---- Connection ----
  /** Resolves when the network has taken all bytes. That is not delivery. Copies, so the caller may use `frame` again at once. */
  async send(frame: Frame): Promise<void> {
    if (frame.length === 0) throw new Error("empty frame");
    if (frame.length > MAX_FRAME_BYTES) throw new Error(`frame of ${frame.length} bytes is over the limit of ${MAX_FRAME_BYTES}`);
    if (this.#closed !== null || this.#closing !== null) throw new Error(`connection is closed: ${this.#closed ?? this.#closing}`);
    const bytes = message(ASK.frame, this.id, frame);
    await new Promise<void>((resolve, reject) => { this.#waiting.push({ bytes, size: frame.length, resolve, reject }); this.#pump(); });
  }
  onReceive(cb: (frame: Frame) => void): void {
    if (this.#receiver) throw new Error("onReceive is already set");
    this.#receiver = cb;
    queueMicrotask(() => this.#deliver());
  }
  onClosed(cb: (reason: string) => void): void {
    this.#onClosed.push(cb);
    if (this.#closed !== null && !this.#tellClosed) queueMicrotask(() => cb(this.#closed!));
  }
  /** What was given to send() goes first (for up to 2 s), then the connection closes. */
  close(reason = "closed on this side"): Promise<void> {
    if (this.#closed !== null) return Promise.resolve();
    const done = new Promise<void>((r) => this.onClosed(() => r()));
    if (this.#closing === null) {
      this.#closing = reason;
      this.#timer = setTimeout(() => this.abort(`${reason} (unsent frames were dropped: the peer was not reading)`), CLOSE_TIMEOUT_MS);
      this.#pump();
    }
    return done;
  }
  /** Cuts now, whatever is on the way. */
  abort(reason: string): void {
    if (this.#closed !== null) return;
    this.out(message(ASK.cut, this.id));
    this.ended(reason);
  }

  // ---- from the program ----
  received(f: Frame): void { if (this.#closing === null && this.#closed === null) { this.#in.push(f); this.#deliver(); } }
  sent(bytes: number): void { this.#room += bytes; this.#given.shift()?.resolve(); this.#pump(); }
  ended(why: string): void {
    if (this.#closed !== null) return;
    const reason = this.#closed = why || (this.#closing ?? "closed on this side");
    clearTimeout(this.#timer);
    for (const o of [...this.#given.splice(0), ...this.#waiting.splice(0)]) o.reject(new Error(`connection closed before the frame was sent: ${reason}`));
    for (const f of this.#files.splice(0)) f.reject(new Error(`connection closed: ${reason}`));
    this.#tellClosed = true;
    this.#deliver();
  }

  // ---- inside ----
  #pump(): void {
    if (this.#closed !== null) return;
    while (this.#waiting.length && this.#waiting[0]!.size <= this.#room) {
      const o = this.#waiting.shift()!;
      this.#room -= o.size; this.#given.push(o);
      this.out(o.bytes); o.bytes = EMPTY;
    }
    if (this.#closing !== null && !this.#told && !this.#waiting.length) { this.#told = true; this.out(message(ASK.close, this.id)); }
  }
  /** Frames first, in order; then the one closed notice. */
  #deliver(): void {
    if (this.#delivering) return;
    this.#delivering = true;
    while (this.#receiver && this.#in.length) {
      const f = this.#in.shift()!, took = new Uint8Array(4);
      new DataView(took.buffer).setUint32(0, f.length);
      try { this.#receiver(f); } catch (e) { this.#in = []; this.abort(`receiver failed: ${(e as Error)?.message ?? e}`); }
      if (this.#closed === null) this.out(message(ASK.took, this.id, took));
    }
    this.#delivering = false;
    if (this.#tellClosed) { this.#tellClosed = false; for (const cb of this.#onClosed) cb(this.#closed!); }
  }
}
const EMPTY = new Uint8Array();
