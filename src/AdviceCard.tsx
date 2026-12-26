import "./advice.css";
import { brand } from "./brand";
import type { Advice } from "./ipc";
import { Fold } from "./kit/parts";
import { ux } from "./uxText";

/** The heaviest first: what has to be put right is read before a small point. */
const WEIGHT = { blocker: 0, concern: 1, nit: 2 } as const;
const WORD = { blocker: ux.adviceBlocker, concern: ux.adviceConcern, nit: ux.adviceNit } as const;
const weight = (a: Advice): number => (a.severity ? WEIGHT[a.severity] : 1);

/** How many of each stand in the card, in words: "1 to put right, 2 small points". */
export function adviceSum(notes: Advice[]): string {
  const count = (of: Advice["severity"]) => notes.filter((n) => n.severity === of).length;
  return ([["blocker", ux.adviceBlockers], ["concern", ux.adviceConcerns], [undefined, ux.adviceNotes], ["nit", ux.adviceNits]] as const)
    .flatMap(([of, say]) => (count(of) ? [say(count(of))] : [])).join(", ");
}

/** What the AI that reads along told the AI of this chat. It is said to the AI, so nothing waits for the person; only small points stay closed until pressed. */
export function AdviceCard({ notes }: { notes: Advice[] }) {
  const sorted = [...notes].sort((a, b) => weight(a) - weight(b));
  return (
    <section className="advice" data-testid="advice" data-weight={sorted[0]?.severity ?? "concern"} aria-label={ux.adviceTitle}>
      <Fold title={ux.adviceTitle} note={adviceSum(notes)} start={notes.some((n) => n.severity !== "nit")}>
        <ul>
          {sorted.map((n, i) => (
            <li key={i} data-weight={n.severity}>
              {(n.severity || n.advisor) && <small>{[n.severity && WORD[n.severity], n.advisor && brand(n.advisor)].filter(Boolean).join(" · ")}</small>}
              <span>{brand(n.text)}</span>
            </li>
          ))}
        </ul>
      </Fold>
    </section>
  );
}
