// Run once by engine_job.rs inside the engine, with its own code for its memories: the engine has no command that lists them or takes one away.
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { resolveMemoryBackend } from "@oh-my-pi/pi-coding-agent/memory-backend/resolve";

const ASK = JSON.parse(readFileSync(__ASK__, "utf8"));
const MOST = 1000;
const STILL = "superseded_by IS NULL AND (valid_until IS NULL OR datetime(valid_until) > datetime('now'))";

const books = () => {
  const found = [], root = ASK.root;
  if (existsSync(join(root, "mnemopi.db"))) found.push({ bank: "", file: join(root, "mnemopi.db") });
  if (existsSync(join(root, "banks"))) for (const bank of readdirSync(join(root, "banks"))) if (existsSync(join(root, "banks", bank, "mnemopi.db"))) found.push({ bank, file: join(root, "banks", bank, "mnemopi.db") });
  return found;
};

function list() {
  const all = [];
  let more = 0;
  for (const { bank, file } of books()) {
    const db = new Database(file, { readonly: true });
    try {
      for (const [table, store] of [["working_memory", "said"], ["episodic_memory", "summary"]]) {
        const rows = db.query(`SELECT id, content, COALESCE(timestamp, created_at) AS at FROM ${table} WHERE ${STILL} ORDER BY at DESC LIMIT ${MOST + 1}`).all();
        if (rows.length > MOST) more++;
        for (const row of rows.slice(0, MOST)) all.push({ bank, store, id: String(row.id), text: String(row.content ?? ""), at: String(row.at ?? "") });
      }
    } finally { db.close(); }
  }
  all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return { memories: all, more: more > 0 };
}

/** The engine's own class for one book of memories. It is not among the names the engine gives to extensions, so it is looked for where its parts lie. */
async function open(session) {
  const at = /"([^"]*)\/chunks\/packages\/coding-agent\/src\/mnemopi\/backend-[^"]*"/.exec(resolveMemoryBackend.toString())?.[1];
  const name = at && readdirSync(`${at}/chunks/packages/mnemopi/src`).find((n) => /^index-\w+\.js$/.test(n));
  if (!name) throw new Error("no memory part in this version");
  const { Mnemopi } = await import(`${at}/chunks/packages/mnemopi/src/${name}`);
  const { file } = books().find((b) => b.bank === ASK.bank) ?? {};
  if (!file) return null;
  return new Mnemopi({ dbPath: file, bank: ASK.bank || "default", sessionId: session, noEmbeddings: true, reconcile: false });
}

async function change() {
  // A memory belongs to the chat it came from, and only that chat's own connection may change it.
  const { file } = books().find((b) => b.bank === ASK.bank) ?? {};
  if (!file) return { done: false };
  const table = ASK.store === "summary" ? "episodic_memory" : "working_memory";
  const look = new Database(file, { readonly: true });
  let row;
  try { row = look.query(`SELECT * FROM ${table} WHERE id = ?`).get(ASK.id); } finally { look.close(); }
  if (!row || (ASK.was !== undefined && row.content !== ASK.was)) return { done: false };
  const book = await open(row.session_id ?? "default");
  try {
    let id = null;
    if (ASK.op === "change") id = await book.remember(ASK.text, { source: row.source ?? undefined, importance: row.importance ?? undefined, scope: row.scope ?? undefined, veracity: "stated", memoryType: row.memory_type ?? undefined, extract: false, extractEntities: false });
    if (ASK.store === "summary") {
      // The engine takes no summary away; one that no longer holds is never used again. Its words go too.
      book.db.run("UPDATE episodic_memory SET valid_until = ?, content = '', binary_vector = NULL WHERE id = ?", [new Date(0).toISOString(), ASK.id]);
      book.db.run("DELETE FROM memory_embeddings WHERE memory_id = ?", [ASK.id]);
    } else if (!(await book.forget(ASK.id))) return { done: false };
    return { done: true, id };
  } finally { book.close(); }
}

