// "At this time each day" in a job's form, with what a time needs: a usage limit in the job's folder, and one money level for all timed jobs of a night.
import { useEffect, useState } from "react";
import { humanErrorOr } from "../humanError";
import { getUsageLimit, nightStop, setNightStop, setUsageLimit, type SavedJob } from "../ipc";
import { Button, Field, Notice } from "../kit/parts";
import { parseLevels } from "../usageLimitLogic";

const plain = (e: unknown) => humanErrorOr(e, "That did not work. Try again.");
const dollars = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));

export function useTimed(job: SavedJob) {
  const on = job.dailyAt !== null && job.dailyAt !== undefined, folder = job.projectId;
  const [limit, setLimit] = useState<"unknown" | "none" | "set">("unknown");
  const [stop, setStop] = useState(""), [night, setNight] = useState(""), [was, setWas] = useState("");
  const [wrong, setWrong] = useState<string | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void getUsageLimit(folder, null).then((v) => { if (live) setLimit(v.stopCents === null && v.stopRequests === null ? "none" : "set"); }, (e) => { if (live) setWrong(plain(e)); });
    void nightStop().then((cents) => { if (live) { setNight(dollars(cents)); setWas(dollars(cents)); } }, (e) => { if (live) setWrong(plain(e)); });
    return () => { live = false; };
  }, [on, folder]);
  const setFolderStop = async () => {
    const typed = parseLevels("", stop);
    if (!typed.ok) { setWrong(typed.why); return; }
    if (typed.stopCents === null) return;
    setWrong(null);
    try {
      const v = await getUsageLimit(folder, null);
      await setUsageLimit(folder, v.warnCents, typed.stopCents, v.stopRequests, v.runMinutes ?? null);
      setLimit("set");
    } catch (e) { setWrong(plain(e)); }
  };
  const saveNight = async () => {
    if (!on || night === was) return;
    const typed = parseLevels("", night);
    if (!typed.ok) throw new Error(typed.why);
    await setNightStop(typed.stopCents);
  };
  return { ready: !on || limit === "set", changed: on && night !== was, limit, stop, setStop, night, setNight, wrong, setFolderStop, saveNight };
}

export function AtTime({ timed, value, onChange }: { timed: ReturnType<typeof useTimed>; value: number | null; onChange: (minutes: number | null) => void }) {
  const two = (n: number) => String(n).padStart(2, "0");
  return (
    <>
      <Field type="time" short label="At this time each day" value={value === null ? "" : `${two(Math.floor(value / 60))}:${two(value % 60)}`}
        onChange={(v) => { const [h, m] = v.split(":").map(Number); onChange(v ? h * 60 + m : null); }}
        says="Empty: you run it by hand. It runs only while LiOS is open. Without you it reads, searches and makes new files in Results, and nothing else." />
      {value !== null && <div className="jobs-actions"><Button dense quiet onClick={() => onChange(null)}>Run by hand instead</Button></div>}
      {value !== null && timed.wrong && <Notice kind="error">{timed.wrong}</Notice>}
      {value !== null && timed.limit === "none" && <>
        <Notice kind="warning">A time can be saved only when the folder of this job has a usage limit. Set where its chats stop; this holds for every chat in that folder.</Notice>
        <Field short inputMode="decimal" label="Stop this folder's chats at $" value={timed.stop} onChange={timed.setStop} />
        <div className="jobs-actions"><Button dense disabled={!timed.stop.trim()} onClick={() => void timed.setFolderStop()}>Set the limit</Button></div>
      </>}
      {value !== null && <Field short inputMode="decimal" label="Stop for the night after $" value={timed.night} onChange={timed.setNight}
        says="For all jobs with a time together: once those run today cost this much, the rest are not run. Empty: no such stop. A run that reports no price counts as nothing." />}
    </>
  );
}
