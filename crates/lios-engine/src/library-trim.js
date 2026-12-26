// What the model is sent, said once and short (F87). Nothing is taken away from the engine: every helper and skill left out of a list is still
// started or read by its name, and the line that replaces it says where the names are. Only what stands in the library's own lists is touched;
// the person's own helpers and skills, Suites and the engine's own helpers stay as they are.

const AGENT_LINE = /^- `([^`]+)`/;

const sentence = (words, most) => {
  const first = /^.{20,}?[.!?](?=\s|$)/.exec(words)?.[0] ?? words;
  return first.length <= most ? first : `${first.slice(0, most).replace(/\s+\S*$/, "")}…`;
};

/** The task tool's description without the lines of `hide`, with one line saying where those names are; the lines of `brief` say one sentence. */
export function trimHelpers(text, hide, where, brief = new Set()) {
  if (typeof text !== "string") return text;
  const kept = [];
  let gone = 0, leaving = false, after = -1;
  for (const line of text.split("\n")) {
    const name = AGENT_LINE.exec(line)?.[1];
    if (name !== undefined) leaving = hide.has(name);
    else if (leaving && (line === "" || line.startsWith("#") || line.startsWith("<"))) leaving = false;
    if (name !== undefined && leaving) gone += 1;
    if (!leaving) {
      const said = brief.has(name) ? /^- `[^`]+`(?: \([^)]*\))*: (.*)$/.exec(line)?.[1] : undefined;
      kept.push(said === undefined ? line : `- \`${name}\`: ${sentence(said, 110)}`);
      if (name !== undefined) after = kept.length;
    }
  }
  if (gone > 0) kept.splice(after < 0 ? kept.length : after, 0, `- ${gone} more helpers are started by name like these; their names, by field: ${where}`);
  return kept.join("\n");
}

/** The first sentence of each listed skill in `short`; the whole of it is read when the skill is. */
export function trimSkills(text, short, most = 150) {
  if (typeof text !== "string" || !text.includes("<skills>")) return text;
  return text.replace(/<skills>[\s\S]*?<\/skills>/, (list) => list.split("\n").map((line) => {
    const found = /^- ([A-Za-z0-9_.-]+): (.*)$/.exec(line);
    if (!found || !short.has(found[1]) || found[2].length <= most) return line;
    return `- ${found[1]}: ${sentence(found[2], most)}`;
  }).join("\n"));
}

/** Every request body the engine can send: chat completions, responses, and Anthropic's messages. */
export function trim(payload, hide, short, where, brief) {
  if (!payload || typeof payload !== "object") return payload;
  const out = { ...payload };
  const words = (text) => trimSkills(text, short);
  const content = (value) => (typeof value === "string" ? words(value) : Array.isArray(value) ? value.map((part) => (typeof part?.text === "string" ? { ...part, text: words(part.text) } : part)) : value);
  if (out.system !== undefined) out.system = content(out.system);
  if (typeof out.instructions === "string") out.instructions = words(out.instructions);
  for (const key of ["messages", "input"]) {
    if (Array.isArray(out[key])) out[key] = out[key].map((m) => (m?.role === "system" || m?.role === "developer" ? { ...m, content: content(m.content) } : m));
  }
  if (Array.isArray(out.tools)) {
    out.tools = out.tools.map((tool) => {
      if (tool?.function?.name === "task") return { ...tool, function: { ...tool.function, description: trimHelpers(tool.function.description, hide, where, brief) } };
      if (tool?.name === "task") return { ...tool, description: trimHelpers(tool.description, hide, where, brief) };
      return tool;
    });
  }
  return out;
}
