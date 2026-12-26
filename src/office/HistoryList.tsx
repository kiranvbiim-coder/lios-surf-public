import { Button, State } from "../kit/parts";
import type { Change } from "./history";

/** The side list of an Office screen: what the AI changed, the newest first, each with its way back. */
export function HistoryList({ changes, onBack }: { changes: readonly Change[]; onBack: (change: Change) => void }) {
  return (
    <aside className="office-side" aria-label="What the AI changed">
      {changes.length === 0 ? <State kind="empty" title="The AI has not changed this file" /> : [...changes].reverse().map((change) => (
        <div key={change.id} className="office-change">
          <p>{change.what}</p>
          <span>{new Date(change.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
          {change.back ? <Button dense onClick={() => onBack(change)}>Take back</Button> : <span>Taken back</span>}
        </div>
      ))}
    </aside>
  );
}
