/** F67: the tour's chapters and the four example jobs. Only what works today. */
import { SAMPLES, type SampleFile } from "./samples";

export type Place = "ask" | "tools" | "guide" | "files" | "group" | "board" | "jobs" | "safety";
export interface Chapter { id: Place; title: string; head: string; says: string; at: string[]; button: string }

/** The place on the screen a chapter speaks of: the first of these that is there is lit up. */
const BOX = [".rail .composer"], MENU = [".nl-menu-button"], CHROME = ['[data-testid="chrome-offer"]', ".nl-menu-button"], STARTS = [".home .k-actions", ".nl-menu-button"], MAY = [".under-line .may", ".rail .composer"];
/** The last page speaks of the ideas on Home. */
export const IDEAS = ['ul[aria-label="Things to try"]', ".rail .composer"];

export const CHAPTERS: readonly Chapter[] = [
  { id: "ask", title: "Ask", head: "Say it the way you talk.", says: "Write the job in your own words in the box. Nothing goes out until you send it.", button: "Put an example in the box", at: BOX },
  { id: "tools", title: "Work in your tools", head: "In the tools you already use.", says: "Connected to your Chrome, LiOS works in your own tabs, with your logins. You can do without.", button: "Show the browser page", at: CHROME },
  { id: "guide", title: "Guide me", head: "One step at a time.", says: "When only you can do a step, it says so, waits, and goes on when it is done. Never type a password in the chat.", button: "Put a “Guide me” question in the box", at: BOX },
  { id: "files", title: "Your files and earlier versions", head: "Go back when you need to.", says: "After an answer that changed files, a version of the folder is kept; compare one with your files now, or go back to it. Left out: key and password files such as .env, installed packages, other projects inside the folder and files over 20 MB. The home folder, Desktop, Documents, Downloads and very big folders get none.", button: "Show earlier versions", at: MENU },
  { id: "group", title: "Group Surf", head: "Several jobs side by side.", says: "Each chat works on its own, and you see them together.", button: "Open Group Surf", at: MENU },
  { id: "board", title: "Surf board", head: "Your numbers, at a glance.", says: "A board shows the numbers of your own sheet. It only reads the sheet, and no AI is needed to make one.", button: "Open the Surf board", at: MENU },
  { id: "jobs", title: "Jobs that run by themselves", head: "Once, then by itself.", says: "Keep a job you do again and again, and give it a time of day. It runs at that time when LiOS-Surf is open.", button: "Show saved jobs", at: STARTS },
  { id: "safety", title: "Safety and Stop", head: "You stay in charge.", says: "", button: "Show Safety", at: MAY },
];

/** What Safety says depends on what the person has set: each sentence is the one that holds for that setting. */
export function safetySays(paused: boolean | null | undefined, permission: string | null | undefined, autonomy: "ask" | "auto" | null | undefined, onItsOwn: string): string {
  const now = paused ? "The AI is paused: nothing runs until you end the pause." : permission === "plan" ? "Now it only reads and answers; nothing is changed."
    : autonomy === "auto" ? `Now it acts on its own. ${onItsOwn}` : autonomy === "ask" ? "Now every change waits for your yes." : "What it may do is chosen under Safety.";
  return `${now} The Stop button ends what it is doing in this chat.`;
}

export interface Example { title: string; /** The folder in Documents its made-up files are put in. */ folder: string; files: SampleFile[]; words: string }
export const EXAMPLES: readonly Example[] = [
  { title: "Reports into one sheet and slides", folder: "Monthly reports", files: SAMPLES.reports, words: "Make one sheet and a few slides from the monthly reports in this folder. Say which figures you could not find." },
  { title: "A new business", folder: "New business", files: SAMPLES.business, words: "Read my-idea.md. Research the competitors and their prices, then give me a short plan and a first website page." },
  { title: "Papers and an outline", folder: "Thesis", files: SAMPLES.papers, words: "Read my-topic.md. Find real papers on it, check that each one exists, and give me an outline with the sources under each part. Say which you could not open: I will check each paper myself before I cite it." },
  { title: "Who still owes me", folder: "Bills", files: SAMPLES.bills, words: "From the bills and the bank statement in this folder, list who still owes me and write a polite reminder for each. Do not send anything." },
];

const KEY = "lios-tour";
type Store = Pick<Storage, "getItem" | "setItem">;
/** The chapter to begin with: where it was left, or the first. */
export const leftAt = (store: Store = localStorage): number => { const n = Number(store.getItem(KEY)); return Number.isInteger(n) && n > 0 && n <= CHAPTERS.length ? n : 0; };
export const keepAt = (at: number, store: Store = localStorage): void => store.setItem(KEY, String(at));
/** Home offers the tour to someone new until it was opened once. */
export function tourDue(isNew: boolean, store: Store = localStorage): boolean {
  if (isNew && store.getItem(`${KEY}-offer`) === null) store.setItem(`${KEY}-offer`, "due");
  return store.getItem(`${KEY}-offer`) === "due" && store.getItem(KEY) === null;
}
