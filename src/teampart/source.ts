// The team's screens (team/ui) on what the host tells and answers (src-tauri/src/team_part.rs). The screens know only `TeamSource`; everything of the
// helper stays behind the host. One line of news is one part of the screens, whole.
import { Channel } from "@tauri-apps/api/core";
import type { ClaimView, ComputerView, DocsSource, DocumentRow, DocumentView, DoorView, FolderView, LeaveView, PeopleSource, Person, RoomSummary, RoomView, StartSource, StartView, TaskView, Waiting } from "../../team/ui/source.ts";
import { open as choose, save } from "../dialog";
import { quiet } from "../failed";
import { invoke } from "../host";

export type At = "off" | "starting" | "keys" | "running" | "again" | "broken";
/** A team of this computer as the helper's start found it. `damaged`: there is a way on, `repair`. */
export interface Found { team: string; error?: string; damaged?: true }
export type Told =
  /** `filevault`: only there when it is off. */
  | { t: "state"; at: At; says: string | null; teams: Found[]; filevault?: false; /** a team is being made, or an invitation used, and there is no answer yet; the host refuses a second one until then */ entering?: true }
  | { t: "news"; team: string; part: string; value: unknown }
  | { t: "trouble"; text: string; team?: string };
/** What the window may ask of the helper: a part of `to_helper` in team/host/pipe.json. */
export type Question =
  | { t: "create"; company: string; name: string }
  | { t: "join"; invitation: string; name: string }
  /** The owner whose computer is gone. `key` is the rescue key: passed on, never held or logged. */
  | { t: "comeBack"; way: string; key: string } | { t: "backIn"; people: string[] }
  | { t: "newAnswer" } | { t: "stopJoin" }
  | { t: "do"; team: string; call: string; with: unknown[] }
  | { t: "look"; team: string; room?: string }
  | { t: "online"; yes: boolean }
  | { t: "repair"; team: string }
  | { t: "nextOwner"; team: string } | { /** `key`: the owner's rescue key, for no log. */ t: "handOver"; team: string; person: string; text: string; key: string }
  | { t: "rescue"; team: string } | { t: "rescueDone"; team: string } | { /** `old`: the key as it is now, for no log; empty: not after all. */ t: "newRescue"; team: string; old: string };
export interface Host { ask(question: Question): Promise<unknown>; /** What stands in a box and is not sent: the host holds it until the helper has it, in the order it was typed. */ typed(team: string, key: string, text: string): Promise<unknown>; open(hear: (told: Told) => void): Promise<unknown>; again(): Promise<unknown>; close(): Promise<unknown>; /** The system's window for a folder; null: closed without choosing. */ pickFolder(): Promise<string | null>; /** False: the person chose no place. A sentence: it is saved, and the person should read this about the place. */ rescueSave(team: string): Promise<boolean | string>; /** Rows of 0 and 1. */ rescueQr(team: string): Promise<string[]>; print(): Promise<unknown> }

export const teamPartHere = () => invoke<string | null>("team_part_here");
export const host: Host = {
  ask: (question) => invoke("team_part_ask", { question }),
  typed: (team, key, text) => invoke("team_part_typed", { team, key, text }),
  open: (hear) => { const onNews = new Channel<Told>(); onNews.onmessage = hear; return invoke("team_part_open", { onNews }); },
  again: () => invoke("team_part_again"),
  close: () => invoke("team_part_close"),
  rescueSave: async (team) => { const path = await save({ defaultPath: "LiOS rescue key.txt", filters: [{ name: "Text", extensions: ["txt"] }] }); if (!path) return false; return (await invoke<string | null>("team_part_rescue_save", { team, path })) ?? true; },
  pickFolder: async () => (await choose({ directory: true, title: "The shared folder of your team" })) as string | null,
  rescueQr: (team) => invoke("team_part_rescue_qr", { team }),
  print: () => invoke("team_part_print"),
};

/** The host says why something did not happen in plain text; the screens read an error's words. */
export function asErrors(host: Host): Host {
  const told = <A extends unknown[], T>(call: (...a: A) => Promise<T>) => async (...a: A): Promise<T> => { try { return await call(...a); } catch (e) { throw e instanceof Error ? e : new Error(String(e)); } };
  return Object.fromEntries(Object.entries(host).map(([name, call]) => [name, told(call as (...a: unknown[]) => Promise<unknown>)])) as unknown as Host;
}

