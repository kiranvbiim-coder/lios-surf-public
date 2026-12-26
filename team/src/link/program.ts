// The Rust program (link/) and the pipe to it. Both ends stop when the pipe breaks, so neither outlives the other.
// One message: `u32 length ‖ u8 kind ‖ u32 id ‖ bytes`, big-endian. `id` names a connection, or is 0. The kinds are those of link/src/main.rs.
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { MAX_FRAME_BYTES } from "../contract.ts";
import { concat } from "../codec.ts";
import { CHANGED, startProven, type Proven } from "./proven.ts";

export const ASK = { start: 1, listen: 2, router: 3, nearby: 4, trust: 5, connect: 6, frame: 7, took: 8, close: 9, cut: 10, file: 11, took_file: 12 } as const;
export const TELL = { state: 1, failed: 2, found: 3, open: 4, frame: 5, sent: 6, closed: 7, file: 8, file_sent: 9, route: 10 } as const;
const HEAD = 9;

export type Heard = (kind: number, id: number, body: Uint8Array) => void;

export function message(kind: number, id: number, body: Uint8Array = new Uint8Array()): Uint8Array {
  const m = new Uint8Array(HEAD + body.length), v = new DataView(m.buffer);
  v.setUint32(0, 5 + body.length); m[4] = kind; v.setUint32(5, id); m.set(body, HEAD);
  return m;
}

/** Any split of the pipe's bytes back into messages. `body` is a piece of memory of its own. */
export function reader(heard: Heard): (chunk: Uint8Array) => void {
  const head = new Uint8Array(HEAD), v = new DataView(head.buffer);
  let have = 0, body: Uint8Array | null = null;
  return (chunk) => {
    for (let at = 0; at < chunk.length || (body !== null && have === body.length);) {
      const to: Uint8Array = body ?? head, n = Math.min(to.length - have, chunk.length - at);
      to.set(chunk.subarray(at, at + n), have); have += n; at += n;
      if (have < to.length) return;
      have = 0;
      if (body) { const b = body; body = null; heard(head[4]!, v.getUint32(5), b); continue; }
      const size = v.getUint32(0) - 5;
      if (size < 0 || size > MAX_FRAME_BYTES) throw new Error(`the link program sent a message of ${size} bytes`);
      body = new Uint8Array(size);
    }
  };
}

/** `node:child_process`, not `Bun.spawn`: there an idle pipe that is being read keeps the process alive for ever (Bun 1.4.4). */
export class Program {
  readonly #proc: ChildProcessByStdio<Writable, Readable, Readable> | null;
  /** Told once, after the last message. */
  readonly ended: Promise<string>;
  /** A bare path is started as it is: development and tests. */
  constructor(program: string | Proven, seed: Uint8Array, options: string[], heard: Heard, log: (line: string) => void) {
    // Nothing of our environment: no proxy setting may send the link elsewhere. Windows needs SystemRoot for its network.
    const env = process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {};
    const start = (path: string) => spawn(path, [], { stdio: ["pipe", "pipe", "pipe"], env, windowsHide: true });
    const proc = this.#proc = typeof program === "string" ? start(program) : startProven(program, start, (p) => { p.on("error", () => {}); p.stdin.on("error", () => {}); p.kill("SIGKILL"); });
    if (!proc) { this.ended = Promise.resolve(CHANGED); return; }
    let why = "";
    this.ended = new Promise((done) => {
      proc.on("error", (e) => done(`the link program cannot be started: ${e.message}`));
      proc.on("close", (code, signal) => done(why || `the link program stopped (${signal ?? code})`));
    });
    if (proc.pid === undefined) return; // not started: `ended` tells
    const read = reader(heard);
    proc.stdout.on("data", (c: Uint8Array) => { try { read(c); } catch (e) { why ||= (e as Error).message; this.kill(); } });
    proc.stderr.on("data", (c: Uint8Array) => log(new TextDecoder().decode(c).trimEnd()));
    for (const pipe of [proc.stdout, proc.stderr] as unknown as { unref(): void }[]) pipe.unref(); // see `hold`
    proc.stdin.on("error", () => {}); // gone: `ended` tells
    this.send(message(ASK.start, 0, concat(seed, new TextEncoder().encode(options.join("\n"))))); // the key goes through the pipe, where no other process sees it
  }
  send(m: Uint8Array): void { if (this.#proc?.stdin?.writable) this.#proc.stdin.write(m); }
  /** Ends the pipe: the program tells the others and leaves. */
  async stop(): Promise<void> { this.#proc?.stdin?.end(); const t = setTimeout(() => this.kill(), 3000); await this.ended; clearTimeout(t); }
  kill(): void { this.#proc?.kill("SIGKILL"); }
  /** Whether this process stays alive for the program's sake. */
  hold(on: boolean): void { if (on) this.#proc?.ref(); else this.#proc?.unref(); }
}
