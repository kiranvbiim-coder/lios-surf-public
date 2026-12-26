// The built Suite, on the engine as it runs inside LiOS: the app behind the guard (and the macOS wall), and the AI's door to it. Three cases
// the app must do on this runtime (save a bill, backup and restore, and what the AI does), with made-up data.
//   node suites/bills/cases.mjs <built suite folder> <engine program>
import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { randomBytes } from "node:crypto";

const [suite, engine] = process.argv.slice(2).map((p) => realpathSync(p));
const layerSource = join(dirname(fileURLToPath(import.meta.url)), "../../crates/lios-engine/src/suite_app");
const root = realpathSync(mkdtempSync(join(tmpdir(), "lios-bills-")));
const data = join(root, "bills"), layer = join(root, ".run", "bills");
for (const d of [data, join(data, "data"), join(layer, "home"), join(layer, "tmp")]) mkdirSync(d, { recursive: true });
writeFileSync(join(layer, "guard.js"), readFileSync(join(layerSource, "guard.js")));
writeFileSync(join(layer, "wall.sb"), readFileSync(join(layerSource, "wall.sb")));
const port = await new Promise((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port: p } = s.address(); s.close(() => done(p)); }); });
writeFileSync(join(data, "data/port.txt"), String(port));
const key = randomBytes(32).toString("hex");
const app = join(suite, "app");
const env = { BUN_BE_BUN: "1", LIOS_ENDS_WITH_STDIN: "1", FGSB_HOME: data, HOME: join(layer, "home"), TMPDIR: join(layer, "tmp"), LANG: "en_US.UTF-8" };
const run = [engine, "--preload", join(layer, "guard.js"), "server.js"];
const walled = process.platform === "darwin"
  ? ["/usr/bin/sandbox-exec", ...Object.entries({ ENGINE: engine, APP: app, DATA: data, LAYER: layer, HOME: realpathSync(homedir()) }).flatMap(([k, v]) => ["-D", `${k}=${v}`]), "-f", join(layer, "wall.sb"), ...run]
  : run;
const server = spawn(walled[0], walled.slice(1), { cwd: app, env, stdio: ["pipe", "pipe", "pipe"] });
let log = "";
server.stdout.on("data", (d) => { log += d; });
server.stderr.on("data", (d) => { log += d; });
server.stdin.write(`${key}\n`);

let failed = 0;
const check = (name, ok, more = "") => { console.log(`${ok ? "pass" : "FAIL"}  ${name}${ok ? "" : `  ${more}`}`); if (!ok) failed++; };
const api = async (path, method = "GET", body, keyed = true) => {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { ...(keyed ? { "x-lios-key": key } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: r.status, json, text };
};
for (let i = 0; i < 100; i++) { if (await api("/api/bills").then((r) => r.status === 200, () => false)) break; await new Promise((r) => setTimeout(r, 200)); }

check("answers with the key", (await api("/")).status === 200, log);
check("403 without the key", (await api("/api/bills", "GET", undefined, false)).status === 403);

const bill = { id: "INV/T/0001", invoiceNumber: "INV/T/0001", invoiceDate: "2026-05-04", clientName: "Lakshmi Stores", invoiceType: "tax-invoice", currency: "INR", totalAmount: 1416, totalTaxAmount: 216, status: "unpaid", paidAmount: 0, data: { items: [{ name: "Rice bag", quantity: 1, rate: 1200, taxPercent: 18 }] } };
check("a bill is saved", (await api("/api/bills", "POST", bill)).status === 200);
check("and read back", (await api("/api/bills")).json?.[0]?.totalAmount === 1416);
const backup = await api("/api/export");
check("a backup holds it", backup.status === 200 && backup.text.includes("Lakshmi Stores"), backup.text.slice(0, 200));
await api("/api/bills/INV%2FT%2F0001?permanent=1", "DELETE");
check("deleted", (await api("/api/bills")).json?.length === 0);
const restored = await api("/api/import", "POST", backup.json);
check("the backup brings it back", restored.status === 200 && (await api("/api/bills")).json?.[0]?.id === "INV/T/0001", restored.text.slice(0, 200));

writeFileSync(join(layer, "door.json"), JSON.stringify({ port, key }));
const door = spawn(engine, [join(suite, "door.js")], { env: { BUN_BE_BUN: "1", LIOS_MODULE_DIR: suite, LIOS_MODULE_DATA: data, LIOS_MODULE_ID: "bills" }, stdio: ["pipe", "pipe", "inherit"] });
let buffer = "";
const waiting = new Map();
door.stdout.on("data", (d) => { buffer += d; let at; while ((at = buffer.indexOf("\n")) >= 0) { const m = JSON.parse(buffer.slice(0, at)); buffer = buffer.slice(at + 1); waiting.get(m.id)?.(m); } });
let next = 0;
const ask = (method, params) => new Promise((done) => { const id = ++next; waiting.set(id, done); door.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); });
const tool = async (name, args) => { const m = await ask("tools/call", { name, arguments: args }); const text = m.result.content[0].text; return m.result.isError ? { error: text } : JSON.parse(text); };
await ask("initialize", {});
const manifest = JSON.parse(readFileSync(join(suite, "module.json"), "utf8"));
const offered = (await ask("tools/list")).result.tools.map((t) => t.name).sort();
check("the door offers the manifest's tools and no others", JSON.stringify(offered) === JSON.stringify(Object.keys(manifest.tools).sort()), offered.join());
const added = await tool("save_client", { name: "Gupta Traders", phone: "9800000000" });
await tool("save_client", { id: added.id, city: "Pune" });
const clients = await tool("list_clients", { search: "gupta" });
check("a client added and changed keeps what was not given", clients.rows?.[0]?.phone === "9800000000" && clients.rows?.[0]?.city === "Pune", JSON.stringify(clients));
check("bills are listed", (await tool("list_bills", { search: "lakshmi" })).rows?.[0]?.id === "INV/T/0001");
check("one bill opens", (await tool("get_bill", { id: "INV/T/0001" })).data?.items?.[0]?.name === "Rice bag");
check("a bill goes to the bin, not away", (await tool("bin_bill", { id: "INV/T/0001" })).moved_to_bin === true && (await api("/api/trash")).text.includes("INV/T/0001"));
check("a missing name is said", /Say the name/.test((await tool("save_product", {})).error ?? ""));

door.kill();
server.stdin.end();
const ended = await new Promise((done) => { server.on("exit", () => done(true)); setTimeout(() => done(false), 4000); });
check("the app ends when LiOS does", ended);
if (!ended) server.kill("SIGKILL");
rmSync(root, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
