import { useBarPage } from "../newlook/barPage";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { namesHidden } from "../accountNames";
import { brand } from "../brand";
import { humanErrorOr } from "../humanError";
import type { GlobalHit, Project, SavedJob } from "../ipc";
import { AskFirst } from "../kit/AskFirst";
import { Button, Field, IconButton, Notice, Row, State, TextArea, Tick } from "../kit/parts";
import { Sheet } from "../kit/Sheet";
import { ago } from "../shell/workDone";
import { promptFor } from "./model";
import { AtTime, useTimed } from "./AtTime";
import { askPast } from "./past";
import { allJobs, cardOf, dropJob, hearJobs, jobNow, jobsVersion, keepJob, newestFirst, startedRun } from "./store";
import { hearView, jobsView, openJob, openSavedJobs, runAgain, showJobs } from "./view";
import "./jobs.css";

interface Host {
  projects: Project[]; projectId: string | null;
  /** Sends the words as the first message of a new ordinary chat in that folder. Answers why it cannot be done now, or null. */
  run: (projectId: string, words: string, name?: string) => string | null;
  openChat: (projectId: string, sessionId: string) => void;
}

const close = () => showJobs(null);
const when = (ms: number) => ago(ms / 1000, Date.now() / 1000);
const plain = (e: unknown) => humanErrorOr(e, "That did not work. Try again.");

/** The sheets of the saved jobs and of "Ask my past work". */
export function JobsHost(host: Host) {
  const view = useSyncExternalStore(hearView, jobsView);
  useBarPage(view ? "Saved jobs" : null);
  if (!view) return null;
  if (view.kind === "past") return <Past {...host} />;
  return <Loaded key={view.kind === "new" ? view.job.id : view.kind === "list" ? "list" : `${view.kind} ${view.id}`}>{() => {
    if (view.kind === "list") return <List {...host} />;
    if (view.kind === "new") return <Edit job={view.job} fresh />;
    const job = jobNow(view.id);
    if (!job) return <Sheet title="Saved jobs" size="small" onClose={close}><State kind="empty" title="This job is not there any more" /></Sheet>;
    return view.kind === "change" ? <Edit job={job} /> : <Run job={job} {...host} />;
  }}</Loaded>;
}

/** What needs the list waits for it, so that nothing is shown as gone that is only not read yet. */
function Loaded({ children }: { children: () => ReactNode }) {
  useSyncExternalStore(hearJobs, jobsVersion);
  const [state, setState] = useState<"loading" | "there" | string>("loading");
  useEffect(() => { let live = true; allJobs().then(() => { if (live) setState("there"); }, (e) => { if (live) setState(plain(e)); }); return () => { live = false; }; }, []);
  if (state === "there") return <>{children()}</>;
  return <Sheet title="Saved jobs" size="small" onClose={close}>{state === "loading" ? <State kind="loading" title="Reading your saved jobs" /> : <State kind="error" title="Your saved jobs could not be read" says={state} />}</Sheet>;
}

const NOTES = { idle: "", running: "Working", waiting: "", failed: "Did not finish" };
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