//__MASK__
// Every stored word goes through the guard's mask; the pages that held the old words are overwritten.
function cleanBook(file) {
  const db = new Database(file);
  try {
    db.run("PRAGMA busy_timeout = 5000");
    db.run("PRAGMA secure_delete = ON");
    const made = db.query("SELECT name, sql FROM sqlite_master WHERE type = 'table'").all();
    const searched = made.filter((t) => /^\s*CREATE VIRTUAL TABLE/i.test(t.sql ?? "")).map((t) => t.name);
    // The tables a search index keeps for itself are written by it, not here.
    const own = (name) => name.startsWith("sqlite_") || searched.some((s) => name === s || name.startsWith(s + "_"));
    const stripped = new Map();
    const deep = (v) => typeof v === "string" ? masked(v) : Array.isArray(v) ? v.map(deep) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v;
    const clean = (text) => {
      if (/^\s*[[{]/.test(text)) { try { const was = JSON.parse(text), now = deep(was); return JSON.stringify(now) === JSON.stringify(was) ? text : JSON.stringify(now); } catch { /* words after all */ } }
      return masked(text);
    };
    const changed = [];
    for (const { name } of made) {
      if (own(name)) continue;
      const rows = db.query(`SELECT rowid AS lios_row, * FROM "${name}"`).all();
      rows: for (const row of rows) {
        for (const [column, value] of Object.entries(row)) {
          if (column === "lios_row" || column === "id" || /(_id|_at|hash)$/.test(column) || typeof value !== "string") continue;
          const now = clean(value);
          if (now === value) continue;
          // Nothing left of what the row said: the row goes.
          if (!now.trim() && /^(content|gist|fact|summary|text|object|value)$/.test(column)) {
            db.query(`DELETE FROM "${name}" WHERE rowid = ?`).run(row.lios_row);
            changed.push([name, { id: row.id }]);
            continue rows;
          }
          const write = db.query(`UPDATE "${name}" SET "${column}" = ? WHERE rowid = ?`);
          try { write.run(now, row.lios_row); } catch { write.run(now + " " + row.lios_row, row.lios_row); }
          changed.push([name, row]);
        }
      }
    }
    // What was worked out from the old words goes with them; the words are found by the search as before.
    for (const [name, row] of changed) {
      if (made.some((t) => t.name === "memory_embeddings") && row.id !== undefined) db.run("DELETE FROM memory_embeddings WHERE memory_id = ?", [String(row.id)]);
      if ("binary_vector" in row) db.query(`UPDATE "${name}" SET binary_vector = NULL WHERE rowid = ?`).run(row.lios_row);
    }
    for (const index of searched) {
      try { db.run(`INSERT INTO "${index}"("${index}") VALUES('rebuild')`); } catch (e) { if (!/no such module|not an fts|no column|may not be modified/i.test(String(e?.message))) throw e; }
    }
    db.run("VACUUM");
    const left = db.query("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (left?.busy) throw new Error("a book is in use");
  } finally { db.close(); }
}

/** Text files beside the books (summaries, learnt ways of working): the same mask, a header's own words only in their value. */
function cleanFiles(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { cleanFiles(path); continue; }
    if (!/\.(md|txt|json|jsonl|yml)$/i.test(entry.name)) continue;
    const was = readFileSync(path, "utf8"), head = /^---\n[\s\S]*?\n---\n/.exec(was)?.[0] ?? "";
    const kept = head.replace(/^(\s*(?:description|name):\s*)(.+)$/gm, (line, key, value) => { const now = masked(value); return now === value ? line : key + JSON.stringify(now.replace(/^"|"$/g, "")); });
    const now = kept + masked(was.slice(head.length));
    if (now !== was) writeFileSync(path, now);
  }
}

function cleanAll() {
  const found = [];
  const look = (dir) => { for (const e of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) { const path = join(dir, e.name); if (e.isDirectory()) look(path); else if (e.name.endsWith(".db")) found.push(path); } };
  look(ASK.root);
  found.forEach(cleanBook);
  cleanFiles(ASK.root);
  cleanFiles(ASK.skills);
  return { done: true };
}

export default async function () {
  let answer;
  try { answer = { said: ASK.op === "clean" ? cleanAll() : ASK.op === "list" ? list() : await change() }; } catch (e) { answer = { wrong: String(e?.message ?? e) }; }
  writeFileSync(`${__ANSWER__}.new`, JSON.stringify(answer));
  renameSync(`${__ANSWER__}.new`, __ANSWER__);
}
