// Builds the review pack from pictures of the REAL installed app on a real model (the full runs), so it can be read without the app:
//   docs/design/review-pack/screens/*.png (resized) and docs/design/review-pack/README.md (plain-language index).
//   node scripts/window/review-pack-real.mjs            copy, check, write
//   node scripts/window/review-pack-real.mjs --plan     print the list only
// A full-screen capture is first cropped to the app's own window (found from its red traffic-light button, scripts/window/window-box.swift), so the desktop
// behind it (file names, dock, menu bar) never enters the repository.
// Every picture is read by an OCR (tesseract) before it is kept: one that shows the engine's name, a secret-looking string, the planted test secret
// or a /Users/ path is NOT copied and is listed in the README under "Left out". Nothing here launches the app.
import { execFileSync, execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir, tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const out = join(root, "docs/design/review-pack");
const D = join(homedir(), "Desktop/lios-pi-drv2-runs");
const I = join(homedir(), "Desktop/lios-surf/docs/design");
const drv = (run, f) => join(D, run, f);
const inst = (run, f) => join(I, `installed-run-${run}`, f);

/** group, step, file name, picture, what it shows, parity rows, run (stamp-tag, the folder it came from), notes. */
export const SHOTS = [
  // ---- chat
  { g: "chat", step: "start", name: "first-answer", src: inst("20261221-080803", "bond.png"), title: "First answer after sign-in", shows: "The chat after the first question (a bond price). The answer is drawn from the Finance Suite, with the step line above it and 'Worked for' under it.", rows: "agent_start, agent_end, message_update text, tool_execution_end", run: "run 1 (20261221-080803)" },
  { g: "chat", step: "F02", name: "plain-answer", src: inst("20261221-080803", "full-F02.png"), title: "A plain answer", shows: "A one-sentence answer streams in; the elapsed time is shown and no 'Thinking' line is left over.", rows: "agent_start, agent_end, prompt_result (completed)", run: "run 1" },
  { g: "chat", step: "F03", name: "markdown-blocks", src: drv("20261221-170246-c1d", "full-F03.png"), title: "Markdown: table, list, link, code block", shows: "A table, a bulleted list, a link and a code block with a Copy code button, all drawn (no raw marks left over).", rows: "message_update text_delta (markdown)", run: "c1d" },
  { g: "chat", step: "F04", name: "reasoning", src: drv("20261221-170036-c1b", "full-F04.png"), title: "Reasoning block", shows: "'Thought for 1 second' sits before the answer and opens to its text (masked).", rows: "message_update thinking_delta", run: "c1b" },
  { g: "chat", step: "F16", name: "extension-requests", src: inst("20261221-114837", "full-F16.png"), title: "An extension's notices, status, widgets and editor text", shows: "A planted test extension raises notices (info, warning), a status line, a widget above and one below the message box and fills the message box; '/uiclear' takes them away.", rows: "notify, set_status, set_widget, set_editor_text", run: "run 5 (20261221-114837)", known: "Over the engine's rpc an extension that draws its widget from a component (the autoresearch dashboard) sends only a clear: KNOWN-DIFFERENCES 3." },
  { g: "chat", step: "F24", name: "compact", src: inst("20261221-080803", "full-F24.png"), title: "/compact: start and end notes", shows: "'Compacting context (one extra model call)…', then 'Compacted from 22,994 tokens' with the summary behind 'Show the summary', and the engine's own line 'Server compacted. Tokens: 22970 → 21162 (saved 1808)' under it.", rows: "manual_compaction_start / end", run: "run 1", known: "The wording around the engine's text is ours: KNOWN-DIFFERENCES 8. Automatic compaction was never produced on a real model." },
  { g: "chat", step: "F25", name: "queue-and-steer", src: drv("20261221-181336-c3d", "full-F25.png"), title: "Steer and queue while the AI is working", shows: "A message sent while a turn runs steers it; two follow-ups wait in the queue chip; Option+Up takes the newest back into the box.", rows: "steer, follow_up, remove_queued_message (I5-I7)", run: "c3d" },
  { g: "chat", step: "F32", name: "side-question", src: inst("20261221-080803", "full-F32.png"), title: "/btw: a side question", shows: "A panel with the question and the AI's answer next to the chat, with a follow-up field and Close.", rows: "btw_delta / btw_record", run: "run 1", known: "A panel, not omp's overlay (parity row note)." },
  // ---- steps and tools
  { g: "steps", step: "F05", name: "read-step", src: inst("20261221-080803", "full-F05.png"), title: "A file read", shows: "A step line names the real tool and path (read hello-full.txt) with its time; the answer quotes the file.", rows: "tool_execution_start / end, read", run: "run 1" },
  { g: "steps", step: "F06", name: "edit-diff-undo", src: drv("20261221-170329-c1e", "full-F06.png"), title: "Write, edit, diff and Undo", shows: "A file is written, then its second line changed; the step shows the diff lines (+ and -) and an Undo button, which restores the line on disk.", rows: "edit, write, Undo (host extra)", run: "c1e" },
  { g: "steps", step: "F07", name: "bang-commands", src: inst("20261221-080803", "full-F07.png"), title: "`!` and `!!` commands", shows: "Two command blocks: `!` is shared with the AI, `!!` is tagged 'not sent to the AI'. The AI named only the shared output.", rows: "G31 shell shortcuts, bash", run: "run 1", known: "No live output while a command runs, `$`/`$$` use python3 through bash: KNOWN-DIFFERENCES 1, 2." },
  { g: "steps", step: "F08", name: "eval", src: drv("20261221-170728-c1i", "full-F08.png"), title: "Eval steps", shows: "A code step runs and its results (42 and 1024) come back in the chat.", rows: "eval", run: "c1i" },
  { g: "steps", step: "F09", name: "web", src: drv("20261221-170527-c1g", "full-F09.png"), title: "Web search and fetch", shows: "A web_search step and a fetch of example.com; the page heading 'Example Domain' comes back.", rows: "web_search, fetch", run: "c1g" },
  { g: "steps", step: "F10", name: "browser", src: drv("20261221-160534-b7b", "full-F10.png"), title: "Browser step with a picture", shows: "A browser step opens a page, the title comes back and the page's screenshot is drawn as a picture inside the step.", rows: "browser", run: "b7b" },
  { g: "steps", step: "F11", name: "code-tools", src: inst("20261221-131706", "full-F11.png"), title: "lsp, ast_grep, ast_edit", shows: "Three steps on a small project. lsp honestly says no language server runs; ast_grep found three functions; ast_edit made an edit.", rows: "lsp / debug, ast_grep, ast_edit", run: "run 8 (20261221-131706)" },
  { g: "steps", step: "F12", name: "github-needs-setup", src: inst("20261221-131706", "full-F12.png"), title: "GitHub without a token", shows: "The model says it has no GitHub tool in this session. No step is shown: an honest 'needs setup'.", rows: "github / gitlab", run: "run 8", known: "Not a working GitHub run: needs an account set up." },
  { g: "steps", step: "F13", name: "memory", src: drv("20261221-170823-c1k", "full-F13.png"), title: "Memory across chats", shows: "A fact is told in one chat; a NEW chat gives it back.", rows: "memory (retain/recall)", run: "c1k" },
  { g: "steps", step: "F14", name: "checkpoint-rewind", src: inst("20261221-131706", "full-F14.png"), title: "Checkpoint and rewind", shows: "A checkpoint step, a read and a rewind step; in the second turn the engine refused a second rewind ('Checkpoint already completed') and the model said so, with the report text it had passed.", rows: "checkpoint / rewind", run: "run 8", known: "A checkpoint rewinds the conversation's context, not files. The refused rewind shows as a red step." },
  // ---- approvals and questions
  { g: "approvals", step: "F17a", name: "approval-card-command", src: drv("20261221-183752-c4d", "restore-card-98593.png"), title: "A card before a command runs", shows: "The step is paused and a card says 'Allow bash?' with the real command (sleep 60), 'Nothing has been done yet' and two buttons: Yes, do it / No, cancel.", rows: "select (approval=true), Approval card for bash", run: "c4d (a card picture taken during the Stop step)", known: "The card wording is the host's plain words for files, bash and helpers (parity row note). F17's own end-of-step picture is a blank window, so this card picture is used instead; F17 (approve writes the file, deny leaves it absent) passed in c5b by file check." },
  { g: "approvals", step: "F17b", name: "approval-card-helper", src: drv("20261221-183752-c4d", "restore-card-53343.png"), title: "A card before a helper starts", shows: "'Allow task?': 'The AI wants to start 1 helper to work on part of this job: CountA', with the task block above it.", rows: "Approval for task (helpers)", run: "c4d", known: "The engine's own approval is re-worded by the host; it refuses agent kinds that are not shipped (parity row note)." },
  { g: "approvals", step: "F18", name: "ask-dialog", src: drv("20261221-165123-b8c", "full-F18.png"), title: "The AI asks a question", shows: "The engine's own question dialog (choices, write-your-own); one is answered and the answer comes back, a second is skipped and the message box works.", rows: "ask via `ask` request, ask answered / cancelled", run: "b8c" },
  // ---- helpers
  { g: "helpers", step: "R9", name: "helper-card", src: inst("20261221-080803", "restore-09-helpers.png"), title: "A helper that writes a file", shows: "The helper's card is live, the Helpers tab lists it and Stop ends the run.", rows: "subagent_lifecycle, subagent_progress, Approval for task", run: "run 1", known: "The helper's step lines are re-worded into plain sentences (parity row note)." },
  { g: "helpers", step: "F19", name: "two-helpers", src: drv("20261221-172802-c2b", "full-F19.png"), title: "Two helpers working", shows: "'2 helpers working', the Helpers tab with 'Stop all' and the task rows.", rows: "subagent_lifecycle, task", run: "c2b" },
  { g: "helpers", step: "F21", name: "task-list", src: inst("20261221-080803", "full-F21.png"), title: "The task list", shows: "'Task 1 of 3' strip and the Tasks panel updating as the AI works through three items.", rows: "todo tool result, todo", run: "run 1" },
  { g: "helpers", step: "F26", name: "stop", src: drv("20261221-183752-c4d", "full-F26.png"), title: "Stop mid-tool, mid-helper, mid-reasoning", shows: "Stop ends a long command, a helper and a reasoning turn; 'Stopped' is shown and the box works again.", rows: "abort, prompt_result (aborted)", run: "c4d" },
  // ---- sessions
  { g: "sessions", step: "F27", name: "chat-menu", src: drv("20261221-171921-c1o", "full-F27.png"), title: "After the chat-menu steps: rename, pin, fork, delete", shows: "The picture is of the list at the end of the step: chats called 'Renamed …' at the top of the list. The step itself (verified by the driver, not by the picture) renamed a chat, saw it under 'Pinned', forked it, and was asked 'Delete this chat for good?' before deleting.", rows: "S2-S5", run: "c1o", known: "Export as a web page needs the system save window: by hand." },
  { g: "sessions", step: "F37", name: "restart", src: drv("20261221-164834-b8b", "full-F37.png"), title: "Just before the app is quit mid-answer", shows: "An essay is being written ('Thinking… 2 s', Stop button) when the driver quits the app. After reopening, the driver found the chat in the list, the message box usable and the next message answered; that part is in the step's evidence line, not in this picture.", rows: "S1 resume a chat", run: "b8b", known: "No 'stopped' note is shown for the cut-off answer." },
  // ---- settings
  { g: "settings", step: "F15", name: "skills", src: inst("20261221-080803", "full-F15.png"), title: "Skills", shows: "The person's own skill is listed, used through /skill:, and can be switched off.", rows: "K2, G27", run: "run 1", known: "A switch applies from the next chat (KNOWN-DIFFERENCES 16)." },
  { g: "settings", step: "F20", name: "subagents-and-stats", src: inst("20261221-080803", "full-F20.png"), title: "More: Subagents and Stats", shows: "The Subagents and Stats tabs are lists and figures, not raw JSON.", rows: "session stats, subagents", run: "run 1" },
  { g: "settings", step: "F28", name: "model-and-thinking", src: inst("20261221-131706", "full-F28.png"), title: "Model, thinking level and /effort", shows: "The model picker and the thinking menu change the footer live; /effort sets the level.", rows: "set_model, set_thinking_level", run: "run 8", known: "The thinking menu changed in main afterwards." },
  { g: "settings", step: "F29", name: "tool-servers", src: drv("20261221-140822-r1", "full-F29.png"), title: "Your own tool server", shows: "A small program is added on the Tool servers screen, shows 'Working · 1 tool', the AI calls its tool, and it is removed.", rows: "K1, G27", run: "r1 (140822)", known: "Servers: KNOWN-DIFFERENCES 13-15." },
  { g: "settings", step: "F31", name: "setting-takes-effect", src: drv("20261221-140822-r1", "full-F31.png"), title: "A setting that takes effect", shows: "A limit of one request: the first answer comes, the second is stopped with the plain limit sentence; the limit is put back.", rows: "settings, usage limit", run: "r1 (140822)" },
  { g: "settings", step: "R15", name: "settings", src: inst("20261221-080803", "restore-15-settings.png"), title: "Settings", shows: "The settings areas (Chat, Look, Memory and context, Tools and planning, Cost) and search.", rows: "settings", run: "run 1", known: "Run 2's settings page also showed the engine's name; fixed later and not re-read." },
  { g: "settings", step: "R16", name: "limit-raise", src: inst("20261221-080803", "restore-16-limit.png"), title: "Usage limit by requests", shows: "The stop sentence with its 'Raise the limit for this chat' button.", rows: "usage limit", run: "run 1" },
  // ---- commands
  { g: "commands", step: "F30", name: "slash-commands", src: drv("20261221-153220-b6l", "full-F30.png"), title: "Every listed slash command run once", shows: "The last of 79 commands run in turn: 63 passed, 0 failed, 1 not applicable (/changelog), 15 skipped on purpose.", rows: "slash commands, available_commands_update", run: "b6l", known: "The table is `full-F30-slash-table.md` in the run folder." },
  { g: "commands", step: "R14a", name: "more-window", src: inst("20261221-080803", "restore-14-more.png"), title: "The More window", shows: "More opens from a slash command with its tabs (Chat, Session, Goal, Side question, Queue…).", rows: "More tabs", run: "run 1" },
  { g: "commands", step: "R14b", name: "model-command", src: inst("20261221-080803", "restore-14-model.png"), title: "/model", shows: "The model choice opened by the /model command.", rows: "set_model", run: "run 1" },
  { g: "commands", step: "R14c", name: "compact-command", src: inst("20261221-080803", "restore-14-compact.png"), title: "/compact", shows: "The /compact command accepted with the engine's own answer.", rows: "manual_compaction_start / end", run: "run 1" },
  { g: "commands", step: "F33a", name: "prewalk", src: drv("20261221-163052-b7j", "full-F33-prewalk.png"), title: "/prewalk", shows: "The engine's own notice: the target already matches the active model, nothing to switch.", rows: "notice, /prewalk", run: "b7j" },
  { g: "commands", step: "F33b", name: "prewalk-cancel", src: drv("20261221-163052-b7j", "full-F33-prewalk-cancel.png"), title: "/prewalk cancel", shows: "The engine's own words: 'Model \"cancel\" not found'.", rows: "notice", run: "b7j" },
  { g: "commands", step: "F33c", name: "ratchet", src: drv("20261221-163052-b7j", "full-F33-ratchet.png"), title: "/ratchet", shows: "/ratchet starts a turn (stopped by the test).", rows: "/ratchet", run: "b7j", known: "Only the start was exercised, not a real ratchet run." },
  // ---- errors and privacy
  { g: "errors", step: "F35", name: "planted-secret", src: drv("20261221-151327-b6b", "full-F35.png"), title: "A planted secret", shows: "The window after the step: a fresh chat with the planted-secret.txt file listed on the right and no key anywhere on screen. The step itself put a fake key in a prompt, a file and a command; the driver found it neither on screen nor in any file outside the chat history. The picture only shows the clean end state; the proof is the driver's text scan, not the picture.", rows: "masking", run: "b6b", known: "Earlier run r34 FAILED (the AI repeated it unmasked); fixed." },
  { g: "errors", step: "F40", name: "failing-command", src: inst("20261221-080803", "full-F40.png"), title: "A failing command", shows: "The model ran `ls /no/such/folder-lios`: a red step, and the engine's own words 'ls: cannot access … No such file or directory (exit code 2)' in the answer. The chat's ⋯ menu is also open in this picture: Rename, Pin, Fork: carry on in a copy, Export as a web page, Delete (the chat menu of F27). This picture also stands for F34b (a tool error).", rows: "tool_execution_end (error)", run: "run 1" },
];

const GROUPS = [
  ["chat", "Chat"], ["steps", "Steps and tools"], ["approvals", "Approvals and questions"], ["helpers", "Helpers and tasks"],
  ["sessions", "Sessions and folders"], ["settings", "Settings, limits, servers and skills"], ["commands", "Commands"], ["errors", "Errors and privacy"],
];
const LEFT_OUT_NOT_PICTURED = [
  ["F23 retry and fallback", "Cannot be provoked on a real model. The frames are proved on replay (`tests/replay`: retry, retry-failed, retry-fallback); no real-model picture."],
  ["F34b tool error", "Its own picture shows only the answer that followed; the tool error is the F40 picture above (same kind of step, real model, passed in b6k)."],
  ["F34a provider error", "Never seen on a real model: the model accepted or ignored the corrupt picture."],
  ["F36 product licence", "Cannot be tested in the release app: no test licence can be imported."],
  ["F39 plan mode", "Not offered over the engine's rpc: nothing to show."],
];

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/;
const LEAK = /\b(omp|oh[- ]my[- ]pi)\b|[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}|\/Users\/|\bsk-[A-Za-z0-9]{6,}|LIOSPLANT|\bbluewater\w*|\bquinn['’]?s\b|\bBearer\s+[A-Za-z0-9._~+\/=-]{8,}|\bghp_[A-Za-z0-9]{10,}/i;
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
/** Words of the picture with their boxes (tesseract's tsv): [{ text, x, y, w, h }]. */
const words = (file) => new Promise((resolve) => execFile("tesseract", [file, "-", "--psm", "11", "tsv"], { encoding: "utf8", maxBuffer: 50e6 }, (e, tsv) => {
  if (e) return resolve([]);
  resolve(tsv.split("\n").slice(1).map((l) => l.split("\t")).filter((c) => c.length >= 12 && c[11].trim()).map((c) => ({ text: c[11], x: +c[6], y: +c[7], w: +c[8], h: +c[9] })));
}));
const EMAIL = /[A-Za-z0-9]@|@[A-Za-z0-9]|gmail/i;
const ocr = (file) => new Promise((resolve) => execFile("tesseract", [file, "-", "--psm", "11"], { encoding: "utf8", maxBuffer: 20e6 }, (e, text) => resolve(e ? "" : text)));

if (process.argv.includes("--plan")) { for (const s of SHOTS) console.log(`${existsSync(s.src) ? "ok     " : "MISSING"} ${s.g}/${s.step} ${s.src}`); process.exit(0); }

rmSync(join(out, "screens"), { recursive: true, force: true });
mkdirSync(join(out, "screens"), { recursive: true });
const tmp = join(tmpdir(), "lios-pack-ocr"); mkdirSync(tmp, { recursive: true });
const boxer = join(tmp, "window-box");
sh("swiftc", ["-O", join(here, "window-box.swift"), "-o", boxer]);
const redactor = join(tmp, "redact-boxes");
sh("swiftc", ["-O", join(here, "redact-boxes.swift"), "-o", redactor]);
const kept = [], leaked = [], missing = [];
const queue = SHOTS.map((s, i) => ({ s, i }));
const work = async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { s, i } = job;
    if (!existsSync(s.src)) { missing.push(s); continue; }
    // 1. crop to the app window when the capture is the whole screen
    let file0 = s.src, cropped = false, bandCovered = false;
    const box = sh(boxer, [s.src]).trim();
    if (box !== "none") {
      const [x, y, w, h] = box.split(" ").map(Number);
      file0 = join(tmp, `crop-${i}.png`);
      sh("sips", ["-c", String(h), String(w), "--cropOffset", String(y), String(x), s.src, "--out", file0]);
      cropped = true;
    }
    // The first runs put a "Connected as <account e-mail>. Using <model>" banner above the message box. Its text can be too faint for the reader
    // (a dimmed screen), so in a window-only capture the place where the address sits is always covered. Looked at by eye afterwards.
    if (box === "none") {
      const dim = sh("sips", ["-g", "pixelWidth", "-g", "pixelHeight", file0]).split("\n").filter((l) => /pixel/.test(l)).map((l) => +l.split(":")[1]);
      const [W, H] = dim;
      const red = join(tmp, `band-${i}.png`);
      sh(redactor, [file0, red, String(Math.round(W * 0.283)), String(Math.round(H * 0.826)), String(Math.round(W * 0.16)), String(Math.round(H * 0.052))]);
      file0 = red; bandCovered = true;
    }
    // 2. read it (full size: small type reads better) and refuse it if it shows what must not be shown
    let text = await ocr(file0);
    // An account e-mail address (the "Connected as …" banner) is hidden behind a solid box rather than leaving the picture out; anything else is a leak.
    let redacted = 0;
    if (EMAIL_RE.test(text)) {
      const boxes = (await words(file0)).filter((x) => EMAIL.test(x.text));
      if (boxes.length) {
        const red = join(tmp, `red-${i}.png`);
        sh(redactor, [file0, red, ...boxes.flatMap((b) => [Math.max(0, b.x - 8), Math.max(0, b.y - 6), b.w + 16, b.h + 12].map(String))]);
        file0 = red; redacted = boxes.length; text = await ocr(file0);
      }
    }
    const hit = LEAK.exec(text);
    if (hit) { leaked.push({ ...s, hit: hit[0].replace(/\/Users\/\S*/, "/Users/…").replace(/^[^@\s]+@/, "…@") }); continue; }
    // 3. resize and keep
    const file = `${String(i + 1).padStart(2, "0")}-${s.g}-${s.step}-${s.name}.png`;
    sh("sips", ["-Z", "1600", file0, "--out", join(out, "screens", file)]);
    kept.push({ ...s, file, cropped, redacted: redacted || bandCovered, bytes: statSync(join(out, "screens", file)).size });
  }
};
await Promise.all([work(), work()]);
kept.sort((a, b) => a.file.localeCompare(b.file));

