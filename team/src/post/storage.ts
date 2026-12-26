// The post office as one more storage of the shared folder (src/folder): the same sealed files under the same names, with news at once instead of a look every
// few minutes. A file is created and never changed; a list is whole or an error, since a file that is missing from it counts as lost.
import type { SharedEntry, SharedStorage } from "../contract.ts";
import { parseName } from "../folder/names.ts";
import { NameTaken, type ReadsStart } from "../folder/types.ts";
import { Refused, type PostClient } from "./client.ts";

/** A file at most 4 MiB there (server/post): so much of the records go into one file, and into one pack. */
export const POST_LIMITS = { batch: 3 << 20, pack: 3 << 20 };
const FIRST_PAUSE = 1000, LONGEST_PAUSE = 60_000;

const entry = (x: unknown): x is SharedEntry => { const e = x as SharedEntry; return typeof e?.path === "string" && typeof e.size === "number" && typeof e.version === "string"; };

export class PostStorage implements SharedStorage, ReadsStart {
  constructor(readonly client: PostClient, readonly space: string) {}
  #file(path: string): string { return `file?${new URLSearchParams({ space: this.space, name: path })}`; }
  async list(prefix: string): Promise<SharedEntry[]> {
    const all = await this.client.call<unknown>("list", { space: this.space, prefix });
    if (!Array.isArray(all) || !all.every(entry)) throw new Error("the post office did not answer with a list");
    return all.filter((e) => parseName(e.path));
  }
  async read(path: string, most = Infinity): Promise<{ bytes: Uint8Array; version: string } | null> {
    const response = await this.client.request(this.#file(path), { method: "GET" }).catch((e) => { if (e instanceof Refused && e.status === 404) return null; throw e; });
    if (!response) return null;
    if (Number(response.headers.get("content-length") ?? 0) > most) { await response.body?.cancel(); return null; }
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length > most ? null : { bytes, version: String(bytes.length) };
  }
  async save(path: string, bytes: Uint8Array): Promise<{ version: string }> {
    if (parseName(path)?.path !== path) throw new RangeError(`not a name of ours: ${path}`);
    try { await this.client.request(this.#file(path), { method: "PUT", body: bytes as BodyInit }); } catch (e) { if (e instanceof Refused && e.status === 409) throw new NameTaken(path); throw e; }
    return { version: String(bytes.length) };
  }
  /** Says what is new as soon as the post office tells of it. A line that broke is made again, and then everything not told yet is told. */
  notice(prefix: string, cb: (e: SharedEntry) => void): () => void {
    const told = new Set<string>();
    let socket: WebSocket | null = null, later: ReturnType<typeof setTimeout> | null = null, pause = FIRST_PAUSE, over = false;
    const look = () => void this.list(prefix).then((all) => { if (!over) for (const e of all) if (!told.has(e.path)) { told.add(e.path); cb(e); } }, () => {}); // the folder's own look finds it too
    const again = () => { if (over || later) return; later = setTimeout(() => { later = null; void connect(); }, pause); pause = Math.min(pause * 2, LONGEST_PAUSE); };
    const connect = async () => {
      try {
        const authorization = `Bearer ${await this.client.token()}`;
        if (over) return;
        // Bun's WebSocket takes headers; the types of a browser do not know that.
        const Line = WebSocket as unknown as new (url: string, options: { headers: Record<string, string> }) => WebSocket;
        socket = new Line(`${this.client.url.replace(/^http/, "ws")}/news`, { headers: { authorization } });
        socket.onopen = () => { pause = FIRST_PAUSE; look(); };
        socket.onmessage = (m) => { try { if ((JSON.parse(String(m.data)) as { space?: unknown }).space === this.space) look(); } catch { /* not for us */ } };
        socket.onclose = again;
      } catch { again(); }
    };
    void connect();
    return () => { over = true; if (later) clearTimeout(later); socket?.close(); };
  }
  /** Nothing here needs one (contract 8.2). */
  async lock(): Promise<null> { return null; }
}
