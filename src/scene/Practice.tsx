import { useEffect, useRef, useState } from "react";
import { Button } from "../kit/parts";
import { Apart } from "./Apart";
import { Beam } from "./Beam";
import { clock } from "./clock";
import type { Engine, SceneMotion } from "./engine";
import type { Part } from "./partsLogic";
import { FAMILIES, type SceneState, STATES } from "./pose";
import { Scene } from "./Scene";
import { textPage } from "./page";
import { type Sheet, Sheets } from "./Sheets";
import { Written } from "./Written";
import { PracticeParts } from "./PracticeParts";
import "./practice.css";

/** The film's story as states and the seconds they stand. */
const STORY: [SceneState, number][] = [["rest", 3], ["write", 2], ["sent", 1], ["work", 6], ["ask", 3], ["work", 2], ["done", 4.5], ["fault", 2.5], ["rest", 2]];
const SHORT = "Corporate Select pays the most, but it is not free. The extra 1.19 points come with a worst year of −4.2%, and it costs more than twice as much to hold. Long Gilt pays less than Corporate Select and falls hardest when rates rise.";
const LONG = Array.from({ length: 12 }, () => SHORT).join(" ");
/** Practice data: the real part is that every page is drawn from words, as in the app. */
const MADE: Sheet[] = ["Three bond funds, one page", "Letter to the tax office", "Budget for the new year", "Notes from the call with Ravi", "Rent agreement, second reading", "Seating plan for the dinner", "Insurance: what is covered", "Train or plane to Kochi", "Names for the new office"].flatMap((name, i, all) => [0, 1, 2, 3].map((k) => ({ id: `${k}-${i}`, name: k ? `${name} (${k + 1})` : name, says: `${1 + (i * 7 + k) % 9} pages, ${28 - (i + k * all.length) % 27} November` })));
const drawn = async (s: Sheet, width: number) => textPage(s.name, Array.from({ length: 5 }, (_, i) => (i % 2 ? `## ${["What it means", "What I would ask"][i >> 1]}\n` : "") + SHORT).join("\n\n"), width);
/** A piece of work with five helpers, as the engine would tell it, step by step. */
const JOB: [string, string, Part["status"]][] = [["Sources", "reading fact sheet 2 of 3", "working"], ["Figures", "comparing yields", "working"], ["Risks", "worst year of each fund", "working"], ["Writer", "waits for the figures", "waiting"], ["Checker", "waits for the page", "waiting"]];
const told = (n: number): Part[] => JOB.map(([name, what, status], i) => { const ends = 2 + i, starts = i < 3 ? 0 : i; return { id: name, name, status: n >= ends ? ("done" as const) : n >= starts ? ("working" as const) : status, what: n >= ends ? "ready" : n >= starts && i > 2 ? ["writing the page", "12 figures against their source"][i - 3] : n > 0 && i < 3 ? `${what}, nearly there` : what }; });
const frame = (w: number, h: number, r = 22) => `M${r},0 H300 C328,0 324,44 352,44 H${w - r} A${r},${r} 0 0 1 ${w},${44 + r} V${h - r} A${r},${r} 0 0 1 ${w - r},${h} H${r} A${r},${r} 0 0 1 0,${h - r} V${r} A${r},${r} 0 0 1 ${r},0 Z`;

