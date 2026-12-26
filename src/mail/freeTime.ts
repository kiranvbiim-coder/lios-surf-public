// Open time between busy events. Taken from LIOS-BETA (ours), src/server/personalCalendar.ts, "Open time": unchanged in what it does, without its server around it.
import type { CalendarEvent } from "./source";

const MAX_WINDOW_DAYS = 31;

const zoneParts = (instant: number, timeZone: string) => Object.fromEntries(new Intl.DateTimeFormat("en-US", {
  timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
}).formatToParts(new Date(instant)).map((part) => [part.type, part.value]));

/** YYYY-MM-DD of an instant in a time zone. */
export function localDate(instant: number, timeZone: string): string {
  const parts = zoneParts(instant, timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** The instant a wall-clock time (minutes after midnight on `date`) happens in `timeZone` (DST-aware, two passes). */
export function wallTimeToInstant(date: string, minutes: number, timeZone: string): number {
  const wall = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  const offset = (instant: number) => {
    const parts = zoneParts(instant, timeZone);
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second)) - Math.floor(instant / 1_000) * 1_000;
  };
  const first = wall - offset(wall);
  return wall - offset(first);
}

export interface OpenTimeOptions { from: Date; to: Date; durationMinutes: number; dayStart: string; dayEnd: string; timeZone: string; includeWeekends: boolean; maxSlots?: number }
export interface OpenSlot { start: string; end: string; minutes: number }

const minutesOf = (clock: string) => { const [hours, minutes] = clock.split(":").map(Number); return hours! * 60 + minutes!; };

/** Open time inside working hours, in the person's time zone. Events marked free do not block; an all-day busy event blocks its whole day. */
export function findOpenTime(events: readonly CalendarEvent[], options: OpenTimeOptions): OpenSlot[] {
  const busy = events.filter((event) => event.busy).map((event) => event.allDay
    ? [wallTimeToInstant(event.start, 0, options.timeZone), wallTimeToInstant(event.end, 0, options.timeZone)] as const
    : [Date.parse(event.start), Date.parse(event.end)] as const).sort((a, b) => a[0] - b[0]);
  const slots: OpenSlot[] = [];
  const from = options.from.getTime(), to = options.to.getTime(), needed = options.durationMinutes * 60_000;
  const dayStart = minutesOf(options.dayStart), dayEnd = minutesOf(options.dayEnd);
  const maxSlots = options.maxSlots ?? 30;
  let date = localDate(from, options.timeZone);
  for (let guard = 0; guard <= MAX_WINDOW_DAYS + 1 && slots.length < maxSlots; guard += 1) {
    const dayBegin = wallTimeToInstant(date, 0, options.timeZone);
    if (dayBegin >= to) break;
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (options.includeWeekends || (weekday !== 0 && weekday !== 6)) {
      let cursor = Math.max(from, wallTimeToInstant(date, dayStart, options.timeZone));
      const close = Math.min(to, wallTimeToInstant(date, dayEnd, options.timeZone));
      for (const [start, end] of busy) {
        if (end <= cursor || start >= close) continue;
        if (start - cursor >= needed) slots.push({ start: new Date(cursor).toISOString(), end: new Date(start).toISOString(), minutes: Math.round((start - cursor) / 60_000) });
        cursor = Math.max(cursor, end);
        if (cursor >= close || slots.length >= maxSlots) break;
      }
      if (close - cursor >= needed && slots.length < maxSlots) slots.push({ start: new Date(cursor).toISOString(), end: new Date(close).toISOString(), minutes: Math.round((close - cursor) / 60_000) });
    }
    date = localDate(dayBegin + 36 * 3_600_000, options.timeZone);
  }
  return slots;
}
