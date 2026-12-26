// What a window of this computer is told and may ask for. serve.ts (the proof's browser window) and pipe.ts (LiOS-Surf) send exactly this.
import type { StartView, Waiting } from "../../ui/source.ts";
import type { SharedFolder } from "./folder.ts";
import type { Start } from "./start.ts";
import type { Team } from "./team.ts";

export const CALLS = ["send", "mend", "retry", "editMessage", "deleteMessage", "createRoom", "leaveRoom", "createTask", "changeTask", "deleteTask", "settleTask", "invite", "invitation", "cancelInvite", "wayBack", "look", "letIn", "refuse", "takeAnswer", "removePerson", "stopClaim", "backRead", "confirmComputer", "nameMain", "removeComputer", "setRole", "goOn", "moveIn", "leaveTeam", "stayInTeam", "deleteHere"] as const;
/** The same for documents (documents.ts); those that begin with `doc` are what an open one needs (DocFeed). */
export const DOC_CALLS = ["createDocument", "renameDocument", "shareDocument", "takeOffDocument", "leaveDocument", "copyDocument", "askAi", "stopAi", "answerSuggestion", "docOpen", "docMore", "docWrite", "docRedone", "docDraft", "docHere", "docKeep", "docAside", "docClose"] as const;
export const FIRST = ["create", "join", "comeBack", "backIn", "newAnswer", "stopJoin"] as const;
/** Of the shared folder (folder.ts). They work as soon as this computer was let in, before anything of the team is here. */
export const FOLDER_CALLS = ["chooseFolder", "leaveFolder", "lookInFolder", "writeFolderAgain", "lostFile", "accessTaken"] as const;
export type Call = (typeof CALLS)[number];

/** Everything on the screen now. Before this computer is in a team there is only `start`. Of the rooms only the open one in full. */
/** Nobody is on a line, but the shared folder works: then nothing has to wait for anybody. */
const waitingWith = (w: Waiting, folder: SharedFolder | null): Waiting => (w?.kind === "alone" && folder?.view.state === "ok" ? { ...w, folder: true } : w);
export const partsOf = (team: Team | null, start: StartView | null, room?: string, folder: SharedFolder | null = null): Record<string, unknown> => (!team ? { start, ...(folder ? { folder: folder.view } : {}) } : { start: null, ...(folder ? { folder: folder.view } : {}), door: team.door(), me: team.me(), people: team.people(), waiting: waitingWith(team.waiting(), folder), claims: team.claims(), team: team.team(), leaving: team.leaving(), computers: team.computers(), rooms: team.rooms(), tasks: team.tasks(), documents: team.docs.documents(), docs_fresh: team.docs.fresh(), docs_ai: team.docs.aiHere(), ...Object.fromEntries(team.docs.openIds.map((id) => [`doc:${id}`, team.docs.document(id)])), ...(room ? { [`room:${room}`]: team.room(room) } : {}) });
/** What of it one window has not been told yet. */
export class News {
  readonly #told = new Map<string, string>();
  forget(part: string): void { this.#told.delete(part); }
  next(parts: Record<string, unknown>): { part: string; value: unknown; text: string }[] {
    // A document that was closed is told once as null, so nobody keeps a whole one that is not looked at.
    const closed = [...this.#told.keys()].filter((part) => part.startsWith("doc:") && !Object.hasOwn(parts, part)).map((part) => { this.#told.delete(part); return { part, value: null, text: "null" }; });
    return [...closed, ...Object.entries(parts).flatMap(([part, value]) => { const text = JSON.stringify(value); if (this.#told.get(part) === text) return []; this.#told.set(part, text); return [{ part, value, text }]; })];
  }
}
export async function folderCall(f: SharedFolder | null, name: (typeof FOLDER_CALLS)[number], arg: unknown): Promise<void> {
  if (!f) throw new Error("The team is still being opened.");
  switch (name) { case "chooseFolder": return f.choose(String(arg)); case "leaveFolder": return f.leave(); case "lookInFolder": return f.lookNow(); case "writeFolderAgain": return f.writeAgain(); case "lostFile": return f.lostFile(String(arg)); case "accessTaken": return f.accessTaken(String(arg)); }
}
export const isFolderCall = (name: string): name is (typeof FOLDER_CALLS)[number] => (FOLDER_CALLS as readonly string[]).includes(name);
/** Resolves when it is safe on this disk; rejects with a sentence for the person. */
export async function call(team: Team | null, start: Start | null, name: string, args: unknown[]): Promise<unknown> {
  if (!team) { if (!start || !(FIRST as readonly string[]).includes(name)) throw new Error("unknown"); return (start[name as (typeof FIRST)[number]] as (...a: unknown[]) => Promise<void>).apply(start, args.map(String)); }
  if (name === "note") return void team.note(String(args[0]), String(args[1]));
  if (name === "read") return void team.read(String(args[0]), String(args[1]));
  if ((DOC_CALLS as readonly string[]).includes(name)) return (team.docs[name as (typeof DOC_CALLS)[number]] as (...a: unknown[]) => Promise<unknown>).apply(team.docs, name === "docOpen" ? args.slice(0, 1) : args);
  if (!(CALLS as readonly string[]).includes(name)) throw new Error("unknown");
  return (team[name as Call] as (...a: unknown[]) => Promise<unknown>).apply(team, args);
}
