// Every sentence about safety and time in one place (CONTRACT 6.5). Never on screen: keeper, term, peer, sync, ids.
import type { FileView, Person, PersonId, SaveState, TaskStatus, Waiting } from "./source.ts";

export const STATUS: Record<TaskStatus, string> = { todo: "To do", doing: "Doing", done: "Done" };

export function names(ids: readonly PersonId[], people: readonly Person[], me?: PersonId): string {
  const list = ids.map((id) => (id === me ? "you" : people.find((p) => p.id === id)?.name ?? "someone who left"));
  if (list.length <= 1) return list[0] ?? "nobody";
  if (list.length <= 3) return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
  return `${list.slice(0, 2).join(", ")} and ${list.length - 2} others`;
}

interface Read { kind: "channel" | "private"; grows?: boolean; name: string; people: PersonId[]; left?: string }
/** Who gets what is written there from now on. Someone taken out of the team keeps what they had, but gets nothing new. */
export const readers = (r: Pick<Read, "people">, people: readonly Person[]): PersonId[] => r.people.filter((id) => !people.find((p) => p.id === id)?.removed);
const count = (n: number) => (n === 1 ? "1 person" : `${n} people`);
/** The line under a title. Never "everyone": the number and, pressed, the names. */
export function seenBy(r: Read, people: readonly Person[], me: PersonId): string {
  const who = readers(r, people), others = who.filter((id) => id !== me);
  if (r.left) return r.left === "removed" ? "You are no longer in it. What you have stays readable here." : "You left. What you have stays readable here.";
  if (r.grows) return `${count(who.length)} can see this now, more can be added`;
  if (!others.length) return "Only you can see this";
  return r.kind === "private" && others.length === 1 ? `Only you and ${names(others, people)} can see this` : `${count(who.length)} can see this`;
}
/** At the very beginning of a conversation. No date: nobody's clock says it in a way that can be trusted. */
export const beganHere = (r: Read, people: readonly Person[], me: PersonId): string => `${r.name} began here.${r.left ? "" : ` ${seenBy(r, people, me).replace("see this", "see it")}.`}`;
/** What the box to write in says: to whom. */
export function writeTo(r: Read, people: readonly Person[], me: PersonId): string {
  const who = readers(r, people), others = who.filter((id) => id !== me);
  if (!others.length) return `Write in ${r.name}`;
  return r.kind === "private" && !r.grows ? `Message ${names(others, people)}` : `Message ${count(who.length)} in ${r.name}`;
}

/** Empty when all is well: people should only read about saving when it matters. */
export function saveWords(save: SaveState, people: readonly Person[]): { text: string; bad: boolean } {
  switch (save.at) {
    case "everyone": return { text: "", bad: false };
    case "with": return { text: `Saved here and with ${names(save.people, people)}`, bad: false };
    case "here": return { text: "Saved here", bad: false };
    case "drive_full": case "not_saved": return { text: `Not saved: ${save.why}`, bad: true };
  }
}

