// Could a computer start again from this folder? Read it from the first file on, as if nothing were known, and compare with what is here.
// The idea is LiOS Company's restore test (app/src/server/backupArchive.ts, `restoreTestBackup`): a copy nobody has opened is not a copy.
import { Database } from "bun:sqlite";
import { b64e } from "../codec.ts";
import { Folder, type Options, type Problem } from "./folder.ts";
import { ridOf } from "./format.ts";
import { FolderState } from "./state.ts";
import type { FolderKeys } from "./types.ts";

export interface Proof { /** Records that opened. */ records: number; /** Records on this disk that are in no file that opens. Those still waiting to be written are among them. */ missing: string[]; problems: Problem[] }

/** `box`: prove it for one key alone, for example the rescue key, and for what the whole team sees; otherwise with everything this computer has. Writes nothing. */
export async function proveFolder(o: Omit<Options, "state" | "fromFolder">, box?: { pub: string; secret: Uint8Array }): Promise<Proof> {
  const found = new Set<string>(), db = new Database(":memory:");
  const k = o.keys, keys: FolderKeys = !box ? k : { device: () => k.device(), sign_pub: () => k.sign_pub(), sign: (d) => k.sign(d), boxes: () => [box], team: () => null, teamKeys: () => [], older: () => [], everyone: () => k.everyone(), known: (d) => k.known(d), scopes: () => [], carriers: () => k.carriers(), readers: (x) => k.readers(x) };
  const folder = new Folder({ ...o, keys, state: FolderState.open(db), limits: { ...o.limits, was: Infinity, unknown: Infinity, unexpected: Infinity }, records: { store: "proof", after: async () => [], get: async () => [], take: async (list) => list.map((r) => { found.add(b64e(ridOf(r))); return "had"; }) } });
  try {
    const { problems } = await folder.visit({ full: true, write: false }), missing: string[] = [];
    for (let n = 0; ; ) { const some = await o.records.after(n, 1000); if (!some.length) break; for (const r of some) if (!found.has(r.id) && (!box || r.scope === "team")) missing.push(r.id); n = some.at(-1)!.n; }
    return { records: found.size, missing, problems };
  } finally { folder.close(); db.close(); }
}
