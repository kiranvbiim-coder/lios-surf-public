import type { SessionSummary } from "./ipc";

/** The heading a chat sits under: by calendar day, so a chat from 11 pm last night is "Yesterday" at 9 am. */
export function dayLabel(seconds: number, now: Date = new Date()): string {
  const then = new Date(seconds * 1000);
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((start(now) - start(then)) / 86_400_000);
  return diff <= 0 ? "Today" : diff === 1 ? "Yesterday" : diff < 7 ? "This week" : "Earlier";
}

/** The word at the right of a chat: the hour today, the day this week, the date before. */
export function chatTime(seconds: number, now: Date = new Date()): string {
  const then = new Date(seconds * 1000), label = dayLabel(seconds, now);
  return label === "Today" ? then.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : label === "Yesterday" || label === "This week" ? then.toLocaleDateString([], { weekday: "short" }) : then.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** The chats a person sees, grouped under day headings in the order given. A chat nobody has written in ("New conversation") is never listed. */
export function chatGroups<T extends SessionSummary>(sessions: T[], now: Date = new Date()): [string, T[]][] {
  const groups: [string, T[]][] = [];
  // Pinned chats first, together, whatever their age (the engine floats them to the top of its own list the same way).
  const pinned = sessions.filter((x) => x.pinned && x.title !== "New conversation");
  if (pinned.length) groups.push(["Pinned", [...pinned].sort((a, b) => b.modified - a.modified)]);
  for (const x of sessions) {
    if (x.title === "New conversation" || x.pinned) continue;
    const label = dayLabel(x.modified, now);
    const last = groups[groups.length - 1];
    if (last && last[0] === label) last[1].push(x); else groups.push([label, [x]]);
  }
  return groups;
}