export function waitingWords(w: NonNullable<Waiting>): { title: string; text: string } {
  if (w.kind === "removed" && w.left) return { title: "You left this team", text: "What is here stays readable on this computer. Nothing new arrives, and what you write here reaches nobody." };
  if (w.kind === "removed" && w.computer) { const rest = "What is here stays readable. Nothing new arrives, and what you write here reaches nobody."; return w.back ? { title: "You came back on another computer, so this one is locked out", text: `${rest} If that was not you, somebody has your rescue key: use it yourself again at once, on a new computer.` } : { title: "This computer was taken out of the team", text: `${w.only ? "If you still belong to the team, ask for a new invitation." : "You are still in the team on another computer."} ${rest}` }; }
  if (w.kind === "removed") return { title: "You are no longer in this team", text: `${w.by ? `${w.by} took you out of the team. ` : ""}What you have stays readable on this computer. Nothing new arrives, and what you write here reaches nobody.` };
  if (w.kind === "trouble") return { title: "LiOS needs your attention", text: w.text };
  if (w.kind === "restored") {
    const lost = w.missing === 1 ? "One thing" : w.missing ? `${w.missing} things` : "Something", kept = `What you write is kept here. Waiting since ${clock(w.since)}.`;
    if (w.damaged) return { title: "A part of this computer's data was damaged", text: w.go_on === "yes" ? `${lost} can't be found with anyone here. Wait for the others, or go on without it. The damaged files are kept.`
      : w.go_on === "alone" ? `${lost} can't be read any more, and this computer knows nobody else who has it. The damaged files are kept. ${kept}`
      : `What could still be read is here. The rest comes by itself when somebody of your team is on. ${kept}` };
    return { title: "This computer was restored from a backup", text: w.go_on === "yes" ? `${lost} this computer did since then, such as taking somebody out, can't be found with anyone here. Wait for the others, or go on without it.`
      : w.go_on === "alone" ? `${w.were?.length ? `${some(w.were)} ${w.were.length > 1 ? "were" : "was"} in your team when this computer was last on. What it did since the backup comes back by itself when ${w.were.length > 1 ? "one of them" : some(w.were)} is on.` : `${lost} this computer did since then can't be found here, such as inviting somebody.`} ${kept}`
      : `It catches up by itself when somebody of your team is on. ${kept} If nobody of them can ever be on again, everything here stays readable, and you can start a new team.` };
  }
  if (w.kind === "forgotten" && w.apart) return { title: "A private conversation from after the backup is missing here", text: "It comes back when the others in it are on, if they still have it." };
  if (w.kind === "forgotten" && w.ask?.length) { const all = w.ask.map((p) => p.name); return { title: `${all.length > 1 ? "Are" : "Is"} ${some(all)} still in your team?`, text: `What happened after the backup is here again. ${some(all)} came into your team then, and this computer can't tell whether you took ${all.length > 1 ? "one of them" : some(all)} out again at the very end. Until you say so, nobody comes in. You can work as usual meanwhile.` }; }
  if (w.kind === "forgotten" && w.over) return { title: "What happened after the backup can't count any more", text: "It is here again, but this computer's place in the team was changed in that time, or you are no longer the owner. Go on without it, and invite again whoever joined then. You can work as usual meanwhile." };
  if (w.kind === "forgotten" && w.gave?.length) return { title: "Something from after the backup is still missing", text: `${some(w.gave)} ${w.gave.length > 1 ? "were" : "was"} on and gave back all there was. The last thing this computer did then is not in it. ${w.were?.length ? `It comes back only if ${some(w.were)} ${w.were.length > 1 ? "have" : "has"} it.` : `Nobody else was in your team then, so don't wait: go on without it, and invite ${some(w.gave)} again.`} You can work as usual meanwhile.` };
  if (w.kind === "forgotten") return { title: "This computer doesn't know yet what happened after its backup", text: `${w.were?.length ? `${some(w.were)} ${w.were.length > 1 ? "were" : "was"} in your team then. It comes back by itself when ${w.were.length > 1 ? "one of them" : some(w.were)} is on.` : "Somebody may have joined then. It comes back by itself when their computer is on."} You can work as usual meanwhile.` };
  if (w.kind === "stuck") {
    const waits = `${w.waiting ? `${w.waiting === 1 ? "1 change waits" : `${w.waiting} changes wait`} and ` : ""}what is written now waits until you put it in order.`;
    return w.ended ? { title: "Your team has no main computer that counts", text: `Whoever named it no longer has the right to. Nothing is lost, but ${waits}` }
      : { title: "The order of your team's words is broken", text: `Two different things got the same place in it. That happens when a computer comes back from an old copy, or when somebody else has its keys. Nothing is lost, but ${waits}` };
  }
  if (w.kind === "update") return { title: "Somebody in your team has a newer LiOS", text: "Not all they write can be shown here. Update LiOS on this computer, and it comes. Nothing is lost." };
  if (w.kind === "ask_owner") { const who = w.name ?? "the owner of the team"; return w.restored ? { title: "This computer was restored from a backup", text: `It is the main computer of your team, and only ${who} can say how it goes on. Your words wait here until ${who} chooses another main computer, in LiOS under People.` }
    : w.idle ? { title: "The main computer is on, but something waits for it", text: `New words or a new person in a chat may not count yet. Nothing is lost. ${w.yours ? "Choose another main computer under People, and it goes on" : `Ask ${who} to choose another main computer, in LiOS under People`}.` }
    : { title: "The order of your team's words is broken", text: `Nothing is lost${w.waiting ? `, but ${w.waiting === 1 ? "1 change waits" : `${w.waiting} changes wait`}` : ""}. Ask ${who}: LiOS shows a button for it there.` }; }
  if (w.kind === "copied") return { title: "This is a copy of another computer", text: "Is the other computer still in use? Until you say so, nothing goes out from here and nothing arrives." };
  if (w.kind === "offline") return { title: "You're offline", text: "Keep writing. It is saved here and goes out by itself when you're back." };
  const stuck = "Someone near it should close and open LiOS there.";
  if (w.kind === "alone" && w.folder) return { title: "Nobody else is here right now", text: "Keep writing. It goes out through the shared folder, and the others get it from there." };
  if (w.kind === "alone" && w.silent) return { title: `${w.name} is not answering since ${clock(w.since!)}`, text: `Keep writing. It is saved here and goes out by itself when that computer answers again. ${stuck}` };
  if (w.kind === "alone") return { title: "Nobody else is here right now", text: `Keep writing. It is saved here and goes out by itself when ${w.name} is on.` };
  const n = w.waiting === 1 ? "1 change waits" : `${w.waiting} changes wait`;
  return { title: `${w.name} is ${w.silent ? "not answering" : "off"} since ${clock(w.since)}`, text: `${w.waiting ? `Keep working. ${n} for it, and people who are here already have them.` : "Keep working. People who are here still get everything."}${w.silent ? ` ${stuck}` : ""}` };
}

export function bytes(n: number): string {
  if (n < 1000) return `${n} bytes`;
  if (n < 1_000_000) return `${Math.round(n / 1000)} KB`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)} MB`;
}
export function fileWords(f: FileView): { text: string; bad: boolean } {
  switch (f.state.at) {
    case "ready": return { text: bytes(f.bytes), bad: false };
    case "sending": return { text: `Sending, ${bytes(f.state.done)} of ${bytes(f.bytes)}`, bad: false };
    case "waiting": return { text: `${bytes(f.bytes)}, waiting to send`, bad: false };
    case "failed": return { text: `Not sent: ${f.state.why}`, bad: true };
    case "elsewhere": return { text: `${bytes(f.bytes)}, still on ${f.state.who}'s computer`, bad: false };
  }
}

export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const between = (a: Date, b: Date) => Math.round((day(a) - day(b)) / 86_400_000);

export function dayWords(iso: string, now = new Date()): string {
  const d = new Date(iso), n = between(now, d);
  if (n === 0) return "Today";
  if (n === 1) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}
export function dueWords(due: string, done: boolean, now = new Date()): { text: string; late: boolean } {
  const d = new Date(`${due}T00:00`), n = between(d, now);
  if (n < 0 && !done) return { text: n === -1 ? "was due yesterday" : `was due ${-n} days ago`, late: true };
  if (n === 0) return { text: "due today", late: false };
  if (n === 1) return { text: "due tomorrow", late: false };
  if (n > 1 && n < 7) return { text: `due ${d.toLocaleDateString([], { weekday: "long" })}`, late: false };
  return { text: `due ${d.toLocaleDateString([], { day: "numeric", month: "short" })}`, late: false };
}
/** Names for a sentence, not more than three. */
export const some = (all: string[]): string => (all.length > 3 ? `${all.slice(0, 2).join(", ")} and ${all.length - 2} others` : new Intl.ListFormat("en").format(all));
