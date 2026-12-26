// The team part for looking at the screens: `?mock&team=<scene>`. A made-up company (team/ui/demo) told as the host tells it, through the same channel, so
// that what is seen is what the real window draws. Scenes: those of the demo ("normal", "member", "alone" ...), "start:<step>" for a computer on its way into a
// team, "claim" and "claimed", "both" for somebody in two teams, "off" for nobody's team yet, and "at:<state>", "damaged", "two" for what the helper says about itself.
import { demoDoor, demoStart, STEPS, type DoorScene } from "../../team/ui/demo/door.ts";
import type { FolderView, PeopleSource } from "../../team/ui/source.ts";
import { teamDocs } from "./teamDocs";
import type { At, Question, Told } from "../teampart/source";

const SAYS: Partial<Record<At, string>> = { keys: "The Mac did not hand over the key of your team. Unlock your keychain, then try again.", broken: "The team part of LiOS did not start. Your messages are safe on this computer." };
/** Made up; as long as a real one. */
const KEY = `lios-rescue1.${"MADEUPKEY".repeat(43)}Q7RZ4K`;
const PARTS = ["team", "me", "people", "waiting", "claims", "computers", "leaving", "door", "rooms", "tasks"] as const;

/** The folder's states with the helper's own sentences (team/src/app/folder.ts). */
const FOLDERS: Record<string, Partial<FolderView>> = {
  none: { path: null, state: "none" }, ok: { state: "ok" }, looking: { state: "looking", title: "LiOS is reading the shared folder" },
  away: { state: "away", wrong: true, title: "The shared folder is not there", text: "/Users/quinn/Google Drive/Nair Furniture team can't be found. If it is on a drive or a server, connect it. If it was moved, choose it again. LiOS goes on looking for it." },
  full: { state: "full", wrong: true, title: "There is no room in the shared folder", text: "It is full, or the disk of this computer is. What you write waits here and goes out when there is room." },
  emptied: { state: "emptied", wrong: true, title: "Most files are gone from the shared folder", text: "Put them back from its bin, or let LiOS write everything again." },
  foreign: { state: "foreign", wrong: true, title: "This folder belongs to another team", text: "Choose the one your team uses. LiOS has put nothing in.", people: [{ id: "p", name: "Priya Nair", last: null }, { id: "r", name: "Ravi", last: null }] },
  lost: { state: "ok", lost: [{ id: "f1", text: "One file from Ravi in the shared folder is lost. Nobody who uses this folder has it any more. Ask Ravi what is missing since yesterday." }], more: ["One file in the shared folder is damaged. Priya Nair's computer is asked to write it again."] },
  access: { state: "ok", access: [{ id: "x", name: "Vikram", text: "Vikram is out of the team and can't read anything new, but can still open the folder itself: delete files in it, and see when your team works. Take Vikram off it where the folder was shared: in Google Drive, OneDrive, Dropbox or on your server. LiOS can't do that for you." }] },
};

