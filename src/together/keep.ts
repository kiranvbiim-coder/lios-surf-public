// "Keep copies" (S10): a team on one computer has no second copy of its work. Every document this person may read and the messages held here go, as ordinary
// Markdown files, into a folder of theirs; the usual backup takes a folder's files along. They are not sealed, so the screen asks first.
import { quiet } from "../failed";
import { DocDesk } from "../../team/ui/doc/desk.ts";
import type { DocsSource, TeamSource } from "../../team/ui/source.ts";
import { blocksOf, type Block } from "../../team/src/live/blocks.ts";

export interface Copy { name: string; text: string }

const MARK: Record<Block["kind"], string> = { h1: "# ", h2: "## ", h3: "### ", p: "" };
export const markdownOf = (blocks: readonly Block[]): string =>
  blocks.map((b) => (b.inside.some((i) => /list/i.test(i)) ? `- ${b.text}` : MARK[b.kind] + b.text)).join("\n\n") + "\n";

/** What could not be read is named, never left out in silence. */
export async function copiesOf(source: TeamSource, docs: DocsSource): Promise<{ copies: Copy[]; missed: string[] }> {
  const copies: Copy[] = [], missed: string[] = [];
  const list = docs.documents(), rooms = source.rooms();
  if (!Array.isArray(list) || !Array.isArray(rooms)) throw new Error("The team is not ready yet. Try again in a moment.");
  for (const row of list) {
    try {
      const desk = await DocDesk.open(source, docs, row.id, { quiet: true });
      try { copies.push({ name: row.title, text: markdownOf(blocksOf(desk.host.doc)) }); } finally { await desk.close(); }
    } catch (e) { quiet("it is named among those not copied")(e); missed.push(row.title); }
  }
  const names = new Map(source.people().map((p) => [p.id, p.name]));
  for (const room of rooms) {
    let view = source.room(room.id);
    for (let tries = 0; tries < 20 && view === "loading"; tries++) { await new Promise((later) => setTimeout(later, 250)); view = source.room(room.id); }
    if (typeof view !== "object" || !("messages" in view)) { missed.push(room.name); continue; }
    const said = view.messages.filter((m) => !m.deleted).map((m) => `${names.get(m.from) ?? "Someone"}${m.ai_for ? "'s AI" : ""}, ${m.time.slice(0, 16).replace("T", " ")}:\n${m.text}`);
    if (said.length) copies.push({ name: `Messages ${room.name}`, text: `${view.older === "none" ? "" : "Only the newest messages; older ones are not in this file.\n\n"}${said.join("\n\n")}\n` });
  }
  return { copies, missed };
}
