/** "What is new": the ten things a person notices in this version of LiOS-Surf. Written anew for each version; `page` is the help page (pages.ts) that says more. */
export interface NewThing { title: string; says: string; page?: string }

export const whatIsNew: readonly NewThing[] = [
  { title: "Sheets", says: "Make a sheet or open your own. You and the AI can both change it.", page: "sheets" },
  { title: "Documents", says: "Write letters and reports in the app, with the AI beside the page.", page: "documents" },
  { title: "Slides", says: "Make a presentation, write notes and show it over the whole screen.", page: "slides" },
  { title: "Take back what the AI changed", says: "Sheets and documents list each change of the AI, with a button to undo it.", page: "backup" },
  { title: "Look at a company", says: "See figures from a company's own reports and work out its value in a sheet. Needs LiOS Finance.", page: "finance" },
  { title: "Saved jobs", says: "Press Do this every time under finished work, and run it again later.", page: "jobs" },
  { title: "Jobs at a time of day", says: "A saved job can run each day while LiOS-Surf runs. It puts new files into the folder Results.", page: "jobs" },
  { title: "Calendar", says: "See what is coming up. LiOS-Surf reads your calendar and never changes it." },
  { title: "Recordings", says: "Record this computer's microphone. The file stays on this computer. Tell the others before you start." },
  { title: "Backup in one file", says: "Save your chats, jobs and files, and put them back on a new computer.", page: "backup" },
];
