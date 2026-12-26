// Sharing a document: a shared one is made for exactly these people (the team's live document, team/ui/doc/desk.ts) and
// everything in the person's own is copied into it. Their own stays as it was.
import * as Y from "yjs";
import { cloned, ROOT } from "../../team/src/live/blocks.ts";
import { DocDesk } from "./desk.js";
import type { PersonId } from "../../team/ui/source.ts";
import type { Together } from "./together.ts";

/** Answers the shared document's id once its words are on this disk. */
export async function shareDocument(to: Together, title: string, people: PersonId[], from: Y.Doc): Promise<string> {
  // Nobody named would mean the whole team (createDocument): never by accident.
  if (!people.length) throw new Error("Choose who to share it with.");
  const id = await to.docs.createDocument({ title, people });
  const failed = async (why: string) => {
    // The empty one is taken back, so that nobody finds it and a second try makes no second one.
    let left = "";
    try { for (const person of people) await to.docs.takeOffDocument(id, person); await to.docs.leaveDocument(id); }
    catch (cause) { left = ` An empty “${title}” stays under Documents: ${cause instanceof Error ? cause.message : String(cause)}`; }
    return new Error(`“${title}” could not be shared: ${why}${left} Your own document is unchanged.`);
  };
  let desk: DocDesk;
  try { desk = await DocDesk.open(to.source, to.docs, id, { quiet: true }); } catch (cause) { throw await failed(cause instanceof Error ? cause.message : String(cause)); }
  let kept = false;
  try {
    desk.host.doc.getXmlFragment(ROOT).insert(0, cloned(from));
    desk.host.close();
    await desk.settle();
    const state = desk.save().at;
    kept = state !== "saving" && state !== "drive_full" && state !== "not_saved";
  } finally { await desk.close(); }
  if (!kept) throw await failed("its words could not be saved on this computer.");
  return id;
}
