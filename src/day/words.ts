// What stands on My day, worked out from what is kept. No React, no host; the clock is handed in.
import type { Entry } from "../calendar/store";
import { localDate } from "../mail/freeTime";
import type { RunNote } from "./store";

export const clockOf = (at: number, zone: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: zone }).format(at);

export interface Timed { id: string; when: string; title: string; says: string }
/** The entries of today that are not over, the all-day ones last. */
export function todays(events: readonly Entry[], now: number, zone: string): Timed[] {
  const today = localDate(now, zone);
  const on = events.filter((e) => (e.allDay ? e.start <= today && today < e.end : Date.parse(e.end) > now && localDate(Date.parse(e.start), zone) <= today));
  return [...on].sort((a, b) => Number(a.allDay) - Number(b.allDay) || Date.parse(a.start) - Date.parse(b.start)).map((e) => {
    const start = Date.parse(e.start), soon = Math.ceil((start - now) / 60_000);
    const near = e.allDay ? "All day" : start <= now ? "Now" : soon <= 90 ? `In ${soon} ${soon === 1 ? "minute" : "minutes"}` : e.location ?? "";
    return {
      id: e.id, title: e.title,
      when: e.allDay || localDate(start, zone) < today ? "Today" : clockOf(start, zone),
      says: [near, e.tentative ? "tentative" : "", "from your calendar"].filter(Boolean).join(" · "),
    };
  });
}

export interface Done { key: string; job: string; when: string; title: string; says: string; chat: string | null; act: "run" | "chat" | null; wrong: boolean }
/** What the saved jobs did yesterday and today, the newest first. A job that did not run stands once, with how often. Only what the log holds is said: no file is
 *  named and nothing is judged. `titles`: the jobs there are, by their id. A run that goes on is not "done": it stands nowhere here. */
export function didRows(runs: readonly RunNote[], titles: ReadonlyMap<string, string>, now: number, zone: string): Done[] {
  const today = localDate(now, zone), yesterday = localDate(now - 86_400_000, zone);
  const day = (n: RunNote) => (n.end === "not run" && n.day ? n.day : localDate(n.at, zone));
  const fresh = runs.filter((n) => titles.has(n.job) && n.end !== "begun" && day(n) >= yesterday).sort((a, b) => b.at - a.at);
  const missed = new Map<string, number>();
  for (const n of fresh) if (n.end === "not run") missed.set(n.job, (missed.get(n.job) ?? 0) + 1);
  const seen = new Set<string>();
  return fresh.flatMap((n): Done[] => {
    if (n.end === "not run") {
      if (seen.has(n.job)) return [];
      seen.add(n.job);
    }
    const title = titles.get(n.job)!, times = missed.get(n.job) ?? 0;
    const when = day(n) === today ? (n.end === "not run" ? "Today" : clockOf(n.at, zone)) : "Yesterday";
    const row = { key: `${n.job} ${n.at} ${n.end}`, job: n.job, when, chat: n.chat };
    if (n.end === "done") return [{ ...row, title: `${title} is done`, says: "A saved job.", act: n.chat ? "chat" as const : null, wrong: false }];
    if (n.end === "not run") return [{ ...row, title: `${title} did not run`, says: `${n.why ?? "It was not run"}.${times > 1 ? ` ${times} times since yesterday.` : ""}`, act: "run" as const, wrong: true }];
    if (n.end === "cut off") return [{ ...row, title: `${title} was cut off`, says: "LiOS-Surf closed while it ran.", act: "run" as const, wrong: true }];
    return [{ ...row, title: `${title} did not finish`, says: "A saved job.", act: n.chat ? "chat" as const : "run" as const, wrong: true }];
  });
}

/** The one sentence: what stops LiOS first, then the next thing with a time. */
export function answer(o: { asking: boolean; next: Timed | undefined; left: number; blind: boolean }): string {
  const then = o.next ? ` ${o.next.when === "Today" ? "today" : o.next.when}, ${o.next.title}.` : "";
  if (o.asking) return `First, answer LiOS: it is waiting.${o.next ? ` Then${then}` : ""}`;
  if (o.next) return o.next.when === "Today" ? `Today, ${o.next.title}.` : `Next:${then}`;
  if (o.left) return "Nothing has a time. Take the list at your own pace.";
  return o.blind ? "LiOS cannot see your day yet." : "Nothing waits for you today.";
}
