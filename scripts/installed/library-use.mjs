// What one saved chat says about the library: whether the AI opened the index, which skills it opened, which agents it started, and how many
// tokens its first request was. Reads the engine's own session file (one JSON per line); nothing is asked of the model.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** The newest saved chat of the run whose text holds `words` (the start of the message). Helpers' own files are in subfolders beside it and hold it only when quoted, so the shallowest wins. */
export function newestSession(data, words) {
  const found = [];
  const walk = (dir, depth) => { for (const f of existsSync(dir) ? readdirSync(dir) : []) { const p = join(dir, f), st = statSync(p); if (st.isDirectory()) walk(p, depth + 1); else if (f.endsWith(".jsonl")) found.push({ p, depth, at: st.mtimeMs }); } };
  walk(join(data, "profile/sessions"), 0);
  return found.sort((x, y) => x.depth - y.depth || y.at - x.at).find((x) => readFileSync(x.p, "utf8").includes(words))?.p ?? null;
}

export function libraryUse(jsonl) {
  const tools = [], skills = new Set(), agents = []; let index = false, firstTokens = null;
  for (const line of jsonl.split("\n")) {
    let m; try { m = JSON.parse(line).message; } catch { continue; }
    if (m?.role !== "assistant") continue;
    if (firstTokens === null && m.usage) firstTokens = (m.usage.input ?? 0) + (m.usage.cacheRead ?? 0) + (m.usage.cacheWrite ?? 0);
    for (const call of Array.isArray(m.content) ? m.content.filter((x) => x.type === "toolCall") : []) {
      tools.push(call.name);
      for (const [, name] of JSON.stringify(call.arguments ?? {}).matchAll(/skill:\/\/([\w.-]+)/g)) { if (name === "library-index") index = true; else skills.add(name); }
      if (call.name === "task") for (const t of call.arguments?.tasks ?? [call.arguments ?? {}]) agents.push(t.agent ?? "task");
    }
  }
  return { tools, index, skills: [...skills], agents, firstTokens };
}
