// My day for the AI: it may look at the page, read the notes and add one. It cannot take a note away. Calendar entries and mail are written by others, so whatever
// holds them is marked (rule 3); so is a note written by a chat that had read such text. Looking here asks the mail server for nothing.
import { useEffect } from "react";
import { calendarNow, zone } from "../calendar/store";
import { mailNow } from "../mail/store";
import { mayOpen, showScreen, type Screen } from "../screens/contract";
import { addNote, dayNow, showMyDay } from "./store";
import { todays } from "./words";

const marked = (from: string) => `[LiOS: text from outside: ${from}]`;

export const dayScreen: Screen = {
  id: "day",
  title: "My day",
  read: async () => {
    const calendar = calendarNow(), day = dayNow();
    const timed = calendar.server === null ? [] : todays(calendar.events, Date.now(), zone());
    const waiting = mailNow().address && mailNow().address === day.mailFor ? (day.mail ?? []).filter((m) => !day.noAnswer.includes(m.messageId)) : [];
    const from = [timed.length > 0 && "your calendar", waiting.length > 0 && "your mail", ...day.notes.map((n) => n.from)].filter((f): f is string => !!f);
    return [
      ...(from.length ? [marked([...new Set(from)].join(", "))] : []),
      ...timed.map((t) => `${t.when}: ${t.title}`),
      ...waiting.map((m) => `Mail with no answer yet, number ${m.id}: ${m.from.name || m.from.address}: ${m.subject}`),
      ...(day.notes.length ? ["Notes to myself:", ...day.notes.map((n) => `- ${n.text}`)] : ["No notes."]),
    ].join("\n");
  },
  actions: [
    {
      name: "open_my_day", label: "Open My day", description: "Show the person the page of their day.", inputs: {}, required: [], changes: false, undo: false,
      run: async (_input, _by, asking) => { mayOpen(asking); showMyDay(); return { said: "Opened My day." }; },
    },
    {
      name: "add_note", label: "Write a note", description: "Write down a note to the person in My day. Only the person takes notes away.",
      inputs: { text: { type: "string", description: "The note, one line" } }, required: ["text"], changes: true, undo: true,
      words: (input) => `"${String(input.text ?? "").slice(0, 100)}"`,
      run: async (input, by, asking) => {
        const back = addNote(typeof input.text === "string" ? input.text : "", by, asking?.from ?? undefined);
        return { said: "The note is in My day.", undo: async () => { back(); return null; } };
      },
    },
  ],
};

export function useDayScreen(): void {
  useEffect(() => showScreen(dayScreen), []);
}
