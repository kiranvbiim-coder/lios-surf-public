/** The lines LiOS puts before a job's words for the host's check of each step (before-tool.js). The engine keeps them; the person never reads them. */
const MARKS = /^(\[LiOS: (nobody is watching this run|text from outside: [^\]\n]{1,40})\]\s*)+/;
export const unmarked = (words: string): string => words.replace(MARKS, "");
