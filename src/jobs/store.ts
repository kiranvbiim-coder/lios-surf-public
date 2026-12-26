// The saved jobs as the window knows them: the list from the host and what the runs of this window are doing just now.
import type { Chat } from "../chatState";
import { quiet } from "../failed";
import { deleteJob, markJobRun, markJobMissed, markJobTimed, saveJob, savedJobs, type SavedJob } from "../ipc";
import { atWork } from "../severalChats";

export interface JobCard { id: string; title: string; lastRunAt: number | null /* ms */; state: "idle" | "running" | "waiting" | "failed"; waiting: string | null /* plain words when waiting */; byTime: boolean; /* why its time passed without a run */ notRun: string | null; cutOff: boolean; missed: number }

/** A run of this window. `chat`: the number of its chat, once its first message is in it. */
interface Live { prompt: string; chat: string | null; state: "running" | "waiting"; waiting: string | null; /** Begun beside and not said sent yet. */ sending?: boolean }

let jobs: SavedJob[] = [], loading: Promise<void> | null = null;
const live = new Map<string, Live>();
const hearing = new Set<() => void>();
let version = 0;
const changed = () => { version++; for (const hear of hearing) hear(); };

export function hearJobs(cb: () => void): () => void {
  hearing.add(cb);
  return () => { hearing.delete(cb); };
}
export const jobsVersion = () => version;

/** Read once; after that every change of this window is made here as well. A read that fails is tried again the next time. */
function loaded(): Promise<void> {
  loading ??= savedJobs().then((all) => { jobs = all; changed(); }, (e) => { loading = null; throw e; });
  return loading;
}
export async function allJobs(): Promise<SavedJob[]> { await loaded(); return jobs; }
/** Those read so far. */
export const jobsNow = (): readonly SavedJob[] => jobs;
export const jobNow = (id: string): SavedJob | undefined => jobs.find((j) => j.id === id);
const used = (j: SavedJob) => j.lastRunAt ?? j.createdAt;
export const cardOf = (job: SavedJob): JobCard => {
  const run = live.get(job.id);
  return { id: job.id, title: job.title, lastRunAt: job.lastRunAt, state: run?.state ?? (job.lastFailed ? "failed" : "idle"), waiting: run?.waiting ?? null, byTime: !!job.ranByTime, notRun: run ? null : job.notRun ?? null, cutOff: !run && !!job.cutOff, missed: job.missed ?? 0 };
};
/** The chat of its run of now, or else of its last one. */
export function whereOfJob(id: string): { state: JobCard["state"]; projectId: string; chat: string | null } {
  const job = jobNow(id), run = live.get(id);
  if (!job) return { state: "idle", projectId: "", chat: null };
  return { state: cardOf(job).state, projectId: job.projectId, chat: run ? run.chat : job.lastSessionId ?? null };
}
export const newestFirst = (all: SavedJob[]): SavedJob[] => [...all].sort((a, b) => used(b) - used(a));
/** Newest used first. */
export async function listJobs(): Promise<JobCard[]> { return newestFirst(await allJobs()).map(cardOf); }

export const hasTimedJob = (): boolean => jobs.some((j) => j.dailyAt !== null && j.dailyAt !== undefined);
/** A run that waits for the person's answer is not counted: the next job passes it over, and the question stays theirs. */
export const someJobAtWork = (): boolean => [...live.values()].some((run) => run.state === "running");
/** Whether this chat is a job's run that waits for the person. */

const noted = new Set<string>();
/** Earlier times that passed while LiOS was not looking. Told again at each look until the job's time is dealt with, and counted once. */
export function markMissed(id: string, days: string[], why: string): void {
  const news = days.filter((day) => !noted.has(`${id} ${day}`));
  if (!news.length) return;
  for (const day of news) noted.add(`${id} ${day}`);
  jobs = jobs.map((j) => (j.id === id ? { ...j, missed: (j.missed ?? 0) + news.length } : j));
  void markJobMissed(id, news, why).catch(quiet("the job itself is kept; only the missed days are not noted"));
  changed();
}

