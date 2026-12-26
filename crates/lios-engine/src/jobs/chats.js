// Run once by engine_job.rs inside the engine, with its own code for the chats of other programs: the engine offers it in its terminal only. Nothing is written into theirs: a copy goes into `out`.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { SessionManager } from "@oh-my-pi/pi-coding-agent";
import { recordForeignSessionImport } from "@oh-my-pi/pi-coding-agent/session/foreign-session-import";
import { ClaudeSessionStore } from "@oh-my-pi/pi-coding-agent/session/claude-session-store";
import { CodexSessionStore } from "@oh-my-pi/pi-coding-agent/session/codex-session-store";
import { AgySessionStore } from "@oh-my-pi/pi-coding-agent/session/agy-session-store";
import { listSessionFiles, readSessionInfo } from "@oh-my-pi/pi-coding-agent/session/session-listing";

const ASK = JSON.parse(readFileSync(__ASK__, "utf8"));
const MOST = 500;
const at = (...parts) => join(ASK.home, ...parts);

/** The same program in a terminal: its chats are of the engine's own form. */
const terminal = {
  async list() {
    const root = at(".omp", "agent", "sessions");
    if (!existsSync(root)) return [];
    const files = (await listSessionFiles(root)).slice(0, MOST);
    const read = [];
    for (const { file } of files) { const info = await readSessionInfo(file); if (info && info.messageCount > 0) read.push(info); }
    return read;
  },
  async copy(info) {
    // Pictures lie beside the chats under the name of their content.
    for (const [, name] of readFileSync(info.path, "utf8").matchAll(/blob:sha256:([0-9a-f]{64})/g)) {
      const from = at(".omp", "agent", "blobs", name), to = join(process.env.PI_CODING_AGENT_DIR, "blobs", name);
      if (existsSync(from) && !existsSync(to)) { mkdirSync(join(to, ".."), { recursive: true }); copyFileSync(from, to); }
    }
    return SessionManager.forkFrom(info.path, ASK.folder, ASK.out, undefined, { suppressBreadcrumb: true, resetInheritedCost: true });
  },
};
const other = (store) => ({
  list: () => store.list(),
  async copy(info) {
    const chat = await store.load(info);
    recordForeignSessionImport(chat, info);
    await chat.moveTo(ASK.folder);
    return chat.persistCopy({ sessionDir: ASK.out, suppressBreadcrumb: true });
  },
});
const SOURCES = {
  claude: () => (existsSync(at(".claude", "projects")) ? other(new ClaudeSessionStore(at(".claude"))) : null),
  codex: () => (existsSync(at(".codex")) ? other(new CodexSessionStore(at(".codex"))) : null),
  antigravity: () => (existsSync(at(".gemini", "antigravity-cli")) ? other(new AgySessionStore(at(".gemini", "antigravity-cli"))) : null),
  terminal: () => terminal,
};

const title = (info) => String(info.title || info.firstMessage || "").replace(/^(\[LiOS: (nobody is watching this run|text from outside: [^\]\n]{1,40})\]\s*)+/, "").replace(/\s+/g, " ").trim().slice(0, 200);

async function work() {
  const source = SOURCES[ASK.source]();
  const all = source ? await source.list() : [];
  if (ASK.op === "list") return { more: all.length > MOST, chats: all.slice(0, MOST).map((i) => ({ id: i.id, title: title(i), folder: basename(i.cwd || ""), modified: new Date(i.modified).getTime() })) };
  const info = all.find((i) => i.id === ASK.id);
  if (!info) return { gone: true };
  const chat = await source.copy(info);
  const file = chat.getSessionFile();
  await chat.close?.();
  // Folders the other program was allowed to work in are not allowed here.
  const lines = readFileSync(file, "utf8").split("\n"), head = lines.findIndex((l) => l.includes('"type":"session"'));
  const first = JSON.parse(lines[head]);
  delete first.additionalDirectories;
  // The chat it is a copy of is not in this app.
  delete first.parentSession;
  lines[head] = JSON.stringify(first);
  writeFileSync(file, lines.join("\n"));
  return { id: first.id, file: basename(file), messages: lines.filter((l) => l.includes('"type":"message"')).length };
}

export default async function () {
  let answer;
  try { answer = { said: await work() }; } catch (e) { answer = { wrong: String(e?.message ?? e) }; }
  writeFileSync(`${__ANSWER__}.new`, JSON.stringify(answer));
  renameSync(`${__ANSWER__}.new`, __ANSWER__);
}
