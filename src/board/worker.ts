// A large sheet is read away from the window, which stays alive and can stop it.
import { readTables, type HowRead } from "./read";

self.onmessage = (e: MessageEvent<{ name: string; bytes: Uint8Array; how: Record<string, HowRead> }>) => {
  try { self.postMessage({ tables: readTables(e.data.name, e.data.bytes, e.data.how) }); }
  catch (error) { self.postMessage({ problem: error instanceof Error ? error.message : String(error) }); }
};
