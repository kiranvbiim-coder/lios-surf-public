// Plays a recorded engine log in the real interface and takes screenshots (light and dark) per row group.
//
// What is played: tests/replay/<id>.ui.jsonl, the window events the pump's own projection makes from the recorded engine frames (a Rust test,
// crates/lios-testkit/tests/replay_logs.rs, keeps that file equal to a fresh replay of tests/replay/<id>.jsonl). Each event is sent to the page
// through the mock backend (src/fixtures/mock.ts, `window.__mock.emit`) at its recorded time (gaps longer than `maxGapMs` are cut short). The window
// types the log's own prompts (tests/replay/manifest.json) so the person's lines are in the chat.
//
// It runs inside the eval tool (it needs the `browser` global), against the Vite dev server with the mock backend:
//   cd ~/Desktop/lios-pi-replay && npx vite --port 1431 --host 127.0.0.1      (a supervised service)
//   then in eval (js):
//     const { replayLog, replayAll } = await import("/Users/quinn/Desktop/lios-pi-replay/scripts/window/replay.mjs");
//     await replayAll(browser, { out: "/tmp/lios-replay", port: 1431 });                  // every log, both themes
//     await replayLog(browser, { id: "bash-step", theme: "dark", out: "/tmp/lios-replay" });
// Outside the eval tool `node scripts/window/replay.mjs --plan` prints what would be played (no browser).
//
// Every picture is mock-backed ("mock" in the file name): the page is the real interface, the backend is a stand-in, and the events are real
// recorded ones. Besides the pictures, each run checks what a person can read in the window: the engine's name, a tool's own wire name
// (`mcp__...`), a home folder or a secret-looking string anywhere in the visible text is a problem, returned in `problems`.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const logsDir = join(root, "tests", "replay");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function manifest() {
  return JSON.parse(readFileSync(join(logsDir, "manifest.json"), "utf8")).logs;
}

