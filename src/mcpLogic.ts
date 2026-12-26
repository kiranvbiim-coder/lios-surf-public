import type { McpStatus } from "./mcpIpc";

/** `NAME=value` lines as plain settings. Keys never come through here: they have their own field. */
export function toSettings(text: string): { ok: Record<string, string> } | { problem: string } {
  const ok: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf("=");
    if (at < 1) return { problem: `"${line.slice(0, 40)}" is not a setting. Write each one as NAME=value.` };
    ok[line.slice(0, at).trim()] = line.slice(at + 1);
  }
  return { ok };
}

/** What is wrong with the key names before they are sent, in plain words, or nothing. */
export function addProblem(keys: string[]): string | null {
  const bad = keys.find((k) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k));
  return bad ? `"${bad}" is not a usable key name. Use letters, digits and underscores, like NOTES_API_KEY.` : null;
}

/** The status as one line. `null` while the check runs. */
export function serverLine(s: McpStatus | null): string {
  if (!s) return "connecting";
  switch (s.state) {
    case "ok": return `connected (${s.tools.length} ${s.tools.length === 1 ? "tool" : "tools"})`;
    case "off": return "inactive";
    case "web": return "not checked here (a web address)";
    case "needs-keys": return `not connected, needs a key: ${s.missingKeys.join(", ")}`;
    default: return `not connected: ${s.problem ?? "it did not start"}`;
  }
}
