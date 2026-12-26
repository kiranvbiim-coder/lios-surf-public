// The last step of "Saved here": pushing the drive's own cache to the disk itself.
// Why this exists: on macOS Bun loads Apple's SQLite, whose `fullfsync=ON` issues F_BARRIERFSYNC (85), not F_FULLFSYNC (51).
// A barrier keeps the order but lets the last commits vanish in a power cut. A stock SQLite makes the F_FULLFSYNC call itself.
import { fsyncSync } from "node:fs";
import { dlopen, FFIType } from "bun:ffi";

/** full: on the disk itself. barrier: ordered, but the newest commits can be lost in a power cut. fsync: what the system's fsync gives (on Linux that includes the drive cache). */
export type Durability = "full" | "barrier" | "fsync";
export interface Flusher { durability: Durability; /** 0 = done */ flush(fd: number): number }

const F_FULLFSYNC = 51;

export function systemFlusher(platform: string = process.platform, open: typeof dlopen = dlopen): Flusher {
  const plain = (fd: number) => (fsyncSync(fd), 0);
  if (platform !== "darwin") return { durability: "fsync", flush: plain };
  try {
    const { fcntl } = open("libSystem.B.dylib", { fcntl: { args: [FFIType.i32, FFIType.i32, FFIType.i32], returns: FFIType.i32 } }).symbols;
    return { durability: "full", flush: (fd) => fcntl(fd, F_FULLFSYNC, 0) };
  } catch {
    return { durability: "barrier", flush: plain };
  }
}
