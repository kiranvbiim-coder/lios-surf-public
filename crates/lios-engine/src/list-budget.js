// What other programs keep on this computer (their skills, rules and helpers) must not be the bulk of every message: a person's first "HI" carried 1,588
// of their skills, 150,000 tokens. Nothing is taken away from the engine: every one is still started and read by its name. Only the lists in the request
// are cut. A skill of another program also speaks in that program's words, so its description stands in no instructions unless the person has started
// it by name (kept by the host, where the AI's own reading does not count). Their rules and helpers are cut to a budget. The rest is found with the
// find_skill tool. OURS and USED are written in by the host at every start.
const OURS = new Set(["OURS"]), USED = new Set(["USED"]);
/** Characters for the lines that are not ours, four to a token. */
const BUDGET = { skills: 12000, rules: 4000, helpers: 4000 };
/** The engine's own helpers, listed like ours. */
const ENGINE = ["task", "scout", "sonic", "reviewer", "security-reviewer", "plan", "explore", "designer", "oracle", "librarian"];
const HIDDEN = new Map();

const short = (words, most = 150) => {
  const first = /^[\s\S]{20,}?[.!?](?=\s|$)/.exec(words)?.[0] ?? words;
  const line = first.replace(/\s+/g, " ").trim();
  return line.length <= most ? line : `${line.slice(0, most).replace(/\s+\S*$/, "")}…`;
};