export type Source = PeopleSource & StartSource;
type Failed = { failed: string };
interface Parts { start?: StartView | null; door?: DoorView; leaving?: LeaveView; me?: Person; people?: Person[]; waiting?: Waiting; claims?: ClaimView[]; team?: ReturnType<PeopleSource["team"]>; computers?: Record<string, ComputerView[]>; rooms?: RoomSummary[]; tasks?: TaskView[]; notes?: Record<string, string>; folder?: FolderView; documents?: DocumentRow[] | Failed; /** By the token of an open one: it changes when there is something to fetch. */ docs_fresh?: Record<string, string>; docs_ai?: boolean; [room: `room:${string}`]: RoomView | Failed | undefined; [doc: `doc:${string}`]: DocumentView | Failed | undefined }

const NOT_ANSWERING = "The team part of LiOS is not running right now. What you type stays in the box until it is back.";
const nothing = () => {};

export class Teams {
  at: At = "off";
  /** The host's own sentence beside `at`. */
  says: string | null = null;
  /** By team; "" is of no team in particular. Until it is put away or the helper has started again. */
  #trouble = new Map<string, string>();
  /** Teams of which the helper, since it started, has not yet said how things stand: what is known of who is here is from before. */
  #fromBefore = new Set<string>();
  private host: Host;
  filevaultOff = false;
  /** Also for a page that was closed meanwhile: "Your team is being made", not "Start a team". */
  entering = false;
  /** Only for the page that asks the person to keep it, and only until they have, or say later. It comes as the answer to one question and is in no news. */
  /** `again`: it takes the old one's place once it is kept. */
  rescue: { team: string; key: string; again?: true } | null = null;
  #unkept = new Set<string>();
  #askedRescue = new Set<string>(); // since the helper started
  /** The team that last stood in the window: it is the one Share means. */
  shown: string | null = null;
  #found: Found[] = [];
  #have = new Map<string, Parts>();
  #sources = new Map<string | null, Source>();
  #typed = new Map<string, Record<string, string>>(); // in this window, by team
  #open = new Map<string, string>(); // the room that stands in the window, by team
  #hearing = new Set<() => void>();
  #due = false;
  /** `soon`: when the screens are drawn again; once a frame at most. */
  constructor(host: Host, private soon: (draw: () => void) => void = (draw) => { requestAnimationFrame(draw); }, // never the function itself: called as a part of this object the browser refuses it, and nothing is drawn any more
    private online: () => boolean = () => navigator.onLine) { this.host = asErrors(host); }

