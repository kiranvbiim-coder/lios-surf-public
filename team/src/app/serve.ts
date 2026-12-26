// The screens in a browser window of this computer, for the proof. In LiOS-Surf the same calls go through the app instead.
// Only this computer can reach it (127.0.0.1), and only its own page gets an answer. The address carries a code after the `#`, which browsers send to
// nobody; it is good once, for 30 seconds, and only the newest one. The page trades it on the live line for a secret that stays in that one window
// (sessionStorage; a cookie would go to every other server on 127.0.0.1, since cookies do not know ports).
import type { ServerWebSocket } from "bun";
import type { Start } from "./start.ts";
import type { Team } from "./team.ts";
import { call, News, partsOf } from "./window.ts";

interface Page { in?: true; room?: string; told: News }
export interface ServeOptions { port?: number; /** kept over a restart, so that open windows go on */ secret?: string; code_ms?: number }
/** `first`: a computer that is in no team yet; `use` hands over its team later, and open windows go on. */
export function serve(first: Team | Start, page: string, { port = 0, secret = crypto.randomUUID(), code_ms = 30_000 }: ServeOptions = {}) {
  let team: Team | null = "rooms" in first ? first : null, start: Start | null = "rooms" in first ? null : first;
  let code: { text: string; until: number } | null = null;
  const pages = new Set<ServerWebSocket<Page>>();
  const tell = (ws: ServerWebSocket<Page>) => {
    const news = Object.fromEntries(ws.data.told.next(partsOf(team, start?.view ?? null, ws.data.room)).map((n) => [n.part, n.value]));
    if (Object.keys(news).length) ws.send(JSON.stringify({ news }));
  };
  const all = () => { for (const ws of pages) tell(ws); }; let stop = first.subscribe(all);
  const use = (t: Team) => { stop(); team = t; start = null; stop = t.subscribe(all); for (const ws of pages) ws.send(JSON.stringify({ notes: t.allNotes() })); all(); };
  const server = Bun.serve<Page>({
    hostname: "127.0.0.1", port,
    fetch(req, s) {
      const u = new URL(req.url), here = `127.0.0.1:${s.port}`;
      if (req.headers.get("host") !== here) return new Response("no", { status: 403 });
      if (u.pathname === "/live") return req.headers.get("origin") === `http://${here}` && s.upgrade(req, { data: { told: new News() } }) ? undefined : new Response("no", { status: 403 });
      const name = u.pathname === "/" ? "index.html" : u.pathname.slice(1); if (!/^[\w.-]+$/.test(name)) return new Response("no", { status: 404 });
      return new Response(Bun.file(`${page}/${name}`), { headers: { "content-security-policy": `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://${here}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
    },
    websocket: {
      maxPayloadLength: 4 << 20,
      open(ws) { setTimeout(() => { if (!ws.data.in) ws.close(4401, "no key"); }, 5000); }, close(ws) { pages.delete(ws); },
      async message(ws, text) {
        let m: { id?: number; do: string; with: unknown[] }; try { m = JSON.parse(String(text)); if (typeof m?.do !== "string" || !Array.isArray(m.with)) return; } catch { return; } // not from our page
        if (!ws.data.in) {
          const key = String(m.with[0]), byCode = m.do === "in" && code !== null && key === code.text && performance.now() < code.until; if (byCode) code = null;
          if (!byCode && !(m.do === "in" && key === secret)) { ws.close(4401, "no key"); return; }
          ws.data.in = true; pages.add(ws); ws.send(JSON.stringify({ secret, notes: team?.allNotes() ?? {} })); tell(ws); return;
        }
        try {
          if (m.do === "room" && team) { ws.data.room = String(m.with[0]); ws.data.told.forget(`room:${ws.data.room}`); tell(ws); return; }
          if (m.do === "deleteHere" && team) { await team.deleteHere(); for (const p of [...pages]) p.close(4410, "deleted"); return; }
          const result = await call(team, start, m.do, m.with); if (m.do === "note" || m.do === "read") return; // these are not waited for
          ws.send(JSON.stringify({ id: m.id, result: result ?? null })); tell(ws);
        } catch (e) { ws.send(JSON.stringify({ id: m.id, error: (e as Error).message })); }
      },
    },
  });
  /** A fresh address, good for one opening within half a minute. */
  const link = () => { code = { text: crypto.randomUUID(), until: performance.now() + code_ms }; return `http://127.0.0.1:${server.port}/#${code.text}`; };
  return { link, use, port: server.port!, secret, stop: () => { stop(); void server.stop(true); } };
}
