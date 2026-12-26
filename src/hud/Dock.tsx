import { useEffect, useState } from "react";
import { clock } from "../liveTurn";

/** How long the work runs already. It moves every second, so it can be told from a program that hangs: it counts from the true beginning. */
function Since({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { setNow(Date.now()); const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, [since]);
  return <span className="dock-time" aria-hidden="true">{clock(now - since)}</span>;
}

/** The whole turn: the task it is at, since when, what comes after it, and Stop. What a single step does stands in the chat. It sits in the lower edge of the frame, only while something runs or waits for the person. */
export function Dock({ says, next, since, waits, onStop }: { says: string; /** The task after this one, where the AI made a list. */ next?: string; since: number | null; /** It stands still until the person answers. */ waits: boolean; /** Where the chat with its own Stop is not to be seen. */ onStop?: () => void }) {
  return (
    <div className="dock-hud" role="group" aria-label="The work now" data-waits={waits || undefined} data-testid="dock">
      <i className="dock-dot" aria-hidden="true" />
      <span className="dock-says ellipsis" title={next ? `${says}. Next: ${next}` : says}><span role="status">{says}</span>{next && !waits && <small>Next: {next}</small>}</span>
      {since !== null && !waits && <Since since={since} />}
      {onStop && <button type="button" className="dock-stop" title="Stop (⌘.)" onClick={onStop}>Stop</button>}
    </div>
  );
}