/** `/?scene`, in development only: every state by hand, and what it costs. `&bare` shows the scene alone; `&motion=calm`; `&opening`; `&fast` writes 100 pieces a second; `&parts` shows the ring, the timeline and the helpers' picture. */
export function Practice() { return new URLSearchParams(location.search).has("parts") ? <PracticeParts /> : <PracticeScene />; }
function PracticeScene() {
  const asked = new URLSearchParams(location.search), [state, setState] = useState<SceneState>("rest"), [motion, setMotion] = useState<SceneMotion>((asked.get("motion") as SceneMotion) ?? "full");
  const [made, setMade] = useState(false), [help, setHelp] = useState<number | null>(null), [part, setPart] = useState<string | null>(null), [sheet, setSheet] = useState<string | null>("0-3"), [light, setLight] = useState("aurora");
  const [level, setLevel] = useState(0), [step, setStep] = useState(0), [size, setSize] = useState({ w: innerWidth, h: innerHeight }), [shown, setShown] = useState(0), [run, setRun] = useState(0);
  const engine = useRef<Engine | null>(null), says = useRef<HTMLOutputElement>(null), bare = asked.has("bare"), fast = asked.has("fast"), TEXT = fast ? LONG : SHORT;
  useEffect(() => { document.documentElement.dataset.theme = "dark"; }, []);
  useEffect(() => { document.documentElement.dataset.light = light; }, [light]);
  useEffect(() => { const on = () => setSize({ w: innerWidth, h: innerHeight }); addEventListener("resize", on); return () => removeEventListener("resize", on); }, []);
  useEffect(() => { Object.assign(window, { sceneSeen: (seen: boolean) => clock.look(seen), sceneTo: setState, sceneMade: setMade, sceneHelp: setHelp, sceneSheet: setSheet, sceneLight: setLight, sceneLevel: setLevel, sceneStep: () => setStep((n) => n + 1), sceneStory: () => setRun((n) => n + 1), sceneCounts: () => ({ pictures: engine.current?.pictures, cost: engine.current?.costs(), ticks: clock.ticks, asleep: clock.asleep, tired: engine.current?.tired, points: engine.current?.points }) }); }, []);
  useEffect(() => {
    if (!run) return;
    let at = 0; const waits = STORY.map(([s, long]) => { const id = setTimeout(() => setState(s), at * 1000); at += long; return id; });
    return () => waits.forEach(clearTimeout);
  }, [run]);
  useEffect(() => { let was = 0; const id = setInterval(() => { const n = engine.current?.pictures ?? 0; if (says.current) says.current.value = `${n - was} pictures in the last second, ${engine.current?.points}${clock.asleep ? ", asleep" : ""}${engine.current?.tired ? ", calm because it was slow" : ""}`; was = n; }, 1000); return () => clearInterval(id); }, []);
  const works = state === "sent" || state === "work" || state === "ask" || state === "idle" || state === "done" || state === "paused", writes = state === "work";
  useEffect(() => { if (state === "rest") setShown(0); if (!writes) return; const id = setInterval(() => setShown((n) => Math.min(TEXT.length, n + (fast ? 4 : 3 + Math.round(Math.random() * 9)))), fast ? 10 : 90); return () => clearInterval(id); }, [state, writes, fast, TEXT.length]);
  const x = Math.round(size.w * .2986), w = Math.round(size.w * .6875), h = size.h - 76;
  const seat = (el: HTMLElement | null) => { if (el) Object.assign(el.style, { left: `${x}px`, top: "58px", width: `${w}px`, height: `${h}px` }); };
  return (
    <main className="practice-scene" data-state={state} data-motion={motion}>
      <Scene state={state} step={step} level={level} motion={motion} cover={size.w < 900 ? null : { x, y: 102, w, h: h - 44, r: 22 }} opening={asked.has("opening")} practice={(e) => { engine.current = e; }} />
      {made && <div className="practice-part" ref={seat}><Sheets sheets={MADE} picture={drawn} chosen={sheet} onChoose={setSheet} onOpen={(id) => { document.title = `open ${id}`; }} onList={() => { document.title = "list"; }} label="Made here" motion={motion} /></div>}
      {!bare && !made && size.w >= 900 && <section className={works ? "practice-frame up" : "practice-frame"} ref={seat}>
        <svg aria-hidden="true"><path className="ground" d={frame(w, h)} /><path className="edge" d={frame(w, h)} /></svg>
        <Beam running={state === "work"} path={frame(w, h)} motion={motion} />
        {help === null ? <p className="practice-text"><Written text={TEXT.slice(0, shown)} writing={writes} /></p> : <div className="practice-help"><Apart task="One page on three bond funds" parts={told(help)} chosen={part} onChoose={setPart} /></div>}
      </section>}
      {!bare && <nav>
        {STATES.map((s) => <Button key={s} dense aria-pressed={s === state} onClick={() => setState(s)}>{s}</Button>)}
        <Button dense main onClick={() => setRun((n) => n + 1)}>The whole story</Button>
        <Button dense onClick={() => setStep((n) => n + 1)}>A new step</Button>
        <Button dense onClick={() => setLevel((n) => n >= 1 ? 0 : n + .2)}>Louder: {level.toFixed(1)}</Button>
        {(["full", "calm", "off"] as const).map((m) => <Button key={m} dense aria-pressed={m === motion} onClick={() => setMotion(m)}>{m}</Button>)}
        {Object.keys(FAMILIES).map((f) => <Button key={f} dense aria-pressed={f === light} onClick={() => setLight(f)}>{f}</Button>)}
        <Button dense aria-pressed={made} onClick={() => setMade((m) => !m)}>Made here</Button>
        <Button dense onClick={() => setHelp((n) => n === null ? 0 : n > 6 ? null : n + 1)}>Helpers: {help ?? "off"}</Button>
        <output ref={says} />
      </nav>}
    </main>
  );
}
