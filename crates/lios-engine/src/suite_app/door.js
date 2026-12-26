// The AI's door to a Suite that is an app of its own: a tool server (lios-gateway starts it like any Suite's) that does what the Suite's
// actions.json names through the running app's own addresses. Where the app is and its key are in the data folder, written by LiOS at
// each start. The same for every app; a copy stands in the Suite as door.js.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

const actions = JSON.parse(fs.readFileSync(path.join(process.env.LIOS_MODULE_DIR ?? __dirname, "actions.json"), "utf8"));
const MOST_LISTED = 100;

const schemaOf = (a) => {
  const properties = {};
  for (const [name, type] of Object.entries(a.args ?? {})) properties[name] = { type };
  if (a.list) Object.assign(properties, { search: { type: "string" }, limit: { type: "number" } });
  if (a.save || a.one || a.bin) properties.id = { type: "string" };
  return { type: "object", properties, required: a.save ? [] : a.required ?? [], additionalProperties: false };
};

async function call(route, method = "GET", body) {
  let door;
  try { door = JSON.parse(fs.readFileSync(path.join(process.env.LIOS_MODULE_DATA, "..", ".run", process.env.LIOS_MODULE_ID, "door.json"), "utf8")); }
  catch { throw new Error("The app is not running. Ask the person to open its tab once, then try again."); }
  const answer = await fetch(`http://127.0.0.1:${door.port}${route}`, { method, headers: { "x-lios-key": door.key, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: "error" })
    .catch(() => { throw new Error("The app is not running. Ask the person to open its tab once, then try again."); });
  const text = await answer.text();
  if (!answer.ok) {
    let why = text.slice(0, 300);
    try { why = JSON.parse(text).error ?? why; } catch { /* plain words */ }
    throw new Error(`The app said no: ${why}`);
  }
  return text ? JSON.parse(text) : {};
}

const found = async (route, id) => (await call(route)).find((r) => r.id === id);

async function run(name, input) {
  const a = actions[name];
  if (!a) throw new Error("There is no such action.");
  // A change names only what changes; a new record needs all it must have.
  if (!(a.save && input.id)) for (const needed of a.required ?? []) if (input[needed] === undefined || input[needed] === "") throw new Error(`Say the ${needed}.`);
  if (a.list) {
    let rows = await call(a.list);
    const words = String(input.search ?? "").toLowerCase();
    if (words) rows = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(words));
    const limit = Math.min(Math.max(Number(input.limit) || MOST_LISTED, 1), MOST_LISTED);
    const shown = rows.slice(0, limit).map((r) => (a.fields ? Object.fromEntries(a.fields.map((f) => [f, r[f]])) : r));
    return { count: rows.length, shown: shown.length, rows: shown };
  }
  if (a.one) {
    const row = await found(a.one, input.id);
    if (!row) throw new Error("There is no record with that id.");
    return row;
  }
  if (a.save) {
    const fields = Object.fromEntries(Object.keys(a.args).filter((f) => input[f] !== undefined).map((f) => [f, input[f]]));
    let record = fields;
    if (input.id) {
      const before = await found(a.save, input.id);
      if (!before) throw new Error("There is no record with that id.");
      record = { ...before, ...fields };
    }
    const saved = await call(a.save, "POST", record);
    return { saved: true, id: saved.id ?? input.id };
  }
  if (!(await found(a.bin, input.id))) throw new Error("There is no record with that id.");
  await call(`${a.bin}/${encodeURIComponent(input.id)}`, "DELETE");
  return { moved_to_bin: true, id: input.id };
}

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return;
  if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "door", version: "1" } } });
  else if (m.method === "tools/list") send({ id: m.id, result: { tools: Object.entries(actions).map(([name, a]) => ({ name, description: a.description, inputSchema: schemaOf(a) })) } });
  else if (m.method === "tools/call") {
    try { send({ id: m.id, result: { content: [{ type: "text", text: JSON.stringify(await run(m.params.name, m.params.arguments ?? {})) }] } }); }
    catch (e) { send({ id: m.id, result: { isError: true, content: [{ type: "text", text: e.message }] } }); }
  } else if (m.method === "ping") send({ id: m.id, result: {} });
  else send({ id: m.id, error: { code: -32601, message: "Unknown method" } });
});
