/** "Tell all helpers": one message to every helper that is at work (the engine's own `steer_subagent`, once for each). */
import { useState } from "react";
import { engineCommand, type HelperView } from "../ipc";
import { isActive } from "../helpersLogic";
import { Button, Field } from "../kit/parts";

export function TellAll({ list, onProblem }: { list: HelperView[]; onProblem: (m: string) => void }) {
  const [words, setWords] = useState<string | null>(null), [busy, setBusy] = useState(false), [said, setSaid] = useState("");
  const working = list.filter(isActive);
  if (working.length < 2 && words === null) return null;
  const send = () => {
    const message = words?.trim();
    if (!message || busy) return;
    setBusy(true);
    void Promise.allSettled(working.map((h) => engineCommand("steer_subagent", { subagentId: h.id, message }))).then((all) => {
      setBusy(false);
      const failed = working.filter((_, n) => all[n].status === "rejected").map((h) => h.name);
      if (failed.length === 0) { setWords(null); setSaid(`Told ${working.length} helpers.`); return; }
      onProblem(`Not told: ${failed.join(", ")}.`);
    });
  };
  return <>
    <Button aria-expanded={words !== null} onClick={() => { setSaid(""); setWords(words === null ? "" : null); }}>Tell all helpers</Button>
    {words !== null && <form className="helper-note p-find" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <Field autoFocus label="Message to all helpers" labelHidden placeholder="What should they all know or do?" value={words} onChange={setWords} />
      <Button type="submit" ink busy={busy} disabled={!words.trim() || working.length === 0}>Send to {working.length}</Button>
    </form>}
    <span className="sr-only" role="status">{said}</span>
  </>;
}
