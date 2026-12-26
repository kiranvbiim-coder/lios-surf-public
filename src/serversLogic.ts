export type ServerScope = "user" | "project";
export interface ServerRow { name: string; scope: ServerScope; kind: "program" | "web"; detail: string; enabled: boolean }
export interface AddForm { name: string; kind: "program" | "web"; what: string }

export const scopeTitle = (s: ServerScope) => (s === "user" ? "User level · all my projects" : "Project level · this project only");

/** The servers under their headings, the ones for every project first. */
export function groupServers(rows: ServerRow[]): [string, ServerRow[]][] {
  return (["user", "project"] as const).map((s) => [scopeTitle(s), rows.filter((r) => r.scope === s)] as [string, ServerRow[]]).filter(([, list]) => list.length > 0);
}

/** What is wrong with the form, in plain words (the same rules the host applies when it writes the server). */
export function problemWith(f: AddForm): string | null {
  if (!/^[A-Za-z0-9_-]{1,50}$/.test(f.name)) return "A server name uses letters, numbers, dashes and underscores only (up to 50).";
  if (f.kind === "program") return f.what.trim() ? null : "Say which program starts the server.";
  return /^https?:\/\/\S{1,}$/i.test(f.what.trim()) && f.what.trim().length >= 9 ? null : "A web address starts with http:// or https://.";
}
