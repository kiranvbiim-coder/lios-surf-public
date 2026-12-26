// LiOS-Surf src/kit/AskFirst.tsx, 3535b1b71ae334f4cfbcd78aa0daf6f1f8f7ff3b; copied by tools/take-kit.ts
// @ts-nocheck checked in LiOS-Surf, with its own settings
import { useState } from "react";

/** A button that asks first, in its own place. The packaged app's web view has no question windows: `confirm()` there is no question and `prompt()` answers
 *  nothing (askFirst.test.ts keeps them out). The keyboard starts on the safe answer; Escape is that answer too. */
export function AskFirst({ label, question, yes, no, onYes, className, title, started = false, onNo }: { label: string; question: string; yes: string; no: string; onYes: () => void; className?: string; title?: string; started?: boolean; onNo?: () => void }) {
  const [asking, setAsking] = useState(started);
  const keep = () => { setAsking(false); onNo?.(); };
  if (!asking) return <button className={className} title={title} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="ask-first" role="alertdialog" aria-label={question} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); keep(); } }}>
      <span>{question}</span>
      <button autoFocus onClick={keep}>{no}</button>
      <button className="danger" onClick={() => { setAsking(false); onYes(); }}>{yes}</button>
    </span>
  );
}
