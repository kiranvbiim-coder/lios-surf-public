// Sends the pieces of one file, one after the other, and waits while there is no direct line. What a piece looks like is the files slice's business;
// it has to say which piece it is, since one that was cut off is sent again and may arrive twice.
import { type LinkConnection, WaitsForDirect } from "./connection.ts";

/** `waiting(true)`: the screen says FILE_WAITS. Ends with an error only when the connection does; then go on with a new one from the piece that failed. */
export async function sendPieces(c: LinkConnection, pieces: AsyncIterable<Uint8Array> | Iterable<Uint8Array>, o: { over_relay?: boolean; waiting?: (yes: boolean) => void } = {}): Promise<void> {
  let wake = () => {}; c.onRoute(() => wake()); c.onClosed(() => wake());
  for await (const p of pieces) for (let sent = false; !sent;) {
    const changed = new Promise<void>((r) => { wake = r; });
    try { await c.sendFile(p, o); sent = true; } catch (e) {
      if (!(e instanceof WaitsForDirect)) throw e;
      o.waiting?.(true); await Promise.race([changed, Bun.sleep(c.route === "direct" ? 100 : 60_000)]); o.waiting?.(false);
    }
  }
}
