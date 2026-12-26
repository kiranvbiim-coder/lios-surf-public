import { useEffect, useState } from "react";
import { Button } from "../kit/parts";
import { Apart } from "./Apart";
import { Ring } from "./Ring";
import { Timeline } from "./Timeline";
import type { Part } from "./partsLogic";
import recorded from "../fixtures/recorded.json";
import { type Task, taskState } from "./ringLogic";
import type { Moment } from "./timelineLogic";

/** Real: what the engine said in the recordings of tests/replay, moment by moment. */
const realTasks = (i: number): Task[] => recorded.tasks[Math.min(i, recorded.tasks.length - 1)].tasks.map(([name, status]) => ({ name, state: taskState(status) }));
const realHelpers = (i: number): Part[] => recorded.helpers[Math.min(i, recorded.helpers.length - 1)].helpers.map((h) => ({ id: h.id, name: h.name, status: h.status as Part["status"], what: h.status === "working" ? h.tool ?? undefined : undefined }));
const realFiles: Moment[] = [{ id: "s", when: "at the start", what: "Before the first change", kind: "start", files: 0 }, ...recorded.files.map((f, i) => ({ id: String(i), when: `${(f.t / 1000).toFixed(1)} s after the start`, what: `${f.tool === "write" ? "Wrote" : "Changed"} ${f.file}`, kind: "assistant" as const, files: 1 }))];
/** Made up, because no recording is so large. */
const many = (n: number, done: number): Task[] => Array.from({ length: n }, (_, i) => ({ name: `Task ${i + 1}`, state: i === 1 && n > 4 ? "failed" : i < done ? "done" : i === done ? "running" : i === n - 1 && n > 5 ? "dropped" : "waiting" }));
const NAMES = ["Sources", "Figures", "Risks", "Writer", "Checker", "Tables", "Letters", "Print"], DOES = ["reads fact sheet 2 of 3", "compares yields", "looks for the worst year", "writes “What it means”", "waits for the page", "builds the table", "drafts the covering letter", "makes the PDF"];
const helpers = (n: number, step: number): Part[] => NAMES.slice(0, n).map((name, i) => ({ id: name, name, status: i < step ? "done" : i === step + 2 && n > 4 ? "failed" : i > step + 3 ? "waiting" : "working", what: i < step ? undefined : i === step + 2 && n > 4 ? "the file could not be read" : DOES[i] }));
const past: Moment[] = Array.from({ length: 42 }, (_, i) => ({ id: `m${i}`, when: `${String(9 + (i >> 2)).padStart(2, "0")}:${String(i * 7 % 60).padStart(2, "0")} today`, what: i === 0 ? "Before the first change" : i % 9 === 4 ? "You changed budget.xlsx" : i === 30 ? "Went back to 13:12" : ["Changed bond-funds.docx", "Wrote fund-costs.csv", "Moved three pictures", "Corrected one figure"][i % 4], kind: i === 0 ? "start" : i % 9 === 4 ? "yours" : i === 30 ? "back" : "assistant", files: i === 0 ? 0 : 1 + i * 5 % 11 }));

/** `/?scene&parts`: the three parts that will stand beside today's lists, with real recorded events above and larger made-up ones below. */
export function PracticeParts() {
  const [step, setStep] = useState(0), [n, setN] = useState(5), [at, setAt] = useState(41), [real, setReal] = useState(3), [part, setPart] = useState<string | null>(null), [asked, setAsked] = useState("");
  useEffect(() => { document.documentElement.dataset.theme = "dark"; Object.assign(window, { partsStep: setStep, partsMany: setN, sceneCounts: () => ({}) }); }, []);
  return (
    <main className="practice-parts">
      <nav><Button dense onClick={() => setStep((s) => (s + 1) % 9)}>Next event ({step})</Button><Button dense onClick={() => setN((k) => k % 8 + 1)}>Helpers: {n}</Button><span>{asked}</span></nav>
      <section><h2>Tasks</h2><div className="practice-rings"><Ring size={160} tasks={realTasks(step)} /><Ring size={160} tasks={many(7, step)} /><Ring size={96} tasks={many(12, step + 3)} /><Ring size={56} tasks={many(7, step)} /><span className="practice-line"><Ring size={24} tasks={many(7, step)} /> {Math.min(step, 7)} of 7 tasks</span><Ring size={96} tasks={many(120, 40 + step)} /><Ring size={96} tasks={[{ name: "One", state: step ? "done" : "running" }]} /><Ring size={96} tasks={[]} /></div></section>
      <section><h2>Saved states</h2><Timeline moments={past} at={at} now={41} onLook={setAt} onAsk={(i) => setAsked(`Asks: go back to ${past[i].when}?`)} /><Timeline moments={realFiles} at={real} now={3} onLook={setReal} /></section>
      <section><h2>Helpers</h2><Apart task="One page on three bond funds" parts={helpers(n, step)} chosen={part} onChoose={setPart} /><Apart task="From the recording" parts={realHelpers(step)} /></section>
    </main>
  );
}
