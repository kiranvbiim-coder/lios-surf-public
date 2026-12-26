/** The line over the message box while the AI repeats, and the form that starts it (More > Goal). */
import { humanErrorOr } from "../humanError";
import { useEffect, useState, useSyncExternalStore } from "react";
import { frontRun } from "../ipc";
import { Button, Field, Notice } from "../kit/parts";
import { endRepeat, goOn, hearRepeats, MOST_MINUTES, MOST_TIMES, pauseRepeat, repeats, startRepeat, stillToCome } from "./repeat";

export function Repeating({ onProblem }: { onProblem: (words: string) => void }) {
  const all = useSyncExternalStore(hearRepeats, repeats);
  const front = frontRun();
  // A time left grows old by itself, with no word from the engine.
  const [now, setNow] = useState(Date.now);
  const timed = all.some((r) => r.until != null);
  useEffect(() => {
    if (!timed) return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(tick);
  }, [timed]);
  return <>{all.map((r) => (
    <div className="banner" role="status" key={r.run} data-added="" data-testid="repeating">
      {r.paused ? "Repeating is paused" : "Repeating"}{r.run === front ? "" : " in another chat"}{r.words && `: ${r.words.length > 60 ? `${r.words.slice(0, 60)}…` : r.words}`}{stillToCome(r, now) && ` (${stillToCome(r, now)})`}{" "}
      {!r.paused && <Button dense onClick={() => pauseRepeat(r.run)}>Pause</Button>}
      {r.paused && r.words && r.run === front && <Button dense onClick={() => goOn(r)}>Go on</Button>}{" "}
      <Button dense quiet onClick={() => void endRepeat(r.run).catch((e) => onProblem(humanErrorOr(e, "Repeating could not be stopped. Try again.")))}>Stop</Button>
    </div>
  ))}</>;
}

export function RepeatForm() {
  const [words, setWords] = useState(""), [times, setTimes] = useState("5"), [minutes, setMinutes] = useState("");
  const count = Number(minutes || times), fits = Number.isInteger(count) && count >= 1 && count <= (minutes ? MOST_MINUTES : MOST_TIMES);
  return (
    <form className="k-stack" data-testid="repeat" onSubmit={(e) => { e.preventDefault(); if (fits && words.trim()) { startRepeat(minutes ? { minutes: count } : { times: count }, words); setWords(""); } }}>
      <p className="k-lead">Repeat does the same request again and again, as often or as long as you say.</p>
      <Field label="What to repeat" labelHidden placeholder="What to repeat" value={words} onChange={setWords} />
      <div className="p-find"><Field label="How many times" inputMode="numeric" value={times} onChange={(v) => { setTimes(v); setMinutes(""); }} />
        <Field label="Or for how many minutes" inputMode="numeric" value={minutes} onChange={(v) => { setMinutes(v); setTimes(v ? "" : "5"); }} />
        <Button type="submit" ink disabled={!fits || !words.trim()}>Repeat</Button></div>
      {!fits && <Notice kind="warning">Give a number of times from 1 to {MOST_TIMES}, or of minutes from 1 to {MOST_MINUTES}.</Notice>}
    </form>
  );
}
