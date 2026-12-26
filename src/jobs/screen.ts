// Saved jobs for the AI (screen contract, src/screens/contract.ts). Running, deleting and setting a time ask the person every time. A run nobody watches
// is refused every screen action by the host (before-tool.js), so it can touch no job.
import { useEffect, useRef } from "react";
import { mayOpen, showScreen, type Screen } from "../screens/contract";
import type { SavedJob } from "../ipc";
import { promptFor } from "./model";
import { allJobs, besideSent, cardOf, dropJob, jobNow, keepJob, newestFirst, startedRun } from "./store";
import { openJob, openSavedJobs } from "./view";

export interface JobsAt { /** Begins beside; null: no place for it now. */ run: (projectId: string, words: string, name?: string) => Promise<void> | null }

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

async function job(id: unknown): Promise<SavedJob> {
  await allJobs();
  const found = jobNow(text(id));
  if (!found) throw new Error("There is no saved job with this id. Read the screens again.");
  return found;
}

/** For the card: the job as LiOS keeps it. */
function about(input: Record<string, unknown>, time?: string): string | undefined {
  const found = jobNow(text(input.id));
  if (!found) return undefined;
  const when = time ?? (found.dailyAt == null ? "no time" : clock(found.dailyAt));
  return `"${found.title}" (${when === "" ? "time taken off" : when === "no time" ? when : `each day at ${when}`}): ${found.instructions}`;
}

export function jobsScreen(at: () => JobsAt): Screen {
  const id = { type: "string", description: "The job's id, as read" } as const;
  return {
    id: "jobs",
    title: "Saved jobs",
    read: async () => {
      const all = newestFirst(await allJobs());
      if (all.length === 0) return "No job is saved.";
      return all.map((j) => {
        const card = cardOf(j);
        return `- id ${j.id}: "${j.title}"; ${j.dailyAt == null ? "no time" : `runs each day at ${clock(j.dailyAt)}`}; ${j.lastRunAt ? `last run ${new Date(j.lastRunAt).toLocaleString()}` : "never run"}`
          + `${card.waiting ? `; ${card.waiting}` : card.state === "running" ? "; working" : j.notRun ? `; not run: ${j.notRun}` : j.lastFailed ? "; did not finish" : ""}; does: ${j.instructions.slice(0, 200)}`;
      }).join("\n");
    },
    actions: [
      {
        name: "open_job", label: "Open saved jobs", description: "Show the person the list of saved jobs, or one of them.",
        inputs: { id }, required: [], changes: false, undo: false,
        run: async (input, _by, asking) => {
          mayOpen(asking);
          if (!text(input.id)) { openSavedJobs(); return { said: "Opened the saved jobs." }; }
          const found = await job(input.id);
          openJob(found.id);
          return { said: `Opened "${found.title}".` };
        },
      },
      {
        name: "save_job", label: "Save a job", description: "Make a saved job (no id), or change one that has no time of day. It never sets a time.",
        inputs: { id, name: { type: "string", description: "Short name" }, instructions: { type: "string", description: "What to do, as the person would ask it" } },
        required: ["name", "instructions"], changes: true, undo: true,
        run: async (input, _by, asking) => {
          const name = text(input.name), instructions = text(input.instructions);
          if (!name || !instructions) throw new Error("A saved job needs a name and what to do.");
          const before = text(input.id) ? await job(input.id) : null, projectId = before?.projectId ?? asking?.projectId, from = asking?.from ?? before?.from ?? null;
          if (before?.dailyAt != null) throw new Error("This job runs by itself at a time, so only the person changes its words. Open it for them, or take the time off with set_job_time first.");
          if (!projectId) throw new Error("Open a folder first: a job belongs to one.");
          const saved: SavedJob = before ? { ...before, title: name, instructions, from }
            : { id: crypto.randomUUID(), projectId, createdAt: Date.now(), lastRunAt: null, lastSessionId: null, lastFailed: false, title: name, instructions, from, later: [], inputs: [], tools: [], result: "An answer in the chat" };
          await keepJob(saved);
          return {
            said: before ? `Changed the job "${name}".` : `Saved the job "${name}".`,
            undo: async () => {
              const now = jobNow(saved.id);
              if (!now || now.title !== name || now.instructions !== instructions || now.dailyAt != null) return "The job was changed since then.";
              if (before) await keepJob({ ...now, title: before.title, instructions: before.instructions, from: before.from }); else await dropJob(saved.id);
              return null;
            },
          };
        },
      },
      {
        name: "set_job_time", label: "Set the time of a job", description: "Make a job run by itself each day at this time (24 hour HH:MM), or take the time off (empty). Nobody watches such a run.",
        inputs: { id, time: { type: "string", description: "HH:MM, or empty for no time" } }, required: ["id", "time"], changes: true, undo: false, asks: "unwatched",
        words: (input) => about(input, text(input.time)),
        run: async (input) => {
          const found = await job(input.id), time = text(input.time), parts = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time);
          if (time && !parts) throw new Error("Write the time as HH:MM, from 00:00 to 23:59.");
          const dailyAt = parts ? Number(parts[1]) * 60 + Number(parts[2]) : null;
          await keepJob({ ...found, dailyAt });
          return { said: dailyAt === null ? `"${found.title}" no longer runs by itself.` : `"${found.title}" runs each day at ${clock(dailyAt)} while LiOS is open.` };
        },
      },
      {
        name: "run_job", label: "Run a saved job", description: "Run a saved job now, in a new chat beside this one. It uses the person's AI.",
        inputs: { id }, required: ["id"], changes: true, undo: false, asks: "pay",
        words: (input) => about(input),
        run: async (input) => {
          const found = await job(input.id), words = promptFor(found, found.inputs.map((i) => i.value), ""), sent = at().run(found.projectId, words, found.title);
          if (sent === null) throw new Error("There is no place for another chat now. Try when the work at hand is finished.");
          startedRun(found.id, words, true);
          sent.then(() => besideSent(found.id, true), () => besideSent(found.id, false));
          return { said: `"${found.title}" was begun in a chat beside this one.` };
        },
      },
      {
        name: "delete_job", label: "Delete a saved job", description: "Delete a saved job for good.",
        inputs: { id }, required: ["id"], changes: true, undo: false, asks: "delete",
        words: (input) => about(input),
        run: async (input) => {
          const found = await job(input.id);
          await dropJob(found.id);
          return { said: `Deleted the job "${found.title}".` };
        },
      },
    ],
  };
}

export function useJobsScreen(at: JobsAt): void {
  const latest = useRef(at);
  latest.current = at;
  useEffect(() => {
    void allJobs().catch(() => {}); // for the search; the screen says it when they cannot be read
    return showScreen(jobsScreen(() => latest.current));
  }, []);
}