export function teamMock(scene: string, tell: (channel: number, told: Told) => void): Record<string, (a: never) => unknown> {
  const [kind, step] = scene.split(":"), starting = kind === "start" ? demoStart(step as (typeof STEPS)[number]) : null, at = kind === "at" ? (step as At) : "running";
  const inTeam = !starting && kind !== "off" && kind !== "making" && kind !== "damaged";
  const team: PeopleSource | null = inTeam ? demoDoor((kind === "alone" ? "empty" : ["at", "two", "claim", "claimed", "both", "restored", "stuck", "folder", "docs_none", "docs_failed", "docs_noai", "first", "rescue"].includes(kind) ? "normal" : kind) as DoorScene, kind === "claimed" ? "stop" : kind === "claim" ? "see" : undefined) : null;
  if (team && kind === "restored") team.waiting = () => ({ kind: "restored", missing: 0, since: new Date(Date.now() - 864e5).toISOString(), go_on: "alone" });
  if (team && kind === "stuck") team.waiting = () => ({ kind: "stuck", waiting: 2 });
  let kept = false, channel: number | null = null, room: string | undefined;
  const say = (told: Told) => { if (channel !== null) tell(channel, told); };
  // A second team with its own rooms: nothing of the first may stand in it.
  const second = kind === "both" ? demoDoor("empty") : null, rooms = new Map<string, string>();
  const other = () => { if (!second) return; for (const part of PARTS) { const value = second[part](); if (value !== "loading") say({ t: "news", team: "two", part, value: part === "team" ? { ...(value as object), name: "Chess club" } : value }); } const at = rooms.get("two"); if (at) say({ t: "news", team: "two", part: `room:${at}`, value: second.room(at) }); };
  second?.subscribe(other);
  const docs = team ? teamDocs(() => all(), kind) : null;
  let folder: FolderView = { path: "/Users/quinn/Google Drive/Nair Furniture team", state: "ok", title: "", text: "", more: [], people: [{ id: "p", name: "Priya Nair", last: new Date(Date.now() - 36e5).toISOString() }, { id: "r", name: "Ravi", last: null }], lost: [], access: [], ...FOLDERS[kind === "folder" ? step ?? "none" : "none"] };
  const inFolder: Record<string, (a: string) => void> = { chooseFolder: (path) => { folder = { ...folder, ...FOLDERS.ok, path }; }, leaveFolder: () => { folder = { ...folder, path: null, state: "none", title: "", text: "", wrong: undefined }; }, lookInFolder: () => {}, writeFolderAgain: () => { folder = { ...folder, state: "ok", title: "", text: "", wrong: undefined }; }, lostFile: (id) => { folder = { ...folder, lost: folder.lost.filter((l) => l.id !== id) }; }, accessTaken: (id) => { folder = { ...folder, access: folder.access.filter((l) => l.id !== id) }; } };
  const all = () => { if (!team) return; if (docs) for (const [part, value] of Object.entries(docs.parts())) say({ t: "news", team: "one", part, value }); say({ t: "news", team: "one", part: "folder", value: folder }); for (const part of PARTS) { const value = team[part](); if (value !== "loading") say({ t: "news", team: "one", part, value }); } if (room) say({ t: "news", team: "one", part: `room:${room}`, value: team.room(room) }); };
  team?.subscribe(all);
  return {
    team_part_here: () => (kind === "off" || kind === "making" || starting ? "off" : "on"),
    team_part_open: ((a: { onNews: { id: number } }) => {
      channel = a.onNews.id;
      say({ t: "state", ...(kind === "making" ? { entering: true as const } : {}), at: kind === "off" ? "off" : at, says: SAYS[at] ?? null, ...(kind === "first" ? { filevault: false as const } : {}), teams: kind === "damaged" ? [{ team: "one", error: "Some of its files on this computer are damaged.", damaged: true }] : kind === "both" ? [{ team: "one" }, { team: "two" }] : kind === "two" ? [{ team: "one" }, { team: "two", error: "It was made by a newer LiOS. Update LiOS on this computer." }] : [{ team: "one" }] });
      if (starting) say({ t: "news", team: "new", part: "start", value: starting.view });
      if (at !== "starting") { all(); other(); }
    }) as never,
    team_part_ask: (async ({ question: q }: { question: Question }) => {
      if (q.t === "rescue") return { key: kind === "rescue" && !kept ? KEY : null };
      if (q.t === "rescueDone") { kept = true; return null; }
      if (second && (q as { team?: string }).team === "two") {
        if (q.t === "look") { if (q.room) rooms.set("two", q.room); other(); return null; }
        if (q.t === "do") return (second[q.call as keyof PeopleSource] as (...a: unknown[]) => unknown).apply(second, q.with);
      }
      if (q.t === "look") { room = q.room; all(); return null; }
      if (q.t === "do" && q.call in inFolder) { inFolder[q.call]!(String(q.with[0])); all(); return null; }
      if (q.t === "do" && docs && q.call in docs.calls) return docs.calls[q.call]!(...(q.with as never[]));
      if (q.t === "do" && team) return (team[q.call as keyof PeopleSource] as (...a: unknown[]) => unknown).apply(team, q.with);
      if (q.t === "create" || q.t === "join") { // as the host: it says that it is at it, and takes that back with the answer
        say({ t: "state", at: "off", says: null, teams: [], entering: true });
        await new Promise((r) => setTimeout(r, 900));
        say({ t: "state", at: "off", says: null, teams: [] });
        throw new Error("This is the demo: nothing is made here.");
      }
      if (q.t === "repair") throw new Error("This is the demo: nothing is made here.");
      return null;
    }) as never,
    team_part_rescue_qr: () => Array.from({ length: 77 }, (_, y) => Array.from({ length: 77 }, (_, x) => ((x * 7 + y * 13 + x * y) % 5 < 2 ? "1" : "0")).join("")), team_part_rescue_save: () => null, team_part_print: () => null,
    team_part_typed: ((a: { key: string; text: string }) => { team?.note(a.key, a.text); return null; }) as never,
    team_part_again: () => null, team_part_close: () => { channel = null; return null; },
  };
}