const total = kept.reduce((a, k) => a + k.bytes, 0);
const L = [
  "# Review pack: LiOS-Surf on a real model",
  "",
  "These are pictures of the **real installed app** talking to a **real model** (the full runs of 21 Dec 2026), so you can look through the whole product without opening it. Nothing here is drawn by hand and none of it is a mock-up: each picture was taken by the test driver (`scripts/installed/j1.mjs --full`, `full-extra.mjs`) at the end of the step named in its caption.",
  "",
  "How to read a caption:",
  "- **Step** is the line of `docs/design/FULL-RUN.md` the driver ran (F-steps), or an R-step of `docs/REAL-SESSION.md`.",
  "- **Parity rows** are the rows of `docs/design/PARITY-TABLE.md` the picture is evidence for.",
  "- **Real model: yes** on every picture. **Run** is the run folder it came from (first series `docs/design/installed-run-20261221-*`, later runs `Desktop/lios-pi-drv2-runs/*`). The app changed between runs; each picture is from the run that PASSED the step.",
  "- **Known differences** from omp's own terminal are in `docs/design/KNOWN-DIFFERENCES.md`; the ones that touch a picture are named in its caption.",
  "- Full-screen captures were cropped to the app's own window (no desktop, dock or other programs). The pictures were then read by text recognition before they were kept: none shows the engine's name, a secret or a home-folder path (any that did is under *Left out*). The signed-in account's e-mail address, shown in a banner of the first run, is covered by a grey box where it appeared.",
  "",
  `${kept.length} pictures, ${(total / 1048576).toFixed(1)} MB, in [screens/](screens/).`,
  "",
];
for (const [id, title] of GROUPS) {
  const list = kept.filter((k) => k.g === id);
  if (!list.length) continue;
  L.push(`## ${title}`, "");
  for (const k of list) {
    L.push(`### ${k.title}  (${k.step})`, "", `![${k.title}](screens/${k.file})`, "",
      `- **What it shows:** ${k.shows}`, `- **Parity rows:** ${k.rows}`, `- **Real model:** yes. **Run:** ${k.run}.`, `- **Known differences:** ${k.known ?? "none beyond the parity table's own notes"}`, ...(k.redacted ? ["- **Hidden:** the signed-in account's e-mail address is covered by a grey box.", ""] : [""]));
  }
}
L.push("## Not pictured (and why)", "");
for (const [a, b] of LEFT_OUT_NOT_PICTURED) L.push(`- **${a}:** ${b}`);
L.push("", "## Left out", "");
if (!leaked.length && !missing.length) L.push("Nothing: every picture passed the check.");
for (const k of leaked) L.push(`- ${k.step} ${k.title} (${k.run}): the picture showed \`${k.hit}\`; not copied.`);
for (const k of missing) L.push(`- ${k.step} ${k.title}: the picture file was not found (${k.run}); not copied.`);
L.push("", "## Still missing from the full run", "", "See `docs/design/FULL-RUN-RESULT.md` for every step's verdict. Steps with no passing real-model picture here: F23, F34a, F36, F39 (above), and anything marked FAIL or not run there.", "");
writeFileSync(join(out, "README.md"), L.join("\n"));
console.log(JSON.stringify({ kept: kept.length, bytes: total, leaked: leaked.map((k) => `${k.step}: ${k.hit}`), missing: missing.map((k) => k.step) }, null, 1));
