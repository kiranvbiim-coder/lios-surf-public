// Builds the review pack: one folder per group of parity rows, each screen in light and dark, plus an index README that says which rows a picture is
// for and which replay or test proves it. Mock-backed: the page is the real interface, the backend is a stand-in (see each script's header).
// Runs inside the eval tool (needs the `browser` global), against the Vite dev server with the mock backend:
//   cd ~/Desktop/lios-pi-replay && ./node_modules/.bin/vite --port 1431 --host 127.0.0.1      (a supervised service)
//   then in eval (js):
//     const { buildPack } = await import("/Users/quinn/Desktop/lios-pi-replay/scripts/window/review-pack.mjs");
//     await buildPack(browser, { out: "/Users/quinn/Desktop/lios-pi-replay/docs/design/review-pack", port: 1431 });
// `--plan` (node scripts/window/review-pack.mjs --plan) prints what would be built, with no browser.
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, copyFileSync, rmSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

/** The screens. `script` is an eval script of this folder (OUT, THEME, browser are given to it); `rows` are the parity rows the picture is for. */
export const GROUPS = [
  { id: "01-lifecycle", title: "1. Turn and message lifecycle", logs: ["streaming-reasoning", "big-reply"], scripts: [
    { script: "ui-states-shots.eval.js", what: "the chat in its states: empty, working, answer, stopped", rows: "agent_start, agent_end, message_update text/thinking" },
    { script: "ui-stop.eval.js", what: "Stop and what the chat says after it", rows: "abort / abort_and_prompt, prompt_result (aborted)" },
  ] },
  { id: "02-tools", title: "2-3. Tool lifecycle and tools by group", logs: ["bash-step", "edit-with-diff", "read-tools"], scripts: [
    { script: "ui-steps-live.eval.js", what: "steps while they run and when they end", rows: "tool_execution_start / update / end" },
    { script: "ui-detailed.eval.js", what: "the Detailed view of steps", rows: "tool blocks as the engine named them" },
  ] },
  { id: "03-dialogs", title: "5-6. Approvals, questions, stats", logs: ["ask-form"], scripts: [
    { script: "ui-ask.eval.js", what: "the engine's question dialog (choices, multi, write-your-own)", rows: "ask via `ask` request, ask answered / cancelled" },
    { script: "ui-dialogs-stats.eval.js", what: "the other dialog kinds and the Stats tab", rows: "select, confirm, input, editor, session stats" },
  ] },
  { id: "04-extension-ui", title: "4, 9. Extension requests, notes, side questions, shell shortcuts", logs: ["extension-ui", "btw", "retry", "retry-failed", "retry-fallback", "compaction-manual"], scripts: [
    { script: "ui-notes.eval.js", what: "retry, model switch and compaction notes; extension widgets, status and editor text; the side question; `!` and `!!` blocks", rows: "auto_retry_*, retry_fallback_*, *_compaction_*, notify, set_status, set_widget, set_editor_text, btw_*, G31 `!`" },
  ] },
  { id: "05-helpers-tasks", title: "7-8. Helpers, tasks and goal", logs: ["helper-run", "todo"], scripts: [
    { script: "ui-helpers.eval.js", what: "helper cards: working, done, stopped", rows: "subagent_lifecycle, subagent_progress, Approval for task" },
    { script: "ui-helpers-tasks.eval.js", what: "helpers with the task list", rows: "task tool block, todo tool result" },
    { script: "ui-plan.eval.js", what: "the task list and goal in each state", rows: "todo, goal" },
  ] },
  { id: "06-sessions-files", title: "10. Chats, folders, attachments", logs: [], scripts: [
    { script: "ui-chatmenu.eval.js", what: "chat menu: rename, pin, fork, export, delete (asks first)", rows: "S2-S7" },
    { script: "ui-folders.eval.js", what: "the folder choice in the workspace menu", rows: "G26" },
    { script: "ui-attach.eval.js", what: "the + menu: add an image or a file", rows: "I1-I2" },
    { script: "ui-workspace.eval.js", what: "workspace screen", rows: "G26" },
  ] },
  { id: "07-servers-skills", title: "11. Tool servers and skills", logs: ["user-mcp-tool", "skill-use"], scripts: [
    { script: "ui-servers.eval.js", what: "tool servers: status, tool count, keys, add form", rows: "K1, G27" },
    { script: "ui-skills.eval.js", what: "skills: list, switches, add from a folder", rows: "K2, G27" },
  ] },
  { id: "08-settings-more", title: "11. Settings and More", logs: [], scripts: [
    { script: "ui-settings-all.eval.js", what: "every settings area", rows: "settings" },
    { script: "ui-more.eval.js", what: "the More menu and its tabs", rows: "model, thinking, queue, branches, side question" },
  ] },
  { id: "09-first-run", title: "First run", logs: [], scripts: [
    { script: "ui-firstrun.eval.js", what: "first run and sign-in screens", rows: "sign-in" },
  ] },
];

const manifest = () => JSON.parse(readFileSync(join(root, "tests/replay/manifest.json"), "utf8")).logs;