function List({ openChat, projects }: Host) {
  const [wrong, setWrong] = useState<string | null>(null);
  const [jobs, setJobs] = useState<SavedJob[]>([]);
  const version = useSyncExternalStore(hearJobs, jobsVersion);
  useEffect(() => { void allJobs().then((all) => setJobs(newestFirst(all)), (e) => setWrong(plain(e))); }, [version]);
  return (
    <Sheet title="Saved jobs" onClose={close} data-testid="saved-jobs">
      {wrong && <Notice kind="error">{wrong}</Notice>}
      {jobs.length === 0 && <State kind="empty" title="No saved jobs yet" says="When a piece of work is finished, press Do this every time." />}
      {jobs.map((job) => {
        const card = cardOf(job), chat = job.lastSessionId, folder = projects.some((p) => p.id === job.projectId);
        const note = card.waiting ?? (card.notRun ? `Not run: ${card.notRun}` : card.cutOff ? "Cut off when LiOS-Surf closed" : NOTES[card.state]);
        const missed = !card.missed || (card.missed === 1 && card.notRun) ? "" : `Missed ${card.missed === 1 ? "once" : `${card.missed} times`} in the last 14 days`;
        const timed = job.dailyAt === null || job.dailyAt === undefined ? "" : `Each day at ${clock(job.dailyAt)}`;
        return (
          <Row key={job.id} title={brand(job.title)} says={[timed, note, missed, job.lastRunAt ? `Last run ${when(job.lastRunAt)}${card.byTime ? " by time" : ""}` : "Not run again yet"].filter(Boolean).join(". ")}>
            <span className="jobs-actions">
              <Button dense onClick={() => runAgain(job.id)} disabled={card.state === "running" || card.state === "waiting"}>Run again</Button>
              <Button dense quiet onClick={() => openJob(job.id)}>Change</Button>
              {chat && folder && <Button dense quiet onClick={() => { close(); openChat(job.projectId, chat); }}>Open last chat</Button>}
              <AskFirst quiet label="Delete" question="Delete this saved job? Its chats stay." yes="Yes, delete" no="Keep it" onYes={() => void dropJob(job.id).catch((e) => setWrong(plain(e)))} />
            </span>
          </Row>
        );
      })}
    </Sheet>
  );
}

