// What the Recordings page tells the AI. The words of a recording are what was said at a meeting and leave the computer when they are told: only those of
// the one recording whose words the person has open on the page, never the rest. A long one goes in parts.
import type { Kept, Words } from "./store";

export const CHECK = "Words may be wrong. Check names and numbers.";
export const PART = 30_000;
export const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
export const said = (k: Kept) => `${new Date(k.made).toLocaleString()}, ${clock((k.seconds ?? (k.bytes - 44) / 32_000) * 1000)}${k.broken ? ", broken off: LiOS ended while recording" : ""}`;
export const stamped = (words: Words) => words.lines.map((l) => `${clock(l.at * 1000)}  ${l.text.trim()}`).join("\n");

export interface Shown { name: string; words: Words }

/** One part of the open recording's words, saying which; `part` counts from 1. */
export function partOf(words: Words, part: number): string {
  const text = stamped(words), parts = Math.max(1, Math.ceil(text.length / PART));
  if (!Number.isInteger(part) || part < 1 || part > parts) throw new Error(`There are ${parts} parts.`);
  const piece = text.slice((part - 1) * PART, part * PART);
  return parts === 1 ? piece : `Part ${part} of ${parts}:\n${piece}`;
}

export function answer(running: boolean, kept: Kept[], shown: Shown | null): string {
  const list = kept.map((k) => {
    const line = `- ${said(k)}${k.words ? ", words are there" : ""}`;
    return k.words && shown?.name === k.name ? `${line}, open on the page. ${CHECK}\n${partOf(shown.words, 1)}` : line;
  });
  return [running ? "A recording is running." : "No recording is running.", ...list, ...(kept.some((k) => k.words && k.name !== shown?.name) ? ["The words of a recording are given only while the person has them open on the page."] : [])].join("\n");
}