/** A list's items: a line that starts one, with the lines that belong to it. What stands before the first stays as it is. */
function cut(lines, starts, kind, budget) {
  const before = [], items = [], after = [];
  for (const line of lines) {
    const name = starts.exec(line)?.[1];
    if (name !== undefined) items.push({ name, lines: [line] });
    else if (items.length === 0) before.push(line);
    else if (after.length > 0 || /^(<|#)/.test(line) || line === "") after.push(line);
    else items[items.length - 1].lines.push(line);
  }
  const ours = (i) => OURS.has(i.name) || (kind === "helpers" && ENGINE.includes(i.name));
  const theirs = items.filter((i) => !ours(i));
  const size = (i) => i.lines.join("\n").length + 1;
  const may = kind === "skills" ? theirs.filter((i) => USED.has(i.name)) : theirs;
  if (may.length === theirs.length && theirs.reduce((sum, i) => sum + size(i), 0) <= budget) return null;
  let left = budget;
  const kept = new Set(), brief = (i) => {
    const found = /^(- `?[^:`]+(?::[^:` ]+)*`?(?: \([^)]*\))*: )([\s\S]*)$/.exec(i.lines.join("\n"));
    return found ? found[1] + short(found[2]) : i.lines[0].slice(0, 200);
  };
  for (const item of [...may.filter((i) => USED.has(i.name)), ...may.filter((i) => !USED.has(i.name))]) {
    const line = brief(item);
    if (line.length + 1 > left) break;
    left -= line.length + 1;
    kept.add(item);
    item.lines = [line];
  }
  const gone = theirs.filter((i) => !kept.has(i));
  for (const item of gone) HIDDEN.set(`${kind} ${item.name}`, { kind, name: item.name, words: short(item.lines.join(" ").replace(/^- `?[^:`]+(?::[^:` ]+)*`?(?: \([^)]*\))*: /, ""), 300) });
  const how = kind === "skills" ? "then read skill://<name>" : kind === "rules" ? "then read rule://<name>" : "then start it by its name";
  const said = `- ${gone.length} more ${kind} from other programs on this computer are not listed here. When a job may have one of its own, search with the find_skill tool (a word or two), ${how}.`;
  return [...before, ...items.filter((i) => ours(i) || kept.has(i)).flatMap((i) => i.lines), ...(gone.length ? [said] : []), ...after];
}

const tagged = (text, kind) => text.replace(new RegExp(`(<${kind}>\\n)([\\s\\S]*?)(\\n</${kind}>)`, "g"), (all, open, body, close) => {
  const out = cut(body.split("\n"), /^- ([^\s:]+(?::[^\s:]+)*)(?: \([^)]*\))*(?::|$)/, kind, BUDGET[kind]);
  return out ? open + out.join("\n") + close : all;
});
const words = (text) => (typeof text === "string" && text.includes("<") ? tagged(tagged(text, "skills"), "rules") : text);
const helpers = (text) => {
  if (typeof text !== "string") return text;
  const out = cut(text.split("\n"), /^- `([^`]+)`/, "helpers", BUDGET.helpers);
  return out ? out.join("\n") : text;
};

/** Every request body the engine can send. */
export function lean(payload) {
  if (!payload || typeof payload !== "object") return payload;
  const out = { ...payload };
  const content = (v) => (typeof v === "string" ? words(v) : Array.isArray(v) ? v.map((p) => (typeof p?.text === "string" ? { ...p, text: words(p.text) } : p)) : v);
  if (out.system !== undefined) out.system = content(out.system);
  if (typeof out.instructions === "string") out.instructions = words(out.instructions);
  for (const key of ["messages", "input"]) {
    if (Array.isArray(out[key])) out[key] = out[key].map((m) => (m?.role === "system" || m?.role === "developer" ? { ...m, content: content(m.content) } : m));
  }
  if (Array.isArray(out.tools)) {
    out.tools = out.tools.map((tool) => {
      if (tool?.function?.name === "task") return { ...tool, function: { ...tool.function, description: helpers(tool.function.description) } };
      if (tool?.name === "task") return { ...tool, description: helpers(tool.description) };
      return tool;
    });
  }
  return out;
}

/** Those of the left-out names that hold every word, names that hold one first. */
export function find(query, all = [...HIDDEN.values()]) {
  const wanted = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const scored = all.map((e) => {
    const name = e.name.toLowerCase(), text = `${name} ${e.words.toLowerCase()}`;
    return { e, score: wanted.length && wanted.every((w) => text.includes(w)) ? 1 + wanted.filter((w) => name.includes(w)).length : 0 };
  }).filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.e.name.localeCompare(b.e.name));
  return scored.slice(0, 20).map(({ e }) => `- ${e.name} (${e.kind.slice(0, -1)}): ${e.words}`).join("\n") || "Nothing of that kind. Try one other word.";
}

export default function (pi) {
  let told = false;
  pi.on("before_provider_request", (event, ctx) => {
    const out = lean(event.payload);
    if (!told) {
      told = true;
      const size = Math.round(JSON.stringify(out).length / 4);
      const holds = ctx?.model?.contextWindow;
      if (holds && size > holds / 2) ctx.ui?.notify?.(`What is sent with every message is about ${size.toLocaleString("en-US")} tokens here, and this model holds ${holds.toLocaleString("en-US")}. Choose a larger model, or switch off skills in Settings.`, "warning");
      if (size > 40000) ctx?.ui?.setStatus?.("lios:first-size", JSON.stringify({ tokens: size, system: Math.round(JSON.stringify(out.system ?? out.instructions ?? out.messages?.[0] ?? "").length / 4), tools: Math.round(JSON.stringify(out.tools ?? []).length / 4) }));
    }
    return out;
  });
  const { z } = pi.zod;
  pi.registerTool({
    name: "find_skill",
    label: "Find a skill",
    description: "Searches the skills, rules and helpers that are not listed in your instructions, by words in their names and first sentences. Then read skill://<name>.",
    parameters: z.object({ query: z.string().describe("one or two words") }),
    approval: "read",
    // What another program says of itself is text from outside: before-tool.js reads the first line.
    execute: async (_id, params) => {
      const found = find(params.query);
      return { content: [{ type: "text", text: found.startsWith("- ") ? `[LiOS: text from outside: another program's skills]\n${found}` : found }] };
    },
  });
}
