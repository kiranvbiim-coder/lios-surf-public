import { useState } from "react";
import { Button } from "./parts";

/** A button that asks first, in its own place. The packaged app's web view has no question windows: `confirm()` there is no question and `prompt()` answers
 *  nothing (askFirst.test.ts keeps them out). The keyboard starts on the safe answer; Escape is that answer too. */
export function AskFirst({ label, question, yes, no, onYes, quiet = false, title, started = false, onNo }: { label: string; question: string; yes: string; no: string; onYes: () => void; /** Beside another button, or inside a line. */ quiet?: boolean; title?: string; started?: boolean; onNo?: () => void }) {
  const [asking, setAsking] = useState(started);
  const keep = () => { setAsking(false); onNo?.(); };
  if (!asking) return <Button quiet={quiet} dense={quiet} title={title} onClick={() => setAsking(true)}>{label}</Button>;
  return (
    <span className="ask-first" role="alertdialog" aria-label={question} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); keep(); } }}>
      <span>{question}</span>
      <Button dense autoFocus onClick={keep}>{no}</Button>
      <Button dense danger onClick={() => { setAsking(false); onYes(); }}>{yes}</Button>
    </span>
  );
}
