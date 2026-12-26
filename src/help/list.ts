import { helpPages } from "./pages";

export type HelpId = string;
export const LEAVES = "leaves";
/** Every page of Help in its order, with what else a person might call it. Settings and the search both read this list. */
export const helpEntries: readonly { id: HelpId; title: string; words?: string }[] = [
  ...helpPages.map(({ id, title }) => ({ id, title })),
  { id: LEAVES, title: "What leaves your computer", words: "privacy, data, what is sent, who sees my files, internet" },
];
/** The address of a page as Settings takes it, and back; null for anything else. */
export const helpPart = (id: HelpId) => `help:${id}`;
export const helpOf = (part?: string): HelpId | null => { const id = part?.startsWith("help:") ? part.slice(5) : null; return id !== null && helpEntries.some((e) => e.id === id) ? id : null; };
