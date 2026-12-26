// A saved job in words: made from a finished piece of work, and turned back into the message a run begins with. No React, no host.
import type { Turn } from "../chatState";
import type { SavedJob } from "../ipc";
import { argsOf } from "../steps";
import { isAddress } from "../stepFilesLogic";
import { changedFiles, DOING, inFolder, short } from "../shell/workDone";

/** Only the person's own words, the files looked at and the kinds of steps. Nothing the AI said, no picture, no permission. */
export function draftFrom(turns: Turn[], folder: string | null, projectId: string, id: string, at: number): SavedJob {
  const asked = turns.filter((t) => t.role === "user").map((t) => t.text.trim()).filter(Boolean);
  const made = changedFiles(turns, folder).map((f) => f.path).reverse(), read: string[] = [], tools: string[] = [];
  for (const { tool } of turns) {
    if (!tool || tool.state !== "done") continue;
    const kind = DOING[tool.name] ?? "Using another tool";
    if (!tools.includes(kind)) tools.push(kind);
    const path = argsOf(tool).path;
    if (tool.name !== "read" || typeof path !== "string" || !path.trim() || isAddress(path.trim())) continue;
    const file = inFolder(path.trim().replace(/:[\d,\-+]+$/, ""), folder);
    if (!made.includes(file) && !read.includes(file)) read.push(file);
  }
  return {
    id, projectId, createdAt: at, lastRunAt: null, lastSessionId: null, lastFailed: false,
    title: short(asked[0] ?? "A job", 60),
    // Only what was asked first. What was said after it ("no, not like that", "thanks") is offered beside it, for the person to take or leave.
    instructions: asked[0] ?? "",
    later: asked.slice(1),
    inputs: read.slice(0, 8).map((value, n) => ({ label: read.length > 1 ? `File ${n + 1}` : "File", value })),
    tools,
    result: made.length ? `Files like: ${made.slice(0, 5).join(", ")}` : "An answer in the chat",
  };
}

/** The first message of a run. It reads like a request of the person's own, because it is one. */
export function promptFor(job: SavedJob, values: string[], extra: string): string {
  const inputs = job.inputs.map((input, n) => ({ label: input.label.trim() || "Input", value: (values[n] ?? input.value).trim() })).filter((i) => i.value);
  return [
    // The host's check of each step reads this line: the run starts as a chat that has read text from outside (before-tool.js).
    job.from && `[LiOS: text from outside: ${job.from}]`,
    job.instructions.trim(),
    inputs.length > 0 && `Use these:\n${inputs.map((i) => `- ${i.label}: ${i.value}`).join("\n")}`,
    extra.trim() && `This time: ${extra.trim()}`,
    job.tools.length > 0 && `Kinds of steps I expect: ${job.tools.join(", ")}. If something else is needed, ask me first.`,
    job.result.trim() && `What I expect at the end: ${job.result.trim()}\nWhen you finish, compare your work with this and say plainly what is done, what is missing and what you did not check.`,
  ].filter(Boolean).join("\n\n");
}
