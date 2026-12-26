// lios-link gets this computer's secret key. So it is started only if the file that ran is the one whose sum LiOS-Surf gave. Any program of the same person may swap a
// file, and swap it back a moment later, so a look before the start proves nothing by itself. What does: the file, and every folder above it that this person could
// rename, look the same just before the sum was taken and just after the start, the time of their last change included. That time is the system's: a write, a rename,
// even one that is undone, sets it to now, and nobody but the administrator can set it back. Nothing is copied: a copy would lie where every program of the person may write.
import { createHash } from "node:crypto";
import { accessSync, constants, lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname } from "node:path";

/** `sha256` in hex. */
export interface Proven { path: string; sha256: string }
export const CHANGED = "A part of LiOS was changed on this computer. Install LiOS again.";
/** An update nearby, or somebody at work: tried so often. */
const TRIES = 5;
/** Two changes within one tick of the disk's clock carry the same time (4 ms on ext4, a second on some disks). So whatever changed less than so many ms ago is left alone until then. */
const YOUNG = 1100;

const sumOf = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
function look(path: string, folder: boolean): { trace: string; at: number } {
  const s = lstatSync(path, { bigint: true }); if (folder ? !s.isDirectory() : !s.isFile()) throw new Error("not what it was");
  return { trace: `${s.dev} ${s.ino} ${s.size} ${s.mode} ${s.mtimeNs} ${s.ctimeNs}`, at: Number(s.ctimeMs) };
}
/** Whoever may write in a folder may rename what lies in it, and the owner of a folder may give himself that right. `access` asks the system, so lists of further rights count too. */
const mayRenameIn = (folder: string): boolean => { if (lstatSync(folder).uid === process.getuid?.()) return true; try { accessSync(folder, constants.W_OK); return true; } catch { return false; } };
/** `path` without links in it. On Windows only the folder it lies in counts: who may rename there can't be asked this way. Never tried there. */
function traces(path: string): { trace: string; at: number } {
  const all = [look(path, false)];
  for (let at = dirname(path); at !== dirname(at); at = dirname(at)) { if (process.platform === "win32" ? at === dirname(path) : mayRenameIn(dirname(at))) all.push(look(at, true)); }
  return { trace: all.map((a) => a.trace).join("\n"), at: Math.max(...all.map((a) => a.at)) };
}

/** Starts it, or null: it is another one, or it would not hold still. `start` has to come back only when the system has taken the file in, as `spawn` does. */
export function startProven<P>(file: Proven, start: (path: string) => P, end: (p: P) => void): P | null {
  for (let n = 0; n < TRIES; n++) {
    let path: string, was: string;
    try {
      path = realpathSync(file.path); let now = traces(path);
      for (let left = now.at + YOUNG - Date.now(); left > 0 && left <= YOUNG; left = now.at + YOUNG - Date.now()) { if (n++ >= TRIES) return null; Bun.sleepSync(left); path = realpathSync(file.path); now = traces(path); }
      was = now.trace;
      if (sumOf(readFileSync(path)) !== file.sha256) return null;
    } catch { return null; }
    const p = start(path); let is = ""; try { is = traces(path).trace; } catch { /* gone by now */ }
    if (is === was) return p;
    end(p);
  }
  return null;
}
/** Read once and never again: nothing can be swapped any more. For a script, which needs no file of its own to run. */
export function scriptProven(file: Proven): string {
  let bytes: Uint8Array<ArrayBuffer>; try { bytes = new Uint8Array(readFileSync(file.path)); } catch { throw new Error(CHANGED); }
  if (sumOf(bytes) !== file.sha256) throw new Error(CHANGED);
  return URL.createObjectURL(new Blob([bytes], { type: "text/javascript" }));
}
/** Only whether it is the right one now, to say so early. */
export function isProven(file: Proven): boolean { try { return sumOf(readFileSync(file.path)) === file.sha256; } catch { return false; } }