/** Its time of `day` was dealt with: it was begun (`notRun` null, told after `startedRun`), or it was not and why. */
export function markTimed(id: string, day: string, notRun: string | null): void {
  jobs = jobs.map((j) => (j.id !== id ? j : { ...j, timedDay: day, notRun, ranByTime: notRun === null, ...(notRun === null ? { lastCostMicro: null } : { lastFailed: false, missed: (j.missed ?? 0) + (noted.has(`${id} ${day}`) ? 0 : 1) }) }));
  if (notRun !== null) noted.add(`${id} ${day}`);
  void markJobTimed(id, day, notRun).catch(quiet("the job itself is kept; only its time of today is not noted"));
  changed();
}

export async function keepJob(job: SavedJob): Promise<void> {
  await loaded();
  const saved = await saveJob(job);
  jobs = [...jobs.filter((j) => j.id !== saved.id), saved];
  changed();
}
export async function dropJob(id: string): Promise<void> {
  await deleteJob(id);
  jobs = jobs.filter((j) => j.id !== id);
  live.delete(id);
  changed();
}

function mark(id: string, at: number | null, chat: string | null, failed: boolean, costMicro: number | null = null, over = false): void {
  jobs = jobs.map((j) => (j.id === id ? { ...j, lastRunAt: at ?? j.lastRunAt, lastSessionId: chat ?? j.lastSessionId, lastFailed: failed, lastCostMicro: costMicro ?? j.lastCostMicro, ...(at === null ? {} : { ranByTime: false, cutOff: false, notRun: null }) } : j));
  void markJobRun(id, at, chat, failed, costMicro, over).catch(quiet("the job itself is kept; only its last run is not noted"));
}

/** The chats in which a saved job is at work or waits. */
export const runningChats = (): ReadonlySet<string> => new Set([...live.values()].flatMap((run) => (run.chat ? [run.chat] : [])));

/** A run was begun: its message is on the way into a new chat. */
export function startedRun(id: string, prompt: string, beside = false): void {
  live.set(id, { prompt: prompt.trim(), chat: null, state: "running", waiting: null, sending: beside });
  mark(id, Date.now(), null, false);
  changed();
}

/** A run begun beside was sent, or (`went` false) never went: until one of the two is said, its chat is waited for. */
export function besideSent(id: string, went: boolean): void {
  const run = live.get(id);
  if (run) run.sending = false;
  if (!went) { live.delete(id); changed(); }
}

/** What the window knows of its chats, after each change. `onTheWay`: words that wait for their chat to be open. */
export function noteJobChats(chats: Chat[], onTheWay: string | null): void {
  let news = false;
  for (const [id, run] of live) {
    if (run.chat === null) {
      const its = chats.find((c) => c.sessionId !== null && c.turns.find((t) => t.role === "user")?.text === run.prompt);
      if (!its) {
        // Neither in a chat nor on its way: it never went.
        if (!run.sending && onTheWay !== run.prompt) { live.delete(id); mark(id, null, null, true, null, true); news = true; }
        continue;
      }
      run.chat = its.sessionId;
      mark(id, null, its.sessionId, false);
      news = true;
    }
    const chat = chats.find((c) => c.sessionId === run.chat);
    if (chat && chat.pending.length > 0) {
      const waiting = chat.pending[0].dialog.type === "approval" ? "Needs you: your yes" : "Needs you: it has a question";
      if (run.waiting !== waiting) { run.state = "waiting"; run.waiting = waiting; news = true; }
    } else if (chat && (atWork(chat) || chat.phase === "starting")) {
      if (run.state !== "running") { run.state = "running"; run.waiting = null; news = true; }
    } else {
      // Over. A chat the window has let go is done; how it ended was noted while it was still here.
      const last = chat?.turns.at(-1);
      live.delete(id);
      const cost = Math.round((chat?.turns.reduce((sum, t) => sum + (t.took?.cost ?? 0), 0) ?? 0) * 1e6);
      const failed = !!chat && (chat.phase === "failed" || !!chat.ended || !!(last?.unfinished && last.note));
      // No price reported is not a price of nothing.
      mark(id, null, null, failed, cost > 0 ? cost : null, true);
      news = true;
    }
  }
  if (news) changed();
}
