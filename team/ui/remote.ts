// The screens' source when the team lives in another process of this computer: a picture that is always there at once, and calls that answer.
import type { DocsSource, FolderView, DocumentRow, DocumentView, ClaimView, ComputerView, DoorView, LeaveView, PeopleSource, Person, RoomSummary, RoomView, TaskView, StartSource, StartView, Waiting } from "./source.ts";

type Failed = { failed: string };
const STOPPED: Waiting = { kind: "trouble", text: "LiOS is not running on this computer. What you type stays in the box until it is back." };
/** `key`: the code from the address the first time, then the secret this window was given. `closed`: this window has no valid key (any more), or its team was deleted from this computer. */
export function remote(url: string, key: { get(): string; set(secret: string): void }, closed: (why: "key" | "deleted") => void): Promise<PeopleSource & StartSource> {
  let ws: WebSocket, n = 0, due = false, sent = new Map<number, { text: string; ok: (v: any) => void; no: (e: Error) => void }>(), open = "", notes: Record<string, string> | null = null, live = false; // live: the line is open and the key was right
  const have: { start?: StartView | null; door?: DoorView; folder?: FolderView; leaving?: LeaveView; me?: Person; people?: Person[]; waiting?: Waiting; claims?: ClaimView[]; team?: ReturnType<PeopleSource["team"]>; computers?: Record<string, ComputerView[]>; rooms?: RoomSummary[]; tasks?: TaskView[]; documents?: DocumentRow[]; docs_fresh?: Record<string, string>; docs_ai?: boolean } & Record<string, unknown> = {}, cbs = new Set<() => void>();
  const changed = () => { if (due) return; due = true; requestAnimationFrame(() => { due = false; for (const f of [...cbs]) f(); }); };
  const post = (what: object) => { if (live) ws.send(JSON.stringify(what)); };
  const ask = (name: string) => (...a: unknown[]) => new Promise<any>((ok, no) => { const id = ++n, text = JSON.stringify({ id, do: name, with: a }); sent.set(id, { text, ok, no }); if (live) ws.send(text); else { sent.delete(id); no(new Error("LiOS on this computer is not answering. Your words are still here.")); } });
  return new Promise((ready) => {
    const dial = () => {
      ws = new WebSocket(url); ws.onopen = () => ws.send(JSON.stringify({ do: "in", with: [key.get()] }));
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data) as { secret?: string; notes?: Record<string, string>; news?: Record<string, unknown>; id?: number; result?: unknown; error?: string };
        if (m.secret) { key.set(m.secret); live = true; changed(); }
        if (m.notes) { if (notes && have.me) for (const [k, v] of Object.entries(notes)) { if (m.notes[k] !== v) post({ do: "note", with: [k, v] }); } else notes = m.notes; if (open) post({ do: "room", with: [open] }); }
        if (m.news) { Object.assign(have, m.news); changed(); if ((have.me || have.start) && notes) ready(source); }
        if (m.id !== undefined) { const s = sent.get(m.id); sent.delete(m.id); if (m.error !== undefined) s?.no(new Error(m.error)); else s?.ok(m.result); }
      };
      ws.onclose = (e) => { live = false; changed(); for (const s of sent.values()) s.no(new Error("LiOS on this computer stopped before it answered. Look whether your words are there before you send them again.")); sent = new Map(); if (e.code === 4401 || e.code === 4410) closed(e.code === 4410 ? "deleted" : "key"); else setTimeout(dial, 500); };
    };
    const docs: DocsSource = {
      documents: () => have.documents ?? "loading", document: (id) => (have[`doc:${id}`] as DocumentView | Failed | undefined) ?? "loading", fresh: () => have.docs_fresh ?? {}, aiHere: () => have.docs_ai ?? false,
      createDocument: ask("createDocument"), renameDocument: ask("renameDocument"), shareDocument: ask("shareDocument"), takeOffDocument: ask("takeOffDocument"), leaveDocument: ask("leaveDocument"), copyDocument: ask("copyDocument"), askAi: ask("askAi"), stopAi: ask("stopAi"), answerSuggestion: ask("answerSuggestion"),
      docOpen: ask("docOpen"), docMore: ask("docMore"), docWrite: ask("docWrite"), docRedone: ask("docRedone"), docDraft: ask("docDraft"), docHere: ask("docHere"), docKeep: ask("docKeep"), docAside: ask("docAside"), docClose: ask("docClose"),
    };
    const source: PeopleSource & StartSource = { docs,
      start: () => (have.me ? null : have.start ?? null), create: ask("create"), join: ask("join"), comeBack: ask("comeBack"), backIn: ask("backIn"), backRead: ask("backRead"), newAnswer: ask("newAnswer"), stopJoin: ask("stopJoin"),
      door: () => have.door ?? "loading", invite: ask("invite"), invitation: ask("invitation"), cancelInvite: ask("cancelInvite"), wayBack: ask("wayBack"), look: ask("look"), letIn: ask("letIn"), refuse: ask("refuse"), takeAnswer: ask("takeAnswer"), removePerson: ask("removePerson"), setRole: ask("setRole"), computers: () => have.computers ?? {}, confirmComputer: ask("confirmComputer"), nameMain: ask("nameMain"), removeComputer: ask("removeComputer"), claims: () => have.claims ?? [], stopClaim: ask("stopClaim"),
      folder: () => have.folder, chooseFolder: ask("chooseFolder"), leaveFolder: ask("leaveFolder"), lookInFolder: ask("lookInFolder"), writeFolderAgain: ask("writeFolderAgain"), lostFile: ask("lostFile"), accessTaken: ask("accessTaken"),
      leaving: () => have.leaving ?? { state: "possible" }, goOn: ask("goOn"), mend: ask("mend"), moveIn: ask("moveIn"), leaveTeam: ask("leaveTeam"), stayInTeam: ask("stayInTeam"), deleteHere: ask("deleteHere"),
      team: () => have.team ?? { name: "", colour: 0 }, reopen: (id) => { if (id) post({ do: "room", with: [id] }); changed(); },
      me: () => have.me!, people: () => have.people ?? [], waiting: () => (live ? have.waiting ?? null : STOPPED), rooms: () => have.rooms ?? "loading", tasks: () => have.tasks ?? "loading",
      room: (id) => { if (open !== id) { open = id; post({ do: "room", with: [id] }); } return (have[`room:${id}`] as RoomView | Failed | undefined) ?? "loading"; },
      subscribe: (f) => { cbs.add(f); return () => { cbs.delete(f); }; }, can: { files: false, ai: false },
      note: (k, v) => { if (v !== undefined && notes![k] !== v) { notes![k] = v; post({ do: "note", with: [k, v] }); } return notes![k] ?? ""; },
      read: (r, m) => post({ do: "read", with: [r, m] }), typing: () => {}, older: async () => {}, openFile: async () => { throw new Error("Files are not here yet."); }, cancelFile: async () => {},
      send: async (r, m) => { if (m.files.length) throw new Error("Files can't be sent yet."); await ask("send")(r, { ...m, files: [] }); },
      retry: ask("retry"), editMessage: ask("editMessage"), deleteMessage: ask("deleteMessage"), createRoom: ask("createRoom"), leaveRoom: ask("leaveRoom"), createTask: ask("createTask"), changeTask: ask("changeTask"), deleteTask: ask("deleteTask"), settleTask: ask("settleTask"),
    };
    dial();
  });
}