function Edit({ job, fresh = false }: { job: SavedJob; fresh?: boolean }) {
  const [draft, setDraft] = useState(job), [tools, setTools] = useState(job.tools.join("\n"));
  const [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string | null>(null);
  const set = (part: Partial<SavedJob>) => setDraft((d) => ({ ...d, ...part }));
  const input = (n: number, part: Partial<SavedJob["inputs"][number]>) => set({ inputs: draft.inputs.map((i, at) => (at === n ? { ...i, ...part } : i)) });
  /** Set while the person is asked whether what they typed may go. */
  const [leaving, setLeaving] = useState(false);
  const timed = useTimed(draft);
  const changed = JSON.stringify(draft) !== JSON.stringify(job) || tools !== job.tools.join("\n") || timed.changed;
  const away = fresh ? close : openSavedJobs, leave = () => (changed ? setLeaving(true) : away());
  const save = async () => {
    setBusy(true); setWrong(null);
    try { await timed.saveNight(); await keepJob({ ...draft, from: null /* the person saw the words and saved them */, tools: tools.split("\n").map((t) => t.trim()).filter(Boolean) }); openSavedJobs(); }
    catch (e) { setWrong(plain(e)); setBusy(false); }
  };
  return (
    <Sheet title={fresh ? "Do this every time" : "Change this job"} size="large" onClose={leave} data-testid="job-change"
      foot={<><Button quiet onClick={leave}>Cancel</Button><Button main busy={busy} disabled={!draft.title.trim() || !draft.instructions.trim() || !timed.ready} onClick={() => void save()}>Save</Button></>}>
      <div className="jobs-form">
        {leaving && <Notice kind="warning" actions={<><Button dense onClick={away}>Discard</Button><Button dense ink onClick={() => setLeaving(false)}>Keep editing</Button></>}>Discard your changes?</Notice>}
        {wrong && <Notice kind="error">{wrong}</Notice>}
        <Field label="Name" value={draft.title} onChange={(title) => set({ title })} />
        {job.from && <Notice kind="warning">The AI wrote this after reading {job.from}. Read the words: saving them makes them yours. Until then every run asks before it does anything.</Notice>}
        <TextArea label="What to do" rows={8} value={draft.instructions} onChange={(instructions) => set({ instructions })} says="In your own words. Do not put passwords here." />
        {(job.later?.length ?? 0) > 0 && <p className="k-says">You said more after that. Tick what belongs to the job.</p>}
        {job.later?.map((said, n) => (
          <Tick key={n} on={draft.instructions.includes(`\n${said}`)} onChange={(on) => set({ instructions: on ? `${draft.instructions}\n${said}` : draft.instructions.replace(`\n${said}`, "") })}>{said.length > 200 ? `${said.slice(0, 200)}…` : said}</Tick>
        ))}
        {draft.inputs.map((i, n) => (
          <div key={n} className="jobs-input">
            <Field label="Name of the input" value={i.label} onChange={(label) => input(n, { label })} />
            <Field label="What it is this time" value={i.value} onChange={(value) => input(n, { value })} />
            <IconButton icon="x" label={`Remove ${i.label || "this input"}`} onClick={() => set({ inputs: draft.inputs.filter((_, at) => at !== n) })} />
          </div>
        ))}
        <div className="jobs-actions"><Button dense quiet onClick={() => set({ inputs: [...draft.inputs, { label: "", value: "" }] })}>Add an input</Button></div>
        <TextArea label="Kinds of steps" rows={3} value={tools} onChange={setTools} says="One on each line. This allows nothing: you are asked as always." />
        <TextArea label="What you expect at the end" rows={2} value={draft.result} onChange={(result) => set({ result })} />
        <AtTime timed={timed} value={draft.dailyAt ?? null} onChange={(dailyAt) => set({ dailyAt })} />
      </div>
    </Sheet>
  );
}

function Run({ job, projects, projectId, run }: Host & { job: SavedJob }) {
  const [values, setValues] = useState(() => job.inputs.map((i) => i.value)), [extra, setExtra] = useState(""), [wrong, setWrong] = useState<string | null>(null);
  const own = projects.find((p) => p.id === job.projectId), folder = own ?? projects.find((p) => p.id === projectId);
  const go = () => {
    if (!folder) { setWrong("Choose a folder first."); return; }
    const words = promptFor(job, values, extra), why = run(folder.id, words, job.title);
    if (why) { setWrong(why); return; }
    startedRun(job.id, words);
    close();
  };
  return (
    <Sheet title={brand(job.title)} onClose={close} data-testid="job-run"
      foot={<><Button quiet onClick={close}>Cancel</Button><Button main onClick={go}>Run</Button></>}>
      <form className="jobs-form" onSubmit={(e) => { e.preventDefault(); go(); }}>
        {wrong && <Notice kind="warning">{wrong}</Notice>}
        {!own && folder && <Notice>The folder of this job is not in your list any more. It runs in {folder.name}.</Notice>}
        {job.inputs.map((i, n) => <Field key={n} label={i.label || "Input"} value={values[n]} onChange={(v) => setValues((all) => all.map((was, at) => (at === n ? v : was)))} />)}
        <TextArea label="Anything different this time?" rows={2} value={extra} onChange={setExtra} />
        <p className="k-says">What this run will cost is not known beforehand.{job.lastCostMicro && !namesHidden() ? ` The last one was about $${Math.max(job.lastCostMicro / 1e6, 0.01).toFixed(2)} at list price.` : ""}</p>
      </form>
    </Sheet>
  );
}

function Past({ openChat }: Host) {
  const [asked, setAsked] = useState(""), [found, setFound] = useState<GlobalHit[] | null>(null), [wrong, setWrong] = useState<string | null>(null);
  useEffect(() => {
    setFound(null); setWrong(null);
    if (asked.trim().length < 2) return;
    let live = true;
    const later = setTimeout(() => void askPast(asked).then((hits) => { if (live) setFound(hits); }, (e) => { if (live) setWrong(plain(e)); }), 300);
    return () => { live = false; clearTimeout(later); };
  }, [asked]);
  return (
    <Sheet title="Ask my past work" size="large" onClose={close} data-testid="past-work">
      <div className="jobs-form">
        <Field label="What do you remember about it?" value={asked} onChange={setAsked} says="Searches what you and the AI said in your chats here." />
        {wrong && <Notice kind="error">{wrong}</Notice>}
        {asked.trim().length >= 2 && !wrong && found === null && <State kind="loading" title="Looking through your chats" />}
        {found?.length === 0 && <State kind="empty" title="Nothing found" says="Try another word you remember from it." />}
        {found?.map((hit) => (
          <Row key={`${hit.projectId} ${hit.id}`} title={brand(hit.title)} says={`${brand(hit.snippet)} (${hit.projectName}, ${ago(hit.modified, Date.now() / 1000)})`}>
            <Button dense onClick={() => { close(); openChat(hit.projectId, hit.id); }}>Open chat</Button>
          </Row>
        ))}
      </div>
    </Sheet>
  );
}