  hear = (told: Told): void => {
    if (told.t === "state") {
      const back = told.at === "running" && this.at !== "running";
      this.at = told.at; this.says = told.says; this.#found = told.teams; this.filevaultOff = told.filevault === false; this.entering = told.entering === true;
      if (told.at === "off") { this.rescue = null; this.#unkept.clear(); this.#askedRescue.clear(); this.#have.clear(); this.#sources.clear(); this.#open.clear(); }
      if (this.at !== "running") for (const id of this.#have.keys()) this.#fromBefore.add(id);
      if (back) {
        this.#askedRescue.clear();
        for (const f of told.teams) if (f.error === undefined) this.#askRescue(f.team);
        this.#trouble.clear();
        this.tellOnline(); // also when it is: the network may have come back while the page was closed
        for (const [team, room] of this.#open) this.#post({ t: "look", team, room });
      }
    } else if (told.t === "trouble") this.#trouble.set(told.team ?? "", told.text);
    else if (told.part === "gone") { this.#unkept.delete(told.team); this.#typed.delete(told.team); if (this.rescue?.team === told.team) this.rescue = null; this.#have.delete(told.team); this.#sources.delete(told.team); this.#open.delete(told.team); this.#found = this.#found.filter((f) => f.team !== told.team); }
    else {
      const parts = this.#have.get(told.team) ?? {}, was = parts.door?.role;
      // The helper's notes are more than drafts (a wish to leave, how far one has read): its own word counts for them. Only what was typed here is newer.
      (parts as Record<string, unknown>)[told.part] = told.part === "notes" ? { ...(told.value as Record<string, string>), ...this.#typed.get(told.team) } : told.value;
      this.#have.set(told.team, parts);
      if (told.part === "waiting") this.#fromBefore.delete(told.team);
      if (told.part === "me") this.#askRescue(told.team); // just made, or repaired
      if (told.part === "door" && was !== undefined && was !== "owner" && parts.door?.role === "owner") { this.#askedRescue.delete(told.team); this.#askRescue(told.team); } // handed over: the new owner's key is there now
    }
    this.changed();
  };
  changed(): void {
    if (this.#due) return;
    this.#due = true;
    this.soon(() => { this.#due = false; for (const draw of [...this.#hearing]) draw(); });
  }
  subscribe = (draw: () => void): (() => void) => { this.#hearing.add(draw); return () => { this.#hearing.delete(draw); }; };

  /** The teams of this computer, by name. One that did not open stands there too, with the reason. */
  list(): { id: string; name: string; error?: string; damaged?: true }[] {
    const all = new Map<string, { id: string; name: string; error?: string; damaged?: true }>();
    for (const f of this.#found) if (f.error !== undefined) all.set(f.team, { id: f.team, name: "A team that did not open", error: f.error, ...(f.damaged ? { damaged: true as const } : {}) });
    for (const [id, parts] of this.#have) if (parts.me && !all.has(id)) all.set(id, { id, name: parts.team?.name || "Your team" });
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }
  /** How far this computer is on its way into a team; "choose" also before anything runs. */
  start(): StartView {
    for (const parts of this.#have.values()) if (parts.start && !parts.me) return parts.start;
    return { step: "choose" };
  }
  /** The helper runs, and this team is not open yet: nothing says that all is well before it does. */
  opening(team: string): boolean { return this.at === "running" && this.#fromBefore.has(team); }
  troubleOf(team: string | null): string | null { return (team !== null && this.#trouble.get(team)) || this.#trouble.get("") || null; }
  troubleSeen(team: string | null): void { if (team !== null) this.#trouble.delete(team); this.#trouble.delete(""); this.changed(); }
  tellOnline(): void { this.#post({ t: "online", yes: this.online() }); }
  /** The rescue key of this team still waits on this computer: a line says so until it is kept. */
  rescueWaits(team: string): boolean { return this.#unkept.has(team); }
  /** Asked again at the next start; `rescueShow` brings it back before. */
  rescueLater(): void {
    const was = this.rescue; this.rescue = null; this.changed();
    if (was?.again) void this.host.ask({ t: "newRescue", team: was.team, old: "" }).catch(quiet("it is dropped when the team part ends")); // the old key goes on
  }
  async newRescue(team: string, old: string): Promise<void> { await this.host.ask({ t: "newRescue", team, old }); await this.#fetchRescue(team); }
  rescueShow(team: string): Promise<void> { return this.#fetchRescue(team); }
  /** The person has shown that they have it: from now on it is nowhere in LiOS. */
  async rescueDone(team: string): Promise<void> {
    await this.host.ask({ t: "rescueDone", team });
    this.#unkept.delete(team);
    if (this.rescue?.team === team) this.rescue = null;
    this.changed();
  }
  rescueSave(team: string): Promise<boolean | string> { return this.host.rescueSave(team); }
  rescueQr(team: string): Promise<string[]> { return this.host.rescueQr(team); }
  print(): Promise<unknown> { return this.host.print(); }
  #askRescue(team: string): void {
    if (this.#askedRescue.has(team)) return;
    this.#askedRescue.add(team);
    void this.#fetchRescue(team).catch(quiet("asked again at the next start"));
  }
  async #fetchRescue(team: string): Promise<void> {
    const { key, again } = (await this.host.ask({ t: "rescue", team })) as { key: string | null; again?: true };
    if (key === null) { this.#unkept.delete(team); return; }
    if (!again) this.#unkept.add(team);
    this.rescue ??= { team, key, ...(again ? { again } : {}) }; // one after the other
    this.changed();
  }

  repair(team: string): Promise<unknown> { return this.host.ask({ t: "repair", team }); }
  tryAgain(): void { void this.host.again().catch(quiet("the state says it")); }

  /** Not waited for: if it does not arrive, the state of the helper says why, and it is sent again when it is back. */
  #post(question: Question): void { if (this.at === "running") void this.host.ask(question).catch(quiet("sent again when the team part is back")); }

  /** `null`: this computer on its way into a team. */
  source(team: string | null): Source {
    const known = this.#sources.get(team);
    if (known) return known;
    const have = (): Parts => (team === null ? {} : this.#have.get(team) ?? {});
    // Words and what depends on them stay in the box when this rejects; the sentence is the helper's or the host's.
    const call = (name: string) => async (...a: unknown[]): Promise<never> => (await this.host.ask({ t: "do", team: team ?? "", call: name, with: a })) as never;
    const look = (room: string) => { if (team !== null) { this.#open.set(team, room); this.#post({ t: "look", team, room }); } };
    const docs: DocsSource = {
      documents: () => have().documents ?? "loading", document: (id) => have()[`doc:${id}`] ?? "loading", fresh: () => have().docs_fresh ?? {}, aiHere: () => have().docs_ai ?? false,
      createDocument: call("createDocument"), renameDocument: call("renameDocument"), shareDocument: call("shareDocument"), takeOffDocument: call("takeOffDocument"), leaveDocument: call("leaveDocument"), copyDocument: call("copyDocument"),
      askAi: call("askAi"), stopAi: call("stopAi"), answerSuggestion: call("answerSuggestion"),
      docOpen: call("docOpen"), docMore: call("docMore"), docWrite: call("docWrite"), docRedone: call("docRedone"), docDraft: call("docDraft"), docHere: call("docHere"), docKeep: call("docKeep"), docAside: call("docAside"), docClose: call("docClose"),
    };
    const source: Source = {
      docs, folder: () => have().folder, pickFolder: () => this.host.pickFolder(), chooseFolder: call("chooseFolder"), leaveFolder: call("leaveFolder"), lookInFolder: call("lookInFolder"), writeFolderAgain: call("writeFolderAgain"), lostFile: call("lostFile"), accessTaken: call("accessTaken"),
      start: () => (have().me ? null : this.start()),
      create: async (company, name) => { await this.host.ask({ t: "create", company, name }); },
      join: async (invitation, name) => { await this.host.ask({ t: "join", invitation, name }); },
      comeBack: async (way, key) => { await this.host.ask({ t: "comeBack", way, key }); }, backIn: async (...people) => { await this.host.ask({ t: "backIn", people }); }, wayBack: call("wayBack"), backRead: call("backRead"), newRescue: (old) => this.newRescue(team!, old),
      nextOwner: async () => ((await this.host.ask({ t: "nextOwner", team: team! })) as { text: string }).text, handOver: async (person, text, key) => { await this.host.ask({ t: "handOver", team: team!, person, text, key }); }, nameMain: call("nameMain"),
      newAnswer: async () => { await this.host.ask({ t: "newAnswer" }); },
      stopJoin: async () => { await this.host.ask({ t: "stopJoin" }); },
      can: { files: false, ai: false }, // the first version offers neither, and nothing of a team reaches the AI (docs/TEAM-PART.md)
      team: () => have().team ?? { name: "", colour: 0 }, me: () => have().me!, people: () => { const all = have().people ?? []; return this.at === "running" && !(team !== null && this.#fromBefore.has(team)) ? all : all.map((p) => (p.here && p.id !== have().me?.id ? { ...p, here: false } : p)); },
      waiting: () => (this.at === "running" ? have().waiting ?? null : { kind: "trouble", text: this.says ?? NOT_ANSWERING }),
      rooms: () => have().rooms ?? "loading", tasks: () => have().tasks ?? "loading", door: () => have().door ?? "loading",
      claims: () => have().claims ?? [], computers: () => have().computers ?? {}, leaving: () => have().leaving ?? { state: "possible" },
      room: (id) => { if (team !== null && this.#open.get(team) !== id) look(id); return have()[`room:${id}`] ?? "loading"; },
      reopen: (id) => { if (id) look(id); this.changed(); },
      subscribe: this.subscribe,
      note: (key, value) => {
        const notes = (have().notes ??= {});
        if (value !== undefined && notes[key] !== value) { notes[key] = value; this.#typed.set(team ?? "", { ...this.#typed.get(team ?? ""), [key]: value }); void this.host.typed(team ?? "", key, value).catch(quiet("only a window that is closing can't reach the host")); }
        return notes[key] ?? "";
      },
      read: (room, upTo) => this.#post({ t: "do", team: team ?? "", call: "read", with: [room, upTo] }),
      typing: nothing, older: async () => {}, cancelFile: async () => {},
      openFile: async () => { throw new Error("Files are not here yet."); },
      send: async (room, m) => { if (m.files.length) throw new Error("Files can't be sent yet."); await call("send")(room, { ...m, files: [] }); },
      retry: call("retry"), editMessage: call("editMessage"), deleteMessage: call("deleteMessage"), createRoom: call("createRoom"), leaveRoom: call("leaveRoom"),
      createTask: call("createTask"), changeTask: call("changeTask"), deleteTask: call("deleteTask"), settleTask: call("settleTask"),
      invite: call("invite"), invitation: call("invitation"), cancelInvite: call("cancelInvite"), look: call("look"), letIn: call("letIn"), refuse: call("refuse"), takeAnswer: call("takeAnswer"),
      removePerson: call("removePerson"), setRole: call("setRole"), stopClaim: call("stopClaim"), confirmComputer: call("confirmComputer"), removeComputer: call("removeComputer"),
      goOn: call("goOn"), mend: call("mend"), moveIn: call("moveIn"), leaveTeam: call("leaveTeam"), stayInTeam: call("stayInTeam"), deleteHere: call("deleteHere"),
    };
    this.#sources.set(team, source);
    return source;
  }
}
