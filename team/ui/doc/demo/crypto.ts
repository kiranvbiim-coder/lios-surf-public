// SHA-256 for the demo page in place of node:crypto, which src/live uses. (In LiOS-Surf the hash comes from the host.)
import { digest as sha256 } from "lib0/hash/sha256";

/** With what src/codec.ts and src/live ask of Node's Buffer; a piece cut out of one is one too. */
export function createHash(_: "sha256") {
  const parts: Uint8Array[] = [];
  const h = {
    update(b: Uint8Array | string) { parts.push(typeof b === "string" ? new TextEncoder().encode(b) : b); return h; },
    digest(as?: "base64url" | "hex") {
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
      const out = sha256(all);
      if (as === "hex") return [...out].map((x) => x.toString(16).padStart(2, "0")).join("");
      if (as === "base64url") return btoa(String.fromCharCode(...out)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      return new Bytes(out);
    },
  };
  return h;
}

class Bytes extends Uint8Array {
  private get v() { return new DataView(this.buffer, this.byteOffset, this.length); }
  writeUInt16BE(x: number, at: number): void { this.v.setUint16(at, x); } writeUInt32BE(x: number, at: number): void { this.v.setUint32(at, x); }
  readUInt16BE(at: number): number { return this.v.getUint16(at); } readUInt32BE(at: number): number { return this.v.getUint32(at); }
  override toString(as?: string): string { return as === "base64url" ? btoa(Array.from(this, (x) => String.fromCharCode(x)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : new TextDecoder().decode(this); }
}
if (!("Buffer" in globalThis)) Object.assign(globalThis, { Buffer: {
  alloc: (n: number) => new Bytes(n),
  from: (x: string | Uint8Array | ArrayBuffer, as?: string | number, length?: number) => x instanceof ArrayBuffer ? new Bytes(x, as as number, length) : new Bytes(typeof x !== "string" ? x : as === "base64url" ? Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)) : new TextEncoder().encode(x)),
  concat: (parts: Uint8Array[]) => { const all = new Bytes(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } return all; },
  compare: (a: Uint8Array, b: Uint8Array) => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1; return a.length - b.length; },
} });
