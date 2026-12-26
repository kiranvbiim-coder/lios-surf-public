// What the host last read from the calendar's link (src-tauri/src/calendar.rs). The link itself never comes to the window.
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "../host";
import { quiet } from "../failed";
import type { CalendarEvent } from "../mail/source";

export interface Entry extends CalendarEvent { text: string | null; tentative: boolean }
export interface Calendar { server: string | null; readAt: number | null; problem: string | null; events: Entry[]; skipped: number; unknownZones: string[]; cut: boolean; knownFrom: number; knownTo: number }
const NONE: Calendar = { server: null, readAt: null, problem: null, events: [], skipped: 0, unknownZones: [], cut: false, knownFrom: 0, knownTo: 0 };

export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
let now: Calendar = NONE;
const hearing = new Set<() => void>();
const set = (next: Calendar) => { now = next; for (const hear of hearing) hear(); };
export const calendarNow = () => now;
export const hearCalendar = (hear: () => void) => { hearing.add(hear); return () => { hearing.delete(hear); }; };

/** The host decides whether the link is asked again (at most every 15 minutes unless `again`). */
export const readCalendar = async (again = false): Promise<Calendar> => { set({ ...NONE, ...(await invoke<Partial<Calendar> | null>("calendar_read", { again, zone: zone() })) }); return now; };
export const setCalendar = async (link: string): Promise<void> => set({ ...NONE, ...(await invoke<Partial<Calendar>>("calendar_set", { link, zone: zone() })) });
export const removeCalendar = async (): Promise<void> => { await invoke<void>("calendar_remove"); set(NONE); };

export function useCalendar(): Calendar {
  useEffect(() => {
    const look = () => void readCalendar().catch(quiet("the calendar is looked at again later; its page says what is wrong"));
    look();
    const id = setInterval(look, 15 * 60_000);
    return () => clearInterval(id);
  }, []);
  return useSyncExternalStore(hearCalendar, calendarNow);
}