export function plan() {
  const logs = new Map(manifest().map((l) => [l.id, l]));
  return GROUPS.map((g) => ({ id: g.id, scripts: g.scripts.map((s) => s.script), logs: g.logs.map((id) => ({ id, rows: logs.get(id)?.rows ?? "MISSING IN MANIFEST" })) }));
}

/** Runs one eval script for one theme with `browser`, OUT and THEME given; its pictures are written without being attached to the conversation. */
async function runScript(browser, file, out, theme, port) {
  let code = readFileSync(join(here, file), "utf8").replace(/127\.0\.0\.1:14\d\d/g, `127.0.0.1:${port}`);
  // Every `tab.screenshot({ path: X })` becomes a quiet write.
  code = code.replace(/(\b\w+)\.screenshot\(\{\s*path:\s*([^}]+?)\s*\}\)/g, (_, tab, path) => `QUIET(${tab}, ${path})`);
  const QUIET = (tab, path) => tab.run(async ({ page }, p) => { await page.screenshot({ path: p }); }, { args: [path] });
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction("browser", "OUT", "THEME", "QUIET", code)(browser, out, theme, QUIET);
}

export async function buildPack(browser, { out = join(root, "docs/design/review-pack"), port = 1431 } = {}) {
  const { replayLog } = await import("./replay.mjs");
  process.chdir(root); // some scripts read files by a path relative to the repository
  rmSync(out, { recursive: true, force: true });
  const problems = [];
  const index = [];
  for (const g of GROUPS) {
    const dir = join(out, g.id);
    mkdirSync(dir, { recursive: true });
    const entry = { ...g, shots: [], failed: [] };
    for (const theme of ["light", "dark"]) {
      for (const s of g.scripts) {
        try { await runScript(browser, s.script, dir, theme, port); } catch (e) { entry.failed.push(`${s.script} (${theme}): ${String(e).slice(0, 160)}`); }
      }
      for (const id of g.logs) {
        try {
          const r = await replayLog(browser, { id, theme, out: dir, port, quiet: true, maxShots: 3 });
          if (r.problems.length) problems.push(`${id} ${theme}: ${r.problems.join(", ")}`);
        } catch (e) { entry.failed.push(`replay ${id} (${theme}): ${String(e).slice(0, 160)}`); }
      }
    }
    entry.shots = readdirSync(dir).filter((f) => f.endsWith(".png")).sort();
    index.push(entry);
  }
  writeFileSync(join(out, "README.md"), readme(index, problems));
  return { groups: index.map((g) => ({ id: g.id, shots: g.shots.length, failed: g.failed })), problems };
}

function readme(index, problems) {
  const logs = new Map(manifest().map((l) => [l.id, l]));
  const out = [
    "# Review pack",
    "",
    "One folder per group of parity rows (`docs/design/PARITY-TABLE.md`). Every picture is **mock-backed**: the page is the real interface, the host behind it is a stand-in, and the events are the shapes the real engine produced in `tests/replay/` (or, for dialogs and panels, the same shapes written by hand in the script named below). Light and dark are both here. A picture is not Quinn's review: it is what to review.",
    "",
    "How it was made: `scripts/window/review-pack.mjs` (`buildPack`), from the scripts in `scripts/window/` and the recorded logs in `tests/replay/`. Nothing in this folder was drawn by hand.",
    "",
  ];
  for (const g of index) {
    out.push(`## ${g.title}`, "");
    for (const s of g.scripts) out.push(`- **${s.what}** (\`scripts/window/${s.script}\`). Rows: ${s.rows}.`);
    for (const id of g.logs) {
      const l = logs.get(id);
      out.push(`- **replay \`${id}\`** (\`tests/replay/${id}.jsonl\`, golden \`${id}.ui.jsonl\`). Rows: ${l ? l.rows.join("; ") : "not in the manifest"}.`);
    }
    out.push("", "Pictures:", "");
    for (const f of g.shots) out.push(`- [${f}](${g.id}/${f})`);
    if (g.failed.length) out.push("", "These older screen scripts stopped on one of their own checks (the pictures taken before the check are kept; the check, not the screen, may be what is out of date, and each needs a look by whoever owns that screen):", ...g.failed.map((f) => `- ${f}`));
    out.push("");
  }
  const known = (p) => p.startsWith("user-mcp-tool ");
  if (problems.length) out.push("## Window word check", "", "The check for the engine's name, a tool's wire name, a home folder or a secret-looking string found:", ...problems.map((p) => `- ${p}${known(p) ? " (known: the only `mcp__` on screen is the scripted prompt `TOOLCALL:call:mcp__mine_tool_0 {}` that the test types as the person's message; steps and the approval card say `mine: tool_0`)" : ""}`), "");
  else out.push("## Window word check", "", "No replay screen showed the engine's name, a home folder or a secret-looking string.", "");
  return out.join("\n");
}

if (process.argv.includes("--plan")) console.log(JSON.stringify(plan(), null, 1));