/** The window events of one log: [{ t, event }]. */
export function events(id) {
  return readFileSync(join(logsDir, `${id}.ui.jsonl`), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

/** The events cut into one segment per prompt (each ends with its `promptResult`), then the tail (a helper's later turn, `closed`). */
export function segments(list, promptCount) {
  const out = [];
  let current = [];
  for (const item of list) {
    current.push(item);
    if (item.event.kind === "promptResult" && out.length < promptCount) { out.push(current); current = []; }
  }
  return { turns: out, tail: current };
}

/** Words that must not be readable anywhere in the window. */
export function problemsIn(text) {
  const problems = [];
  if (/\bomp\b/i.test(text) || /oh-my-pi/i.test(text)) problems.push("the engine's name");
  if (/mcp__/.test(text)) problems.push("a tool's wire name");
  if (/\/Users\/|\/home\/|C:\\Users/.test(text)) problems.push("a home folder");
  if (/sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|Bearer [A-Za-z0-9._-]{12,}/.test(text)) problems.push("a secret-looking string");
  return problems;
}

/**
 * Plays one log in one theme. Returns { id, theme, shots, problems, text } and writes the pictures and the final visible text to `out`.
 * `quiet`: write the pictures without attaching them to the conversation. `maxGapMs`: the longest pause kept between two events (the engine's own start-up and model waits are long; the order and the
 * spacing within a burst are what matter). `speed`: divides every pause.
 */
export async function replayLog(browser, { id, theme = "light", out = "/tmp/lios-replay", port = 1431, maxGapMs = 1200, speed = 1, maxShots = 8, quiet = true, width = 1280, height = 800, scale = 2 }) {
  const entry = manifest().find((l) => l.id === id);
  if (!entry) throw new Error(`no log named ${id} in tests/replay/manifest.json`);
  mkdirSync(out, { recursive: true });
  const { turns, tail } = segments(events(id), entry.prompts.length);
  const tab = await browser.open({ name: `replay-${id}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, app: "chromium", viewport: { width, height, deviceScaleFactor: scale } });
  const shots = [];
  const shot = async (label) => {
    if (shots.length >= maxShots) return;
    const path = join(out, `replay-${entry.group}-${id}-${String(shots.length + 1).padStart(2, "0")}-${label}-${theme}-${width}-mock.png`);
    // `quiet`: the pictures are written without being attached to the conversation (the eval tool attaches every `tab.screenshot`).
    if (quiet) await tab.run(async ({ page }, file) => { await page.screenshot({ path: file }); }, { args: [path] });
    else await tab.screenshot({ path });
    shots.push(path);
  };
  const emit = (message) => tab.evaluate(`window.__mock.emit(${JSON.stringify(message)}); 1`);
  const text = () => tab.evaluate("document.body.innerText");
  await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:260,right:340,leftOpen:true,rightOpen:false})); 1`);
  await tab.reload();
  await tab.waitForText("New chat", { timeout: 15000 });
  await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); 1`);
  await tab.click("button.new-chat");
  await sleep(700);
  // A prompt stays busy until its `promptResult` is played, as in a real turn.
  await tab.evaluate(`window.__release = null; window.__mock.handlers.send_prompt = () => new Promise((r) => { window.__release = () => r({ status: "completed", text: null }); }); 1`);

  const seen = new Set();
  let last = 0;
  let openDialog = null;
  const play = async (list) => {
    for (const { t, event } of list) {
      if (openDialog) { await emit({ kind: "dialogClosed", id: openDialog }); openDialog = null; await sleep(150); }
      const gap = Math.min(Math.max(0, t - last), maxGapMs) / speed;
      if (gap > 0) await sleep(gap);
      last = t;
      if (event.kind === "closed") continue; // the engine ended; nothing a person sees happens
      await emit(event);
      if (event.kind === "promptResult") await tab.evaluate("window.__release && window.__release(); 1");
      const first = (k) => !seen.has(k) && seen.add(k);
      if (event.kind === "dialog") { await sleep(350); await shot("dialog"); openDialog = event.id; }
      else if (event.kind === "thinkingDelta" && first("thinking")) { await sleep(250); await shot("thinking"); }
      else if (event.kind === "toolStart" && first(`tool-${event.name}`)) { await sleep(250); await shot(`step-${event.name}`); }
      else if (event.kind === "plan" && first("plan")) { await sleep(300); await shot("plan"); }
      else if (event.kind === "working" && event.text && first(`working-${event.key}`)) { await sleep(150); await shot(`working-${event.key}`); }
      else if (event.kind === "helpers" && first("helpers")) { await sleep(300); await shot("helpers"); }
    }
  };
  for (let i = 0; i < turns.length; i++) {
    await tab.fill("textarea[aria-label=Message]", entry.prompts[i]);
    await tab.press("Enter", { selector: "textarea[aria-label=Message]" });
    await sleep(250);
    await play(turns[i]);
  }
  await play(tail);
  await sleep(700);
  const final = await text();
  await shot("end");
  // Every step open (Ctrl+O, as in the terminal), so what each view shows inside is looked at too.
  if (await tab.count("[data-testid=step]")) {
    await tab.run(async ({ page }) => { await page.keyboard.down("Control"); await page.keyboard.press("o"); await page.keyboard.up("Control"); });
    await sleep(300);
    maxShots += 1;
    await shot("opened");
    await tab.evaluate(`localStorage.removeItem("lios.expand"); 1`);
  }
  const problems = problemsIn(final);
  writeFileSync(join(out, `replay-${entry.group}-${id}-${theme}-mock.txt`), final);
  await tab.close?.();
  return { id, theme, group: entry.group, shots, problems };
}

/** Every log, both themes. */
export async function replayAll(browser, opts = {}) {
  const results = [];
  for (const { id } of manifest()) for (const theme of ["light", "dark"]) results.push(await replayLog(browser, { ...opts, id, theme }));
  const bad = results.filter((r) => r.problems.length);
  return { results, problems: bad.map((r) => `${r.id} ${r.theme}: ${r.problems.join(", ")}`) };
}

if (process.argv[1] && process.argv[1].endsWith("replay.mjs") && process.argv.includes("--plan")) {
  for (const entry of manifest()) {
    const list = events(entry.id);
    const { turns, tail } = segments(list, entry.prompts.length);
    console.log(`${entry.id} (${entry.group}): ${entry.prompts.length} prompts, ${list.length} events, ${turns.map((t) => t.length).join("+")}+${tail.length} tail, ${Math.round(list.at(-1).t / 1000)} s recorded`);
  }
}
