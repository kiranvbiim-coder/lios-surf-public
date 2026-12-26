// Words about entries, and the file for making one. No React, no host.
import { findOpenTime, localDate } from "../mail/freeTime";
import type { Calendar, Entry } from "./store";

/** Entries that are not over, the next first. */
export function comingUp(events: readonly Entry[], at: number, zone: string, most: number): Entry[] {
  const today = localDate(at, zone);
  return events.filter((e) => (e.allDay ? e.end > today : Date.parse(e.end) > at)).slice(0, most);
}

export function when(e: Entry, zone: string): string {
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: e.allDay ? "UTC" : zone });
  if (e.allDay) return `${day.format(new Date(`${e.start}T00:00:00Z`))}, all day`;
  const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: zone });
  return `${day.format(new Date(e.start))}, ${clock.format(new Date(e.start))}–${clock.format(new Date(e.end))}`;
}

export const lineOf = (e: Entry, zone: string) => `${when(e, zone)}: ${e.title}${e.location ? ` (${e.location})` : ""}${e.tentative ? ", tentative" : ""}${e.busy ? "" : ", marked free"}`;

/** What must be said with any answer out of the kept entries: when they were read, and every way they may be incomplete or wrong. */
export function caveat(c: Calendar): string {
  return [c.readAt ? `Read ${new Date(c.readAt).toLocaleString()}.` : "Not read yet.",
    c.problem && `The last read failed (${c.problem}), so this may be out of date.`,
    c.cut && "Not everything was read: the repeating entries were too many. Entries are missing.",
    c.skipped > 0 && `${c.skipped} entries could not be read and are missing.`,
    c.unknownZones.length > 0 && `Unknown time zones (${c.unknownZones.join(", ")}): those entries may stand at the wrong time.`].filter(Boolean).join(" ");
}

/** Outside what was read, nothing may be answered: neither "nothing stands there" nor "free". */
export function within(c: Calendar, from: number, to: number): void {
  if (from >= c.knownFrom && to <= c.knownTo) return;
  const day = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  throw new Error(c.knownTo ? `The calendar is known from ${day(c.knownFrom)} to ${day(c.knownTo)} only. Ask for days inside it.` : "The calendar has not been read yet.");
}

/** Free time on working days, 09:00 to 18:00. A tentative entry counts as busy. */
export const freeSlots = (events: readonly Entry[], from: Date, days: number, minutes: number, zone: string) =>
  findOpenTime(events, { from, to: new Date(from.getTime() + days * 86_400_000), durationMinutes: minutes, dayStart: "09:00", dayEnd: "18:00", timeZone: zone, includeWeekends: false, maxSlots: 20 });

/** Text of an .ics file: whatever stands in a title or a place stays inside its own line, so it cannot add a second entry or an attendee. */
const escaped = (words: string) => words.replace(/\\/g, "\\\\").replace(/[;,]/g, "\\$&").replace(/\r\n|\r|\n/g, "\\n").replace(/[\u0000-\u001f\u007f]/g, " ");
const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, "");

export interface Wished { title: string; start: number; end: number; place?: string }
export function icsOf({ title, start, end, place }: Wished, uid: string, made: number): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Limuria//LiOS-Surf//EN", "BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${stamp(made)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${escaped(title)}`, ...(place ? [`LOCATION:${escaped(place)}`] : []), "END:VEVENT", "END:VCALENDAR"];
  return `${lines.join("\r\n")}\r\n`;
}
