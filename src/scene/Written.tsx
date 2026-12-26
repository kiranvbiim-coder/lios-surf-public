import { memo } from "react";
import { NEWEST, words } from "./newWords";
import "./scene.css";
/** Plain text that is being written: its new words come in the colour of the light. For Markdown: `rehypePlugins={writing ? [newWords] : []}` (newWords.ts). */
export const Written = memo(function Written({ text, writing }: { text: string; writing: boolean }) {
  if (!writing) return text;
  const all = words(text), from = Math.max(0, all.length - NEWEST * 2);
  return <>{all.slice(0, from).join("")}{all.slice(from).map((w, i) => /^\s/.test(w) ? w : <span key={from + i} className="new-word" data-word={w}>{w}</span>)}</>;
});
