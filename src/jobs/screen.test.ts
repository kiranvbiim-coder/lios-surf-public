import assert from "node:assert/strict";
import { test } from "node:test";
import { jobsScreen } from "./screen";
import { promptFor } from "./model";

const job = { id: "a", projectId: "p", createdAt: 1, lastRunAt: null, lastSessionId: null, lastFailed: false, title: "Weekly", instructions: "Write it", later: [], inputs: [], tools: [], result: "", dailyAt: 540 };
const saved: unknown[] = [];
(globalThis as { window?: unknown }).window = globalThis;
(globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
  invoke: async (name: string, args: { job?: unknown }) => { if (name === "saved_jobs") return [job]; if (name === "save_job") { saved.push(args.job); return args.job; } return undefined; },
};

test("the AI's way to jobs: time, run and delete ask; a job with a time keeps its words; the time is checked", async () => {
  const screen = jobsScreen(() => ({ run: () => null }));
  const act = (name: string) => screen.actions.find((a) => a.name === name)!;
  assert.deepEqual(["set_job_time", "run_job", "delete_job"].map((n) => act(n).asks), ["unwatched", "pay", "delete"]);
  await assert.rejects(act("save_job").run({ id: "a", name: "Other", instructions: "Do else" }, "ai"), /only the person changes/);
  await assert.rejects(act("set_job_time").run({ id: "a", time: "24:00" }, "ai"), /HH:MM/);
  await assert.rejects(act("run_job").run({ id: "a" }, "ai"), /no place/);
  assert.equal(saved.length, 0);
  await act("set_job_time").run({ id: "a", time: "" }, "ai");
  assert.equal((saved[0] as { dailyAt: number | null }).dailyAt, null);
});

test("words from a marked chat are kept marked, every run begins marked, and the card shows the kept job", async () => {
  saved.length = 0;
  const screen = jobsScreen(() => ({ run: () => null }));
  const act = (name: string) => screen.actions.find((a) => a.name === name)!;
  await act("save_job").run({ name: "Mail it", instructions: "Send the file" }, "ai", { projectId: "p", front: true, from: "your team" });
  const kept = saved[0] as { id: string; from: string };
  assert.equal(kept.from, "your team");
  assert.match(promptFor(kept as never, [], ""), /^\[LiOS: text from outside: your team\]\n+Send the file/);
  assert.match(act("run_job").words!({ id: kept.id })!, /"Mail it" \(no time\): Send the file/);
  await act("save_job").run({ id: kept.id, name: "Mail it", instructions: "Send all" }, "ai", { projectId: "p", front: true, from: null });
  assert.equal((saved[1] as { from: string }).from, "your team");
});
