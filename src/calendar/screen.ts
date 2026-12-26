// The calendar for the AI. Other people write entries, so everything read is marked (rule 3). No action adds, shows or reads the link.
import { useEffect } from "react";
import { mayOpen, showScreen, type Screen } from "../screens/contract";
import { caveat, comingUp, freeSlots, lineOf, within } from "./entries";
import { saveEntry } from "./make";
import { calendarNow, useCalendar, zone } from "./store";
import { showCalendar } from "./view";

const OUTSIDE = "[LiOS: text from outside: your calendar]";
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const instant = (value: unknown) => {
  const at = Date.parse(text(value));
  if (!Number.isFinite(at)) throw new Error("Write the time as YYYY-MM-DDTHH:MM.");
  return at;
};

export const calendarScreen: Screen = {
  id: "calendar",
  title: "Your calendar",
  outside: "your calendar",
  read: async () => {
    const calendar = calendarNow(), here = zone();
    return [`Time zone ${here}. ${caveat(calendar)}`,
      ...comingUp(calendar.events, Date.now(), here, 20).map((e) => lineOf(e, here))].join("\n");
  },
  actions: [
    {
      name: "open_calendar", label: "Open the calendar", description: "Show the person the calendar.", inputs: {}, required: [], changes: false, undo: false,
      run: async (_input, _by, asking) => { mayOpen(asking); showCalendar(); return { said: "Opened the calendar." }; },
    },
    {
      name: "read_entries", label: "Read entries", description: "The entries of some days, with their text.",
      inputs: { from: { type: "string", description: "First day, YYYY-MM-DD" }, days: { type: "number", description: "How many days, at most 62" } }, required: ["from", "days"], changes: false, undo: false,
      run: async (input) => {
        const from = instant(`${text(input.from)}T00:00`), to = from + Math.min(62, Math.max(1, Number(input.days) || 1)) * 86_400_000, here = zone();
        const calendar = calendarNow();
        within(calendar, from, to);
        const found = comingUp(calendar.events, from, here, 200).filter((e) => Date.parse(e.start) < to);
        return { said: `${OUTSIDE}\n${caveat(calendar)}\n${found.map((e) => `${lineOf(e, here)}${e.text ? `\n  ${e.text.slice(0, 300)}` : ""}`).join("\n") || "Nothing stands there."}${found.length === 200 ? "\nOnly the first 200 are listed; ask for fewer days." : ""}` };
      },
    },
    {
      name: "free_time", label: "Find free time", description: "Free time on working days, 09:00 to 18:00; tentative entries count as busy.",
      inputs: { from: { type: "string", description: "First day, YYYY-MM-DD" }, days: { type: "number", description: "How many days, at most 31" }, minutes: { type: "number", description: "How long at least" } },
      required: ["from", "days", "minutes"], changes: false, undo: false,
      run: async (input) => {
        const calendar = calendarNow(), from = instant(`${text(input.from)}T00:00`), days = Math.min(31, Math.max(1, Number(input.days) || 1));
        within(calendar, from, from + days * 86_400_000);
        const slots = freeSlots(calendar.events, new Date(from), days, Math.max(5, Number(input.minutes) || 30), zone());
        return { said: `${caveat(calendar)}\n${slots.map((s) => `${new Date(s.start).toLocaleString()} to ${new Date(s.end).toLocaleTimeString()}`).join("\n") || "No free time of that length."}` };
      },
    },
    {
      name: "make_entry", label: "Make a calendar file", description: "Save an .ics file for a new entry; the person opens it in their own calendar. No invitations.",
      inputs: { title: { type: "string", description: "Title" }, start: { type: "string", description: "YYYY-MM-DDTHH:MM, the person's time" }, minutes: { type: "number", description: "Length" }, place: { type: "string", description: "Where" } },
      required: ["title", "start", "minutes"], changes: true, undo: false, asks: "write",
      words: (input) => `"${text(input.title)}", ${text(input.start)} (${zone()}), ${Number(input.minutes)} minutes${text(input.place) ? `, at ${text(input.place)}` : ""}`,
      run: async (input) => {
        const title = text(input.title), start = instant(input.start), minutes = Number(input.minutes);
        if (!title || !(minutes > 0)) throw new Error("An entry needs a title and a length.");
        const saved = await saveEntry({ title, start, end: start + minutes * 60_000, place: text(input.place) || undefined });
        return { said: saved ? "The calendar file is saved. The person opens it to add the entry." : "The person chose no place, so nothing was saved." };
      },
    },
  ],
};

export function useCalendarScreen(): void {
  const here = useCalendar().server !== null;
  useEffect(() => (here ? showScreen(calendarScreen) : undefined), [here]);
}
