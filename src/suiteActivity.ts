import type { ModuleCall, ModuleRow } from "./ipc";

/** What one recorded call reads as to a person: the Suite's own words for it (its `done` or `doing` line, else its display title), else a
 *  plain sentence naming the Suite. Never the tool's own name, its server, or what it was given. */
export function activityWords(call: Pick<ModuleCall, "tool" | "ok">, suite: Pick<ModuleRow, "name" | "tools" | "display">): string {
  const hint = suite.tools?.[call.tool];
  const title = suite.display?.[call.tool]?.title?.trim();
  const own = (call.ok ? hint?.done : hint?.doing)?.trim().replace(/[….]+$/, "");
  const said = own || (title ? (call.ok ? `Used: ${title}` : `Tried: ${title}`) : `Used ${suite.name}`);
  return call.ok ? said : `${said} (it did not work; try again)`;
}
