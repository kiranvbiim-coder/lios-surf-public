import { brand } from "../brand";
import { queuedChip } from "../composerLogic";
import "./waiting.css";

/** What was sent while the AI works and waits for its turn: the next one in front, the others behind it (docs: FUNCTION-LOOK, "cards one behind the other"). A press opens the
 *  list, where each can be sent next or taken away. It grows upwards, so the message box stands still. */
export function Waiting({ steering, followUp, onOpen }: { steering: string[]; followUp: string[]; onOpen: () => void }) {
  const all = [...steering, ...followUp];
  if (all.length === 0) return null;
  return (
    <button type="button" className="waiting-stack" data-testid="queued-chip" data-behind={Math.min(all.length - 1, 2) || undefined} onClick={onOpen} title={all.join("\n")}>
      <span className="ellipsis" data-added="">{brand(all[0])}</span>
      <small>{queuedChip({ steering, followUp })}</small>
    </button>
  );
}
