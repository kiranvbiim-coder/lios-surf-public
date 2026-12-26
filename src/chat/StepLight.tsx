import { runClock } from "../steps";
import { useSecond } from "./useSecond";
import "./step-light.css";

/** What tells a step that runs from one that hangs, laid over its card and never in the way of its words: one bright part runs round the edge, a clock counts from the true beginning,
 *  and where output has just arrived it is lit for a moment. All of it is an addition (`data-added`); the card itself is the engine's view. */
export function StepLight({ since, output }: { since?: number; /** What came back so far. */ output?: string }) {
  return <>
    <i className="k-beam" data-added="" aria-hidden="true" />
    {since !== undefined && <Clock since={since} />}
    {output && <i key={output.length} className="step-arrived" data-added="" aria-hidden="true" />}
  </>;
}

function Clock({ since }: { since: number }) {
  return <span className="step-clock" data-added="" aria-hidden="true">{runClock(useSecond(since) - since)}</span>;
}
