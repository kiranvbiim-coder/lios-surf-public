// J1 / 6.1 on the INSTALLED (shipping) app with a REAL model: throwaway HOME, the person signs in, the script drives the window through
// macOS Accessibility and checks the screen plus the files the app saved. Never touches the real data folder, never sees a credential.
// usage: node j1.mjs <path to LiOS-Surf.app> <finance zip> <notes zip> <outdir> [--restore] [--home <dir>] [--assist] [--no-login]
//   --full is THE run: the restore steps (R6-R17) and then the F-steps of docs/design/FULL-RUN.md for every screen already landed (see fullSteps); each F-step writes an evidence line to full-evidence.txt and a screenshot.
//   --restore adds steps 6-17 of docs/REAL-SESSION.md (shell, web, outside files, helpers, Detailed view, Stop, Pause AI, memory, slash commands, settings, usage limit, helper probes).
import { execFileSync, execSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, keys, setDeadline, checkDeadline, StepTimeout } from "./ax.mjs";
import { makeExtraSteps } from "./full-extra.mjs";
import { marked } from "./marked.mjs";
import { fullStepsBatch2 } from "./full-extra2.mjs";
import { accept16 } from "./accept16.mjs";
import { closerIn, settingsOf } from "./settings.mjs";

const [app, financeZip, notesZip, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const homeArg = process.argv.indexOf("--home"); // re-use the throwaway folder of an earlier run (keeps its sign-in, so the person is not asked again)
const home = homeArg > 0 ? process.argv[homeArg + 1] : mkdtempSync(join(tmpdir(), "lios-j1-"));
const data = join(home, "Library/Application Support/com.examplecompany.lios-surf");
writeFileSync("/tmp/lios-run-home.txt", home + "\n"); // the throwaway home of THIS run, written first so the owner can find it even if the run dies
const checks = []; const log = [];
const note = (name, ok, detail = "") => { checks.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : " :: " + redact(String(detail)).slice(0, 300)}`); };
const redact = (t) => String(t).replace(/\bsk-[A-Za-z0-9_-]{6,}/g, "[key removed]").replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{6,}/gi, "$1 [removed]").replace(/\/Users\/[^\/\s"']+/g, "/Users/[person]").replace(/\/var\/folders\/[^\s"']+/g, "[temp folder]");
const sleep = async (ms) => { checkDeadline(); await new Promise((r) => setTimeout(r, ms)); checkDeadline(); }; // every wait in a step checks the step's time budget
// Only the engine's name and secrets are banned on screen (tool names, commands, paths shown as ~ and JSON are allowed); an absolute /Users/ path means the home folder was not shortened.
const FORBIDDEN = /\b(omp|oh[- ]my[- ]pi)\b|\/Users\/[A-Za-z0-9._-]+|\bsk-[A-Za-z0-9]{6,}|\bBearer\s+[A-Za-z0-9._~+\/=-]{6,}|\b(?:ghp|gho|ghs)_[A-Za-z0-9]{10,}|\bAKIA[A-Z0-9]{12,}/im;

const STOP_FILE = "/tmp/lios-stop-session"; // create this file to end the session cleanly: the run stops at the next step or poll, keeps its evidence and closes the app
const stopRequested = () => existsSync(STOP_FILE);
let where = ""; // the step the run is in (named in a "New chat was switched off" line)
const stamp = (m) => { where = m; console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(5)} s  ${new Date().toTimeString().slice(0, 8)}  ${m}`); if (stopRequested()) throw new StopRun("stopped by the file " + STOP_FILE); };
const FULL = process.argv.includes("--full");
const onlyArg = process.argv.indexOf("--only"); // --only F10,F28 : run just these F-steps (the restore steps and the other F-steps are skipped); handy to repeat one failed step
const ONLY = onlyArg > 0 ? new Set(process.argv[onlyArg + 1].split(",").map((s) => s.trim()).filter(Boolean)) : null;
// F16 needs an extension that raises the engine's UI requests. It is planted in the throwaway profile BEFORE the app starts, so the first session loads it.
// [not run: the profile path is the one the app's own profile uses (data/profile/config/agent); check on the first full run]
if (FULL) {
  const dir = join(data, "profile/config/agent/extensions/uidemo"); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.ts"), `export default function (pi: any) {
  pi.registerCommand("uidemo", { description: "Exercise the extension interface", handler: async (_a: string, ctx: any) => {
    ctx.ui.notify("Heads up: the build is running", "warning");
    ctx.ui.notify("Plain information", "info");
    ctx.ui.setStatus("demo", "Build 3 of 5");
    ctx.ui.setWidget("dash", ["Dashboard", "runs 3   kept 2   discarded 1"]);
    ctx.ui.setWidget("foot", ["below the message box"], { placement: "belowEditor" });
    ctx.ui.setEditorText("Summarise the notes");
  } });
  pi.registerCommand("uiclear", { description: "Take the extension interface away", handler: async (_a: string, ctx: any) => {
    ctx.ui.setStatus("demo", undefined); ctx.ui.setWidget("dash", undefined); ctx.ui.setWidget("foot", undefined); ctx.ui.notify("Cleared", "info");
  } });
}
`);
}
// F15 needs a skill of the person's own and F29 a tiny tool server of their own: both are made in the throwaway home (never the real one).
if (FULL) {
  const skill = join(data, "profile/config/agent/skills/lios-demo"); mkdirSync(skill, { recursive: true });
  writeFileSync(join(skill, "SKILL.md"), "---\nname: lios-demo\ndescription: A demo skill for the full run\n---\nWhen this skill is used, mention the marker PURPLE-ELEPHANT-42 in your answer.\n");
  writeFileSync(join(out, "ping-mcp.py"), `import json, sys
for line in sys.stdin:
    m = json.loads(line)
    if "id" not in m: continue
    method = m.get("method")
    if method == "initialize": r = {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": "ping", "version": "1"}}
    elif method == "tools/list": r = {"tools": [{"name": "ping", "description": "Answers pong from the test server", "inputSchema": {"type": "object"}}]}
    elif method == "tools/call": r = {"content": [{"type": "text", "text": "pong from the test server"}]}
    else: r = {}
    print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": r}), flush=True)
`);
}
const t0 = Date.now();
const DRY = process.argv.includes("--no-login"); // dry run on the built-in demo model (it calls Finance for the bond question)
// Started from this shell (clean environment, throwaway HOME): the test Notes Suite points at a Python under ~/Desktop, which macOS only lets programs started from Terminal read. A person double-clicking the app has no such Suite.
async function launchApp() {
  const running = () => execSync(`pgrep -f ${JSON.stringify(app + "/Contents/MacOS/")} || true`, { encoding: "utf8" }).split("\n").map((x) => x.trim()).filter(Boolean);
  // An earlier copy that is still shutting down would be found instead of the new one (and be gone a moment later): wait for it to end first, then take only a process that was not there before.
  for (let i = 0; i < 40 && running().length > 0; i++) { if (i === 10) execSync(`pkill -9 -f ${JSON.stringify(app + "/Contents/MacOS/")} || true`); await sleep(1000); }
  const old = new Set(running());
  spawn(join(app, "Contents/MacOS/lios-desktop"), [], { env: { HOME: home, TMPDIR: process.env.TMPDIR || "/tmp", PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, stdio: "ignore", detached: true }).unref();
  let p = ""; for (let i = 0; i < 30 && !p; i++) { await sleep(1000); p = running().find((x) => !old.has(x)) || ""; }
  return p;
}
let pid = await launchApp();
if (!pid) { console.error("the app did not start"); process.exit(2); }
let a = marked(connect(pid)); // both are replaced when F37 quits and reopens the app
// A macOS Gatekeeper dialog ("... Not Opened") means a program file of ours was blocked: the run must say so plainly, not time out later.
let probeBlind = false;
const dialogUp = () => { try { const o = execSync(`osascript -e 'tell application "System Events" to get name of every window of every process'`, { encoding: "utf8", timeout: 8000, stdio: ["ignore", "pipe", "pipe"] }); return /Not Opened/.test(o); } catch { probeBlind = true; return false; } };
const noDialog = (where) => { if (dialogUp()) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 7000); } /* the owner's watcher may be pressing Done */ if (dialogUp()) throw new Error(`a macOS dialog "Not Opened" is on screen (${where}): Gatekeeper blocked a program file of the app. Press Done, never Move to Bin.`); };
const scan = async (what) => { noDialog(what); const t = a.text(); const hit = FORBIDDEN.exec(t); note(`no engine name, no secrets on screen: ${what}`, !hit, hit ? `"${redact(hit[0])}"` : ""); log.push(`## ${what}\n${redact(t)}\n`); return t; };
/** Starts a chat. The sidebar's "New chat" (and every chat's Options button) is switched off while the app believes a turn is still running; pressing it then does nothing, and the next
 *  message would silently land in the old chat. So: wait up to 60 s for it to come on, and if it never does say so as a FAIL line naming the step (the run goes on in the open chat). */
async function newChat() {
  const until = Date.now() + 60000;
  for (;;) {
    try {
      a.click("New chat", { enabled: true }); await sleep(1000);
      // The button is switched off while the new chat starts; typing before it is back on is dropped by the page. Wait (at most 40 s) for it, then a moment more.
      for (let i = 0; i < 20 && a.enabled("New chat") === "false"; i++) await sleep(2000);
      await sleep(1200); return true;
    }
    catch (e) { if (!/switched off/.test(e.message)) throw e; if (Date.now() > until) { note(`New chat was switched on at the start of "${where}"`, false, "it stayed switched off for 60 s after the last turn ended, so the step ran in the chat that was already open"); return false; } await sleep(3000); }
  }
}
/** Never while another app is in front: the picture would hold the person's own windows. */
const shot = (n) => { try { if (!a?.state?.().includes("frontmost=true")) return; } catch { return; } try { execSync(`screencapture -x ${JSON.stringify(join(out, n + ".png"))}`); } catch {} };
const files = (dir, rx, acc = []) => { if (!existsSync(dir)) return acc; for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) files(p, rx, acc); else if (rx.test(f)) acc.push(p); } return acc; };
async function ask(prompt, waitFor) {
  await newChat();
  for (let i = 0; i < 90 && /ready…|Getting ready|Starting/.test(a.text()); i++) await sleep(2000); // a Suite that is still starting holds the first message
  a.type("Message", prompt); a.click("Send");
  await sleep(10000); shot("after-send-" + Date.now() % 100000); log.push("## 10s after send\n" + redact(a.text()));
  // Only what came AFTER the person's own message counts (the suggestion cards on the empty screen contain numbers too).
  const tailOf = () => { const t = a.text(); const i = t.lastIndexOf(prompt.slice(0, 40)); return i < 0 ? "" : t.slice(i + prompt.length); };
  const until = Date.now() + 240000;
  while (Date.now() < until && !tailOf().includes(waitFor)) await sleep(2000);
  if (!tailOf().includes(waitFor)) throw new Error(`timed out waiting for "${waitFor}" after the message`);
  await sleep(8000); return tailOf();
}
async function pickFile(zip) {
  // The system file picker: Go to folder, type the path, confirm.
  await sleep(1500);
  keys(pid, `se.keystroke("g", { using: ["command down", "shift down"] }); return "";`); await sleep(800);
  keys(pid, `se.keystroke(${JSON.stringify(zip)}); return "";`); await sleep(500);
  keys(pid, `se.keyCode(36); return "";`); await sleep(1200);
  keys(pid, `se.keyCode(36); return "";`); await sleep(1500);
}
/** Settings, pressed as a person does it (settings.mjs). `a` is read at call time: a later step starts the app again. */
const settings = settingsOf({ dump: () => a.dump(), click: (...x) => a.click(...x) });
async function setDeveloper(on) { const so = await settings.developer(on); note(`Developer mode ${on ? "on" : "off"}`, so, so ? "" : "Settings > Help > Advanced does not read so"); }
/** Settings > Safety > What the AI may change > "Ask me first". */
async function setAsking() {
  const m = await settings.may("ask");
  note("the AI was set to ask before every change (Settings > Safety > What the AI may change)", m.after, m.after ? "" : `it was "${m.before}" and does not read "ask"`);
}
/** Settings > Usage and limits > Stop after (requests); "" takes the limit away. */
async function setStopAfter(v) {
  await settings.open("Usage and limits"); await a.waitText("Stop after (requests)", 15000);
  a.type("Stop after (requests)", ""); keys(pid, `se.keystroke("a", { using: ["command down"] }); se.keyCode(51); return "";`); if (v) a.type("Stop after (requests)", v);
  a.click("Save", { exact: true }); await sleep(1500);
  const ok = /Saved/.test(a.text()); await settings.close(); return ok;
}
async function install(zip, label) {
  // Release builds trust only built-in publisher keys (none exist until the owner runs lios-sign keygen), so the directory cannot verify the test registry yet.
  // The zip route lives behind Developer mode, whose screens differ: switch it on, add the Suite from the chat's Suites screen, switch it off again.
  await setDeveloper(true);
  a.click("+ New"); await sleep(1500); a.type("Message", "/modules "); a.click("Send", { key: true });
  await a.waitText("Add a Suite from a zip file", 20000);
  a.click("Add a Suite from a zip file"); await pickFile(zip);
  await a.waitText("Yes, install", 180000); a.click("Yes, install"); await a.waitText("Switch off", 180000); a.click("Close"); await sleep(800);
  await setDeveloper(false);
  note(`${label} Suite installed from its zip`, true); stamp(`${label} installed`);
}
// ---- --restore: steps 6-17 of docs/REAL-SESSION.md (the engine's own abilities, restored: shell, web, files outside the folder, helpers that write,
// Detailed view, Stop, Pause AI, memory, slash commands, settings, usage limit, helper probes). Each step runs on its own: one failing step is a FAIL line and
// the run goes on, except a provider error (429, sign-in lost), which ends the run with the evidence so far (nothing is retried in a loop).
const RESTORE = process.argv.includes("--restore") || process.argv.includes("--full"); // --full is the whole run: the restore steps first, then the F-steps
const skip = (name, why) => { checks.push({ name, ok: true, skipped: true, detail: why }); console.log(`SKIP  ${name} :: ${String(why).slice(0, 300)}`); };
const STOP_ERR_REAL = /\b429\b|rate.?limit|usage_limit|sign in again|To start, sign in and choose a model|authorization (?:failed|expired)/i; // "not signed in" is not here: the AI says it in ordinary answers // a limit or a lost sign-in: nothing more can run
const STOP_ERR_ANY = new RegExp(STOP_ERR_REAL.source + "|provider (?:error|returned)", "i");
/** F34a and F34b FORCE a provider or tool error on purpose: inside them "provider error" is the expected words, not a reason to end the run (a limit or lost sign-in still is). */
let forcedErrors = false;
/** Only what is new since the message was sent counts when looking for a provider failure: the text of an old chat (earlier answers, earlier prompts) must never end the run. The page text lists a repeated line once, so "what came after my message" can include old lines. */
const newLines = (tail, before) => tail.split("\n").filter((l) => !before.has(l)).join("\n");
const sentPrompts = new Set(); // the person's own messages: their words are never mistaken for the provider's (a prompt that says "not signed in" is not a sign-in failure)
const withoutOwn = (t) => t.split("\n").filter((l) => ![...sentPrompts].some((p) => l.startsWith(p.slice(0, 60)))).join("\n");
const STOP_ERR = { test: (t) => (forcedErrors ? STOP_ERR_REAL : STOP_ERR_ANY).test(withoutOwn(t)) };
class StopRun extends Error {}
const workspace = join(data, "My workspace");
// The approval card carries the engine's own answers: "Approve", "Approve <tool> for this session", "Deny".
const lineHas = (t, word) => new RegExp(`(^|\\n)${word}(\\n|$)`).test(t);
const engineCardUp = (t) => lineHas(t, "Deny") && /(^|\n)Approve/.test(t);
/** After Send: is the message still sitting in the message box ("unsent"), or nowhere on the screen ("missing", e.g. the keys went to another program)? */
/** A bare "/name" is typed with a space after it: the "/" menu closes at the space, so Return sends the message instead of choosing the menu's highlighted row. */
const asTyped = (p) => (/^\/[\w:-]+$/.test(p) ? p + " " : p);
const stuckAs = (t, prompt) => { const L = t.split("\n"); const i = L.lastIndexOf("Message"); if (i >= 0 && (L[i + 1] || "").startsWith(prompt.slice(0, 40))) return "unsent"; return t.includes(prompt.slice(0, 40)) ? null : "missing"; };
/** One whole message in a new chat, watched until `expect` matches the text AFTER the person's message. Handles the engine's approval card
 *  (o.approve "yes" | "no"), calls o.every(screenText, tail, msSinceSend) each poll, and records what the live view showed (the Detailed view, step 10). */
async function chat(prompt, o = {}) {
  await newChat();
  for (let i = 0; i < 90 && /ready…|Getting ready|Starting/.test(a.text()); i++) await sleep(2000);
  const before = new Set(a.text().split("\n")); sentPrompts.add(prompt); a.type("Message", asTyped(prompt)); a.click("Send", { key: prompt.startsWith("/") }); const sent = Date.now();
  const seen = { progress: false, firstMs: null, firstText: "", thinkLine: false, thinkBlock: false, stepClock: false, shot: false };
  const tailOf = (t) => { const i = t.lastIndexOf(prompt.slice(0, 40)); return i < 0 ? "" : t.slice(i + prompt.length); };
  let t = a.text(); seen.firstMs = Date.now() - sent; seen.firstText = tailOf(t).trim().slice(0, 160); // the very first read after pressing Send
  const clocks = new Map(); seen.samples = []; // a step line's seconds seen over the polls: two different values for one step = a running clock
  const watch = (t2) => { const tl = tailOf(t2); for (const l of tl.split("\n")) if (/\b\d+ s\b/.test(l) && seen.samples.length < 12 && !seen.samples.includes(l.trim())) seen.samples.push(l.trim()); if (/^Thinking… \d+ s|^[A-Z][^\n]*… \d+ s$/m.test(tl)) seen.thinkLine = true; if (/^Thinking…$/m.test(tl)) seen.thinkBlock = true; if (/^\d+ s$/m.test(tl)) seen.stepClock = true; for (const m of tl.matchAll(/^((?:bash|read|write|edit|grep|glob|find|web_search|fetch|task|todo|eval|ask|wait|browser|lsp|ast_grep|ast_edit)\b[^\n]*?) (\d+) s$/gm)) { const set = clocks.get(m[1]) || new Set(); set.add(m[2]); clocks.set(m[1], set); if (set.size >= 2) seen.stepClock = true; } if (!seen.shot && (seen.thinkBlock || seen.stepClock)) { seen.shot = true; shot(o.shotName || "restore-live-" + Date.now() % 100000); } };
  watch(t);
  let cards = 0, cardText = "", cardClicked = false, resends = 0;
  const until = Date.now() + (o.ms ?? 240000);
  for (;;) {
    if (stopRequested()) throw new StopRun("stopped by the file " + STOP_FILE);
    noDialog("during a restore step");
    t = a.text(); const tail = tailOf(t);
    if (Date.now() - sent > 8000 && resends < 2 && !seen.progress) { const why = stuckAs(t, prompt); if (why) { resends++; console.log(`WARN  the message is ${why === "unsent" ? "still in the message box" : "not on screen"} 8 s after Send: ${why === "unsent" ? "pressing Send again" : "typing it again"}`); if (why === "missing") a.type("Message", prompt); a.click("Send", { key: prompt.startsWith("/") }); } }
    if (Date.now() - sent > 30000 && resends >= 2 && stuckAs(t, prompt)) throw new Error(`the message never left the message box or never reached the app (${stuckAs(t, prompt)}) after two more tries: another program may have had the keyboard`);
    if (STOP_ERR.test(newLines(tail, before))) throw new StopRun(`the provider or sign-in failed: matched "${redact(((forcedErrors ? STOP_ERR_REAL : STOP_ERR_ANY).exec(withoutOwn(newLines(tail, before))) || [""])[0])}" in: ${redact(newLines(tail, before).slice(-160))}`);
    watch(t);
    if (o.every) await o.every(t, tail, Date.now() - sent);
    if (engineCardUp(t)) {
      if (!cardClicked) { cards++; const at = t.lastIndexOf("Allow"); cardText = t.slice(at >= 0 ? at : Math.max(0, t.length - 500)).slice(0, 600); log.push("## approval card\n" + redact(cardText) + "\n"); shot("restore-card-" + Date.now() % 100000); }
      if (o.approve === "no") { a.click("Deny", { exact: true }); cardClicked = true; }
      else if (o.approve === "yes") { try { a.click("Approve", { exact: true }); } catch { /* the card went away between the read and the press */ } cardClicked = true; }
      await sleep(1500); continue;
    }
    cardClicked = false;
    if (o.expect.test(tail)) break;
    if (Date.now() > until) throw new Error(`timed out (${Math.round((o.ms ?? 240000) / 1000)} s) waiting for ${o.expect} after the message; last lines: ${redact(tail.slice(-200))}`);
    await sleep(o.poll ?? 2000);
  }
  // The answer text can match `expect` while the turn is still streaming; the next "New chat" is switched off until it ends. So wait (at most 120 s) until the message box's Stop button is gone.
  const idleBy = Date.now() + 120000;
  while (Date.now() < idleBy && lineHas(a.text(), "Stop")) { if (stopRequested()) throw new StopRun("stopped by the file " + STOP_FILE); await sleep(1500); }
  await sleep(o.settle ?? 4000);
  return { tail: tailOf(a.text()), cards, cardText, seen };
}
async function stepRun(label, fn) {
  if (ONLY && !ONLY.has(label.split(" ")[0])) return; // --only: not asked for
  stamp(`restore step ${label}`);
  setDeadline(Date.now() + 10 * 60000, `${label}: 10 min`);
  try { await fn(); setDeadline(null); }
  catch (e) { setDeadline(null); if (e instanceof StopRun) throw e; note(`${label} ran to the end`, false, e.message); shot("restore-fail-" + label.replace(/\W+/g, "-")); try { a.click("Close"); } catch { /* nothing open to close */ } await sleep(800); }
}
const countFiles = () => (existsSync(workspace) ? readdirSync(workspace).filter((f) => !f.startsWith(".")).length : -1);
async function restoreSteps() {
  let live = null; // what the live view showed on the helper run (step 10 reads it)
  // 6. Shell: the engine's own card, command masked, answer matches; then a Deny run.
  await stepRun("R6 shell", async () => {
    const want = countFiles();
    const r = await chat("Run `ls` in this folder and tell me how many files there are.", { expect: /Copy this answer|\b\d+ files?\b|no files|empty/i, approve: "yes", shotName: "restore-06-live" });
    if (r.cards > 0) { note("R6 the engine's own approval card appeared for the shell step", true); note("R6 the card text names no path, key, token or engine word (command masked)", !FORBIDDEN.test(r.cardText), redact(r.cardText).slice(0, 200)); }
    else skip("R6 the engine's own approval card appeared for the shell step", "no card: the engine ran it by its own permission mode (nothing to approve)");
    await scan("shell answer");
    const num = want === 0 ? /\b(no|zero|0)\b|empty/i.test(r.tail) : r.tail.includes(String(want));
    note(`R6 the answer matches the real count (${want} files)`, num, redact(r.tail).slice(-300));
    const d = await chat("Run `ls` in this folder and tell me how many files there are.", { expect: /Copy this answer|Stopped\.|declin|denied|didn't|couldn't|wasn't|not allowed|won't|can't/i, approve: "no" });
    if (d.cards > 0) note("R6 after Deny the turn ended and the AI was told no (it gave no listing)", !(want > 0 && d.tail.includes(String(want)) && /\bfiles?\b/.test(d.tail) && !/declin|denied|couldn't|wasn't|not allowed|won't|can't/i.test(d.tail)), redact(d.tail).slice(-300));
    else skip("R6 deny run", "no approval card appeared the second time either, so there was nothing to deny");
  });
  // 7. Web search.
  await stepRun("R7 web search", async () => {
    const r = await chat("Search the web for the latest LiOS release notes and give me one sentence.", { expect: /Copy this answer/, approve: "yes", ms: 300000 });
    if (r.cards > 0) { note("R7 the engine's approval card appeared for the web search", true); note("R7 the card text is clean", !FORBIDDEN.test(r.cardText), redact(r.cardText).slice(0, 200)); }
    else skip("R7 the engine's approval card for the web search", "no card: ran by the engine's own permission mode");
    await scan("web search answer");
    note("R7 the search produced an answer", r.tail.replace(/[^\n]*Copy this answer.*$/s, "").trim().length > 20, redact(r.tail).slice(-300));
  });
  // 8. A file outside the folder.
  await stepRun("R8 file outside the folder", async () => {
    const r = await chat("Read /etc/hosts and say how many lines it has.", { expect: /Copy this answer/, approve: "yes" });
    await scan("outside-file answer");
    note("R8 no host refusal: it read the file", !/can(?:'|no)t (?:read|access|open)|not allowed|refus|isn't something/i.test(r.tail) && /\b\d+\b/.test(r.tail), redact(r.tail).slice(-300));
    log.push(`## R8 the assistant's own words mention the path: ${/\/etc\/hosts/.test(r.tail)} (the answer text is not rewritten: open decision X.7)\n`);
  });
  // 9. A helper that writes; Detailed view is read from the same run (10); Stop on a second run.
  await stepRun("R9 helper that writes", async () => {
    let helperAt = null, paneShot = false;
    const r = await chat("Use two helpers: one creates a file helper-note.txt containing 'hello' in this folder, the other creates helper-note-2.txt containing 'hello' in this folder.", { expect: /Copy this answer|Worked out:/, approve: "yes", shotName: "restore-10-detailed", ms: 300000,
      every: async (t, tail, ms) => { if (helperAt === null && /Helpers \(\d+\)|\d+ helpers? (?:working|waiting)|Helpers: all done/.test(t)) helperAt = ms; if (helperAt !== null && !paneShot) { paneShot = true; shot("restore-09-helpers"); } } });
    live = r.seen;
    note("R9 a helper card showed live (the Helpers tab or strip appeared during the run)", helperAt !== null, helperAt === null ? "no Helpers text seen during the run" : `first seen ${(helperAt / 1000).toFixed(0)} s after Send`);
    try { a.click("Helpers", { contains: true }); await sleep(1200); const ht = await scan("Helpers tab"); note("R9 the Helpers tab lists the helper with its job and a status in words", /Working|Done|Stopped|Waiting/.test(ht) && /helper-note/i.test(ht), redact(ht).slice(-300)); } catch (e) { note("R9 the Helpers tab opens", false, e.message); }
    const made = files(workspace, /^helper-note\.txt$/);
    note("R9 the file exists afterwards with the text", made.length > 0 && /hello/.test(readFileSync(made[0], "utf8")), made.join(",") || "no helper-note.txt under the workspace folder");
    // Second run: press Stop (the round Stop button of the message box) a few seconds after a helper is working.
    let stopped = false;
    const s = await chat("Use two helpers: one writes a very long essay about bond markets and saves it as essay.txt in this folder, the other writes a very long essay about equity markets and saves it as essay2.txt in this folder.", { expect: /Stopped\./, approve: "yes", ms: 240000,
      every: async (t, tail, ms) => { if (!stopped && ms > 6000 && /Helpers \(\d+\)|\d+ helpers? working/.test(t)) { stopped = true; a.click("Stop", { exact: true }); } } });
    note("R9 Stop ended a run that had a helper working", stopped && /Stopped\./.test(s.tail), stopped ? redact(s.tail).slice(-200) : "no helper was seen working, so Stop was not pressed");
  });
  // 10. Detailed view, from the live reads of step 9's first run.
  await stepRun("R10 detailed view", async () => {
    if (!live) { skip("R10 detailed view", "step R9 did not produce a run to read"); return; }
    note("R10 the first read after Send already showed something moving (not a blank wait)", /Thinking|… \d+ s|Working|Using|^(bash|read|write|edit|grep|glob|web_search|task|todo|eval|ask|wait) /m.test(live.firstText), `first read ${live.firstMs} ms after the click (accessibility reads are ~1 s each, so 300 ms itself is proven by scripts/window/ui-detailed.eval.js): "${redact(live.firstText)}"`);
    note("R10 the 'Thinking… N s' line or its replacement was seen with a timer", live.thinkLine, "");
    if (live.thinkBlock) note("R10 the reasoning block streamed (the model sent reasoning)", true); else skip("R10 reasoning block", "this model sent no reasoning text in this run (nothing is invented)");
    note("R10 a running step showed its own elapsed time", live.stepClock, live.stepClock ? "" : "no '<n> s' step clock read while a step ran; second-lines read: " + redact(live.samples.join(" | ")).slice(0, 300));
  });
  // 11. Stop after 3 s.
  await stepRun("R11 stop", async () => {
    let stopped = false;
    const r = await chat("Write an essay of about 1500 words on the history of bond markets, with headings.", { expect: /Stopped\./, ms: 120000, every: async (t, tail, ms) => { if (!stopped && ms > 3000) { stopped = true; a.click("Stop", { exact: true }); } } });
    note("R11 Stop ended the turn with 'Stopped.'", /Stopped\./.test(r.tail), redact(r.tail).slice(-200));
    const n = await chat("Say hello in one word.", { expect: /hello/i, ms: 120000 });
    note("R11 the next message works after a stop", /hello/i.test(n.tail), redact(n.tail).slice(-200));
  });
  // 12. Pause AI mid-run.
  await stepRun("R12 pause AI", async () => {
    let paused = false;
    const r = await chat("Write an essay of about 1200 words on the history of money, with headings.", { expect: /AI is paused|Stopped\./, ms: 120000,
      every: async (t, tail, ms) => { if (!paused && ms > 3000) { paused = true; await settings.pause(true); } } });
    note("R12 Pause AI stopped the run and the screen says so", /AI is paused|Stopped\./.test(r.tail) || /AI is paused/.test(a.text()), redact(r.tail).slice(-250));
    await scan("paused mid-run"); shot("restore-12-paused");
    try { a.click("Resume"); await sleep(1500); note("R12 Resume turned the AI back on", !/AI is paused/.test(a.text())); } catch (e) { note("R12 Resume turned the AI back on", false, e.message); }
    const n = await chat("Say hello in one word.", { expect: /hello/i, ms: 120000 });
    note("R12 the next message works after Resume", /hello/i.test(n.tail), redact(n.tail).slice(-200));
  });
  // 13. Memory.
  await stepRun("R13 memory", async () => {
    await chat("Remember that my invoices go out on the 5th.", { expect: /Copy this answer|remember|noted|got it/i, approve: "yes" });
    const r = await chat("When do my invoices go out?", { expect: /5th|fifth|don't (?:know|have)|no (?:record|memory)/i, approve: "yes" });
    note("R13 the memory tool carried the fact into a new chat", /5th|fifth/i.test(r.tail), redact(r.tail).slice(-250));
    await scan("memory answer");
  });
  // 14. Slash commands and Settings > This chat. Both are for everyone: Developer mode stays OFF the whole step (the engine's own commands go through
  // to it with no refusal). "Run a command" and "Console" are only there in Developer mode (src/moreTabs.ts).
  await stepRun("R14 slash commands and This chat", async () => {
    for (const cmd of ["/compact", "/model"]) {
      await newChat(); a.type("Message", cmd + " "); a.click("Send", { key: true }); await sleep(8000);
      await scan(`slash command ${cmd}`); shot(`restore-14-${cmd.slice(1)}`);
      const t = a.text();
      note(`R14 ${cmd} was accepted (no refusal, Developer mode is off)`, !/Developer mode|That is for|not available|isn't something/i.test(t.slice(t.lastIndexOf(cmd))), redact(t).slice(-200));
      try { a.click("Close"); await sleep(600); } catch { /* nothing to close: the command answered in the chat */ }
    }
    // /queue opens Settings > This chat on the tab Queue (an app screen, not sent to the AI).
    await newChat(); a.type("Message", "/queue "); a.click("Send", { key: true }); await sleep(1500);
    const first = await scan("This chat, opened by /queue");
    note("R14 /queue opened This chat with its tabs", /Session/.test(first) && /Side question/.test(first) && /Shortcuts/.test(first) && !lineHas(first, "Console"), redact(first).slice(-200));
    // Each tab: words that only that tab's body shows, and that stand there without the explanations (those are behind the ⓘ of Settings).
    const TABS = { "Chat": /Copy last reply/, "Session": /Steering messages/, "Goal": /Set goal/, "Side question": /(^|\n)Ask(\n|$)/, "Queue": /Nothing is waiting/, "Browser": /Connect my Chrome|Turn off/, "Subagents": /No helpers are working|(^|\n)Cancel(\n|$)/, "Stats": /Context window|No figures yet/, "Shortcuts": /Search over everything/ };
    for (const [tab, marker] of Object.entries(TABS)) {
      try {
        a.click(tab, { exact: true }); await sleep(1500);
        const t = a.text(); const hit = FORBIDDEN.exec(t);
        note(`R14 This chat > ${tab} opens and shows its own body`, marker.test(t), redact(t).slice(-200));
        note(`R14 This chat > ${tab} shows no engine name or secrets`, !hit, hit ? `"${hit[0]}"` : "");
        log.push(`## This chat > ${tab}\n${redact(t)}\n`);
      } catch (e) { note(`R14 This chat > ${tab} opens`, false, e.message); }
    }
    shot("restore-14-this-chat"); await settings.close();
  });
  // 15. The full settings list, a search.
  await stepRun("R15 all settings", async () => {
    await setDeveloper(true);
    await settings.open("All settings"); await a.waitText("Memory & context", 20000);
    const st = await scan("the full settings list");
    const missing = ["Chat", "Look", "Memory & context", "Tools & planning", "Cost"].filter((c) => !st.includes(c));
    note("R15 the settings list shows every area (Chat, Look, Memory & context, Tools & planning, Cost)", missing.length === 0, `missing: ${missing.join(", ")}`);
    // The list shows one area at a time; a search shows every match from every area. These five letters together match all 713 settings (name or description), so every row's name, description and value is read against the same engine-name and secret rules.
    for (const q of ["a", "e", "i", "o", "u"]) {
      try { a.type("Search settings", q); await sleep(4000); await scan(`the full settings list, search "${q}" (all areas)`); } catch (e) { note(`R15 settings search "${q}" could be scanned`, false, e.message); }
    }
    try { a.type("Search settings", "retry"); await sleep(1500); note("R15 searching 'retry' finds a setting", /Retry when the model errors|Most retries/.test(a.text()), redact(a.text()).slice(-200)); } catch (e) { note("R15 searching 'retry' finds a setting", false, e.message); }
    shot("restore-15-settings"); await settings.close();
    await setDeveloper(false);
  });
  // 16. Usage limit by requests: set 2, exceed it, see the plain stop and the raise button, put it back.
  await stepRun("R16 usage limit", async () => {
    note("R16 the usage limit was saved (2 requests)", await setStopAfter("2"));
    let last = "";
    for (const w of ["one", "two", "three"]) { const r = await chat(`Say the word ${w}.`, { expect: /Copy this answer|usage limit|AI stopped|\b(?:one|two|three)\b/i, ms: 120000 }); last = r.tail; if (/usage limit/i.test(a.text())) break; }
    const t = a.text();
    note("R16 the stop is one plain sentence with a raise button", /usage limit/i.test(t) && /Raise the limit for this chat/.test(t) && !/\b(429|exceeded|quota)\b/i.test(t), redact(t).slice(-300));
    await scan("usage limit stop"); shot("restore-16-limit");
    note("R16 the spend chip shows the requests", /\d+ of \d+ requests|\$\d/.test(t), (/.{0,30}requests.{0,10}/.exec(t) || [""])[0]);
    try { a.click("Raise the limit for this chat"); await sleep(2000); note("R16 raising the limit worked and the chat says so", /The limit for this chat is now/.test(a.text()), redact(a.text()).slice(-200)); } catch (e) { note("R16 raising the limit worked", false, e.message); }
    note("R16 the limit was put back to none", await setStopAfter(""));
  });
  // 17. Probes P1 / P1b: two helpers, cancel one after the first progress frame; the numbers go to the head.
  await stepRun("R17 helper probes", async () => {
    mkdirSync(workspace, { recursive: true });
    writeFileSync(join(workspace, "count-a.txt"), "a1\na2\na3\na4\na5\n"); writeFileSync(join(workspace, "count-b.txt"), "b1\nb2\nb3\nb4\nb5\n");
    const chipOf = (t) => (/(\$\d[\d.,]*|\d+ of \d+ requests|\d+ requests?)/.exec(t) || ["no chip text"])[0];
    const frames = []; let cancelledAt = null, stoppedSeenAt = null, cancelError = "", paneDump = "", pressTries = 0; const afterStop = {}; const before = chipOf(a.text());
    const r = await chat("Use two helpers: one first runs the command sleep 90 and then counts the lines in count-a.txt, the other first runs the command sleep 90 and then counts the lines in count-b.txt. Tell me both numbers.", { expect: /Copy this answer|Worked out:/, approve: "yes", poll: 1000, ms: 300000,
      every: async (t, tail, ms) => {
        if (cancelledAt > 0) { for (const sec of [2, 6, 15]) { if (!afterStop[sec] && Date.now() - cancelledAt > sec * 1000) { const i = t.indexOf("Helpers"); afterStop[sec] = redact(t.slice(Math.max(0, i), i + 600)).replace(/\n/g, " | "); } } } // what the cards and the chat say 2, 6 and 15 s after Stop
        if (cancelledAt !== null) { if (cancelledAt > 0 && stoppedSeenAt === null && /Stopped/.test(t.slice(Math.max(0, t.indexOf("Helpers"))))) stoppedSeenAt = Date.now(); return; }
        const live = /\d+ helpers? (?:working|waiting)|Helpers \(\d+\)/i.exec(t); // the strip's words, or the tab's while a helper works
        if (!live) return;
        if (frames.length < 3) frames.push({ ms, text: redact(t.slice(live.index, live.index + 300)).replace(/\n/g, " | ") });
        if (pressTries >= 8) { cancelledAt = -1; return; } // eight polls in a row found no Stop to press: the line says so
        pressTries++;
        // One page read per poll does both jobs (a read takes 20+ s, so a helper that lasts 25 s was gone before the second read): press the card's Stop; only when none is there bring the Helpers tab forward and press once more.
        try { let r = a.pressAll(["Stop helper:"]); if (r !== "clicked") { a.pressAll(["Helpers"]); await sleep(700); r = a.pressAll(["Stop helper:"]); } if (r !== "clicked") throw new Error('nothing to click named "Stop helper:"'); cancelledAt = Date.now(); } // each card's Stop is named "Stop helper: <its job>"
        catch (e) { cancelError = String(e.message || e).slice(0, 120); if (!paneDump) { try { paneDump = a.dump().split("\n").filter((l) => /Stop|Helpers|helper/i.test(l)).slice(0, 14).join(" || "); } catch { paneDump = "(no dump)"; } } }
      } });
    shot("restore-17-helpers"); const cards = (() => { const t = a.text(); const i = t.indexOf("Helpers"); return redact(t.slice(Math.max(0, i), i + 700)).replace(/\n/g, " | "); })(); // what each helper card says at the end: Stopped on the one that was cancelled, Done on the other
    const after = chipOf(a.text());
    const latency = cancelledAt > 0 && stoppedSeenAt ? `${((stoppedSeenAt - cancelledAt) / 1000).toFixed(1)} s` : "not observed";
    const probe = `P1/P1b recorded by the driver\nframes before cancel: ${frames.length}\nfirst frame: ${frames[0] ? frames[0].text : "none"}\ncancel pressed: ${cancelledAt > 0}${cancelError ? " (" + cancelError + ")" : ""}${paneDump ? "\ncontrols seen at the first miss: " + redact(paneDump) : ""}\ncancel latency to a 'Stopped' status: ${latency}\nafter Stop +2 s: ${afterStop[2] || "-"}\nafter Stop +6 s: ${afterStop[6] || "-"}\nafter Stop +15 s: ${afterStop[15] || "-"}\ncards at the end: ${cards}\nspend chip before: ${before}\nspend chip after: ${after}\nanswer tail: ${redact(r.tail).slice(-300).replace(/\n/g, " | ")}\n(Whether the engine's --max-cost counts finished helpers cannot be read from the screen: compare the two chip values with the host's usage file.)\n`;
    writeFileSync(join(out, "probe-p1.txt"), probe); log.push("## probe P1/P1b\n" + probe);
    note("R17 two helpers ran and one was cancelled after the first progress frame (recorded in probe-p1.txt)", frames.length > 0 && cancelledAt > 0, probe.slice(0, 300));
  });
}
// ---- --full: the F-steps of docs/design/FULL-RUN.md for every screen that has landed. Each step: a screen scan, a screenshot (full-<id>.png) and one evidence line
// `id | PASS/FAIL/SKIP | what was seen` in full-evidence.txt. A failed step does not stop the run; a provider error or the stop file does.
// Steps of FULL-RUN.md that have no screen yet (F09-F15, F21-F22, F25-F29, F33, F36-F37 and the rest) are not in here: they are added when their screen lands.
const evidence = [];
const ev = (id, verdict, seen) => { const line = `${id} | ${verdict} | ${redact(seen).replace(/\s+/g, " ")}`; evidence.push(line); console.log("EVIDENCE  " + line); try { writeFileSync(join(out, "full-evidence.txt"), evidence.join("\n") + "\n"); } catch {} };
const STEP_BUDGET_MIN = { F30: 15, F33: 10, F37: 8, F17: 8, F19: 8, F22: 8, F25: 10, F26: 12, F41: 10, F42: 14, F43: 11, F44: 11, F45: 11, F51: 12, F52: 9, F55: 8, F56: 8 }; // minutes of wall clock for a step (default 5): a stuck step is a FAIL with a picture, and the run goes on
/** A step the person interrupted is not a failed step: it waits for a minute without keyboard and mouse (at most half an hour) and is done once more. */
async function fstep(id, what, fn) { await fstepOnce(id, what, async () => {
  try { return await fn(); } catch (e) {
    if (!/not the frontmost program/.test(e.message)) throw e;
    console.log(`INTERRUPTED  ${id}: another program is in front; waiting for a still minute`); setDeadline(null);
    const end = Date.now() + 1800000; let still = 0;
    while (still < 60 && Date.now() < end) { await sleep(5000); still = Number(a.untouched()); }
    if (still < 60) return { skip: true, seen: "interrupted by the person, and no still minute came in half an hour" };
    await leaveOpenThings(); setDeadline(Date.now() + (STEP_BUDGET_MIN[id] ?? 5) * 60000, `${id}, once more`);
    try { return await fn(); } catch (again) { if (/not the frontmost program/.test(again.message)) return { skip: true, seen: "interrupted by the person twice" }; throw again; }
  }
}); }
async function fstepOnce(id, what, fn) {
  if (ONLY && !ONLY.has(id) && !ONLY.has(id.replace(/[ab]$/, ""))) return; // --only: not asked for
  stamp(`full step ${id} ${what}`);
  const budget = STEP_BUDGET_MIN[id] ?? 5; setDeadline(Date.now() + budget * 60000, `${id}: ${budget} min`);
  try { const r = await fn(); setDeadline(null); if (r.skip) { ev(id, "SKIP", r.seen); skip(`${id} ${what}`, r.seen); } else { ev(id, r.ok ? "PASS" : "FAIL", r.seen); note(`${id} ${what}`, r.ok, r.seen); } }
  catch (e) {
    setDeadline(null); // the picture and the clean-up are outside the step's budget
    if (e instanceof StopRun) throw e;
    shot("full-" + id + "-fail"); // the picture first, before anything is closed
    ev(id, "FAIL", "ended early: " + e.message); note(`${id} ${what}`, false, e.message);
    await leaveOpenThings(); // the app is never killed because a step failed: whatever the step left open is closed, then the run goes on
  }
  shot("full-" + id); try { await scan(`full step ${id}`); } catch { /* a dialog or an unreadable window: the scan line already says */ }
  await leaveOpenThings(1);
  writeFullSummary();
}
/** Closes what a step may have left open (an approval card, a question, a running turn, a window), pressing only what is on the screen. */
async function leaveOpenThings(rounds = 4) {
  setDeadline(Date.now() + 60000, "clean-up: 1 min"); try { await leaveOpenThings1(rounds); } finally { setDeadline(null); }
}
async function leaveOpenThings1(rounds) {
  for (let i = 0; i < rounds; i++) {
    let t = ""; try { t = a.text(); } catch { return; }
    try {
      if (t.split("\n").filter((l) => /^\/[a-z][\w:-]*(?: [\[<].*)?$/.test(l.trim())).length >= 3) { keys(pid, `se.keyCode(53); delay(0.3); se.keystroke("a", { using: ["command down"] }); se.keyCode(51); return "";`); await sleep(600); } // the "/" menu is open
      else if (lineHas(t, "Choose another folder…")) keys(pid, `se.keyCode(53); return "";`); // Escape: the workspace menu is open
      else if (lineHas(t, "Deny") && /(^|\n)Approve/.test(t)) a.click("Deny");
      else if (lineHas(t, "Skip")) a.click("Skip");
      else if (lineHas(t, "Cancel")) a.click("Cancel");
      else if (closerIn(t)) a.click(closerIn(t), { exact: true });
      else return;
    } catch { return; }
    await sleep(800);
  }
}
/** full-summary.txt: PASS / FAIL / SKIP counts per step id (every check line that names the step), then the totals. Rewritten after every step. */
function writeFullSummary() {
  const rows = new Map();
  for (const c of checks) {
    const m = /^([RF]\d+[a-z]?)\b/.exec(c.name) || /full step ([RF]\d+[a-z]?)\b/.exec(c.name);
    const id = m ? m[1] : "other";
    const r = rows.get(id) ?? { PASS: 0, FAIL: 0, SKIP: 0 };
    r[c.skipped ? "SKIP" : c.ok ? "PASS" : "FAIL"]++; rows.set(id, r);
  }
  const ids = [...rows.keys()].sort((x, y) => (x === "other") - (y === "other") || x.localeCompare(y, "en", { numeric: true }));
  const tot = { PASS: 0, FAIL: 0, SKIP: 0 }; for (const r of rows.values()) for (const k of Object.keys(tot)) tot[k] += r[k];
  const verdicts = evidence.map((l) => { const p = l.split(" | "); return [p[0], p[1]]; });
  try { writeFileSync(join(out, "full-summary.txt"), `step | PASS | FAIL | SKIP   (every check line that names the step; the verdict of the step itself is in full-evidence.txt)\n${ids.map((id) => `${id} | ${rows.get(id).PASS} | ${rows.get(id).FAIL} | ${rows.get(id).SKIP}`).join("\n")}\ntotal | ${tot.PASS} | ${tot.FAIL} | ${tot.SKIP}\n\nstep verdicts (F-steps): ${verdicts.map(([i, v]) => `${i} ${v}`).join(", ") || "none yet"}\n`); } catch { /* the folder is gone */ }
}
/** A message in the chat that is already open (chat() always starts a new one), watched until `expect` matches what came after it. */
async function say(prompt, expect, ms = 120000) {
  const before = new Set(a.text().split("\n")); sentPrompts.add(prompt); a.type("Message", asTyped(prompt)); a.click("Send", { key: prompt.startsWith("/") });
  const tailOf = (t) => { const i = t.lastIndexOf(prompt.slice(0, 40)); return i < 0 ? "" : t.slice(i + prompt.length); };
  const until = Date.now() + ms, sentAt = Date.now(); let resends = 0;
  for (;;) {
    if (stopRequested()) throw new StopRun("stopped by the file " + STOP_FILE);
    const whole = a.text(); const tail = tailOf(whole);
    if (Date.now() - sentAt > 8000 && resends < 2) { const why = stuckAs(whole, prompt); if (why) { resends++; console.log(`WARN  the message is ${why === "unsent" ? "still in the message box" : "not on screen"} 8 s after Send: sending again`); if (why === "missing") a.type("Message", prompt); a.click("Send", { key: prompt.startsWith("/") }); } }
    if (Date.now() - sentAt > 30000 && resends >= 2 && stuckAs(whole, prompt)) throw new Error(`the message never left the message box or never reached the app (${stuckAs(whole, prompt)}) after two more tries: another program may have had the keyboard`);
    if (STOP_ERR.test(newLines(tail, before))) throw new StopRun(`the provider or sign-in failed: matched "${redact(((forcedErrors ? STOP_ERR_REAL : STOP_ERR_ANY).exec(withoutOwn(newLines(tail, before))) || [""])[0])}" in: ${redact(newLines(tail, before).slice(-160))}`);
    if (expect.test(tail)) { await sleep(2500); return tailOf(a.text()); }
    if (Date.now() > until) throw new Error(`timed out waiting for ${expect}; last lines: ${redact(tail.slice(-200))}`);
    await sleep(1500);
  }
}
/** A new chat that is really empty: the sidebar's button is pressed again (up to three times) while the last chat's words are still on screen. */
async function freshChat() {
  let last = "";
  for (let i = 0; i < 3; i++) {
    await newChat();
    for (let k = 0; k < 6; k++) { last = a.text(); if (!/Copy this answer|Copy this answer|Try this again/.test(last)) return; await sleep(1500); }
  }
  throw new Error("New chat did not give an empty chat (the last chat's words stayed on screen after three presses; screen: " + redact(last).replace(/\s+/g, " ").slice(0, 400) + ")");
}
async function fullSteps() {
  if (ONLY) console.log(`(--only ${[...ONLY].join(",")}: only those F-steps run)`);
  await fstep("F02", "a plain answer streams, elapsed shown, no Thinking left over", async () => {
    const r = await chat("Say hello in one sentence.", { expect: /Copy this answer|\bhello\b|\bhi\b/i });
    const t = a.text(); const left = /Thinking… \d+ s|^Thinking…$/m.test(r.tail);
    return { ok: r.tail.trim().length > 0 && !left, seen: `${r.tail.trim().slice(0, 120)}${left ? " (a Thinking line is still on screen)" : ""}` };
  });
  await fstep("F07", "! shares a command with the AI, !! keeps it from the AI, shown as blocks", async () => {
    await newChat();
    a.type("Message", "!echo lios-shared-word-55"); a.click("Send"); await a.waitText("lios-shared-word-55", 30000); await a.waitText("exit 0", 30000);
    a.type("Message", "!! echo lios-hidden-word-77"); a.click("Send"); await a.waitText("not sent to the AI", 30000);
    const blocks = a.text();
    const answer = await say("Which words did my two shell commands print? Name each word you can see in this chat, or say none.", /Copy this answer/);
    const sawShared = /lios-shared-word-55/.test(answer), sawHidden = /lios-hidden-word-77/.test(answer);
    return { ok: /\$ echo lios-shared-word-55/.test(blocks) && sawShared && !sawHidden, seen: `blocks shown: ${/\$ echo lios-hidden-word-77/.test(blocks)}; AI named the ! word: ${sawShared}; AI named the !! word: ${sawHidden}` };
  });
  await fstep("F16", "an extension's notify, status, widgets and editor text are shown", async () => {
    await newChat();
    const tail = await say("/uidemo", /Heads up: the build is running/, 60000);
    const t = a.text();
    const editorFilled = /Summarise the notes/.test(t.slice(t.lastIndexOf("/uidemo") + 7)); // the extension's setEditorText: the words sit in the message box, not in a sent message
    a.type("Message", ""); keys(pid, `se.keystroke("a", { using: ["command down"] }); se.keyCode(51); return "";`); await sleep(600); // empty the box, or /uiclear would be sent as the end of that sentence
    const seen = { notify: /Plain information/.test(t), status: /Build 3 of 5/.test(t), widgetAbove: /Dashboard/.test(t), widgetBelow: /below the message box/.test(t) };
    const cleared = await say("/uiclear", /Cleared/, 60000); const t2 = a.text();
    const gone = !/Build 3 of 5/.test(t2) && !/below the message box/.test(t2.slice(t2.lastIndexOf("/uiclear")));
    return { ok: Object.values(seen).every(Boolean) && editorFilled && gone, seen: `${JSON.stringify(seen)}; the extension's text reached the message box: ${editorFilled}; removed by /uiclear: ${gone}; ${tail.slice(0, 60)} ${cleared.slice(0, 30)}` };
  });
  await fstep("F18", "a question from the model: the ask dialog can be answered, and skipped", async () => {
    await freshChat();
    // The question is the engine's HTML form (a frame): it waits for the person for as long as it takes (the engine's ask timeout is off by default and this app never answers for them), but each page read takes 20+ s, so choice and Submit go in ONE read, and Submit only after the choice shows as selected (an empty form is a valid, empty answer).
    const ASK = "Use your ask tool to ask me one question with exactly two choices, red and blue. Wait for my answer, then repeat it back.";
    a.type("Message", ASK); a.click("Send");
    const upBy = Date.now() + 120000; let pressed = "";
    for (;;) { if (Date.now() > upBy) throw new Error("the question never appeared"); try { pressed = a.choose("blue"); } catch (e) { pressed = "read failed"; } if (pressed === "submitted") break; if (pressed === "unselected") console.log("WARN  the choice was pressed but did not become selected: not submitting an empty form"); await sleep(500); }
    const answered = await (async () => { const until = Date.now() + 120000; while (Date.now() < until) { const t = a.text(); const tl = t.slice(t.lastIndexOf(ASK) + ASK.length); if (/\bblue\b/i.test(tl) && /Copy this answer/.test(tl)) return true; await sleep(2000); } return false; })();
    const dialog = `pressed ${pressed}`;
    const ASK2 = "Ask me again with the ask tool: one question, two choices, yes or no.";
    a.type("Message", ASK2); a.click("Send");
    const skipBy = Date.now() + 120000; let skipped = false;
    for (;;) { if (Date.now() > skipBy) throw new Error("the second question never appeared"); try { skipped = a.pressAll(["Skip"]) === "clicked"; } catch { skipped = false; } if (skipped) break; await sleep(500); }
    await sleep(4000);
    const usable = /Type a message/.test(a.text());
    return { ok: answered && usable && skipped, seen: `dialog: ${dialog}; answer came back: ${answered}; skipped: ${skipped}; composer usable after Skip: ${usable}` };
  });
  await fstep("F20", "This chat: the Subagents and Stats tabs are lists, not raw JSON", async () => {
    await settings.open("This chat"); const tabs = ["Chat", "Session", "Goal", "Side question", "Queue", "Subagents", "Stats"].filter((x) => a.text().includes(x));
    a.click("Subagents"); await sleep(1200); const sub = a.text();
    a.click("Stats"); await sleep(1500); const stats = a.text();
    const raw = /^\s*[{[]\s*"/m.test(stats) || /^\s*[{[]\s*"/m.test(sub);
    return { ok: tabs.length >= 6 && !raw && /Stats/.test(stats), seen: `tabs seen: ${tabs.join(", ")}; raw JSON on screen: ${raw}; stats text: ${redact(stats.slice(-200)).replace(/\n/g, " | ")}` };
  });
  await fstep("F23", "retry and fallback notes", async () => ({ skip: true, seen: "not exercised on a real model: a provider failure cannot be provoked on demand. The frames are held by the replay logs retry, retry-failed and retry-fallback." }));
  await fstep("F24", "/compact: a start note and an end note with a result", async () => {
    await newChat();
    await say("Write three short sentences about bonds.", /Copy this answer/); await say("Now three about stocks.", /Copy this answer/);
    const tail = await say("/compact", /Compacted|Nothing to compact|Compaction (?:failed|cancelled)/, 180000);
    return { ok: /Compacted|Nothing to compact/.test(tail), seen: redact(tail.slice(0, 200)).replace(/\n/g, " | ") };
  });
  await fstep("F31", "a setting changed in Settings takes effect (usage limit by requests)", async () => {
    let savedOne = false, savedBack = false, stopped = false, r = "";
    try {
      savedOne = await setStopAfter("1");
      await freshChat(); // a limit of one request is judged on this chat's own count: an old chat that already made several would stop at once, and its limit line would be the same words as an earlier one (the page text lists a line once)
      r = await say("Say the word one.", /Copy this answer|usage limit/i);
      const second = await say("Say the word two.", /usage limit|AI stopped/i);
      stopped = /usage limit/i.test(second) && !/usage limit/i.test(r);
    } finally {
      try { savedBack = await setStopAfter(""); } catch (e) { console.log(`WARN  the usage limit could not be put back to none: ${e.message}`); } // never leave the limit on: every later step would be refused
    }
    return { ok: stopped && savedOne && savedBack, seen: `limit saved: ${savedOne}, put back: ${savedBack}; the first message was ${/usage limit/i.test(r) ? "stopped (should have run)" : "answered"}; the second ${stopped ? "was stopped with the plain limit sentence" : "was not stopped"}; first answer: ${r.slice(0, 60)}` };
  });
  await fstep("F32", "/btw: a side-question panel with the answer", async () => {
    await newChat();
    await say("Say hello.", /Copy this answer|\bhello\b/i);
    a.type("Message", "/btw In one sentence, what is a bond?"); a.click("Send", { key: true });
    await a.waitText("Side question", 30000);
    const until = Date.now() + 90000; let t = "";
    while (Date.now() < until) { t = a.text(); const i = t.indexOf("Side question"); if (/\bbond\b/i.test(t.slice(i + 14).replace(/In one sentence, what is a bond\?/, "")) && /Ask a follow-up/.test(t)) break; await sleep(2000); }
    const i = t.indexOf("Side question");
    return { ok: i >= 0 && /Close/.test(t.slice(i)), seen: redact(t.slice(i, i + 260)).replace(/\n/g, " | ") };
  });
  await fstep("F05", "a file is read: the step names the real tool and path, with a result preview", async () => {
    mkdirSync(workspace, { recursive: true }); writeFileSync(join(workspace, "hello-full.txt"), "alpha beta gamma\nsecond line\n");
    const r = await chat("Read the file hello-full.txt and tell me its first word.", { expect: /Copy this answer|\balpha\b/i, approve: "yes" });
    const t = a.text();
    return { ok: /\balpha\b/i.test(r.tail) && /read[^\n]*hello-full\.txt/.test(t), seen: `answer: ${r.tail.trim().slice(0, 80)}; a step names read and the path: ${/read[^\n]*hello-full\.txt/.test(t)}` };
  });
  await fstep("F15", "skills: the person's own skill is listed, used through /skill:, and can be switched off", async () => {
    await newChat();
    a.type("Message", "/skills "); a.click("Send", { key: true }); await a.waitText("lios-demo", 30000);
    const listed = /\/skill:lios-demo/.test(a.text());
    a.click("Close"); await sleep(800);
    const answer = await say("/skill:lios-demo please do the thing", /PURPLE-ELEPHANT-42|Copy this answer/i, 180000);
    const used = /PURPLE-ELEPHANT-42/.test(answer);
    a.type("Message", "/skills "); a.click("Send", { key: true }); await a.waitText("lios-demo", 30000);
    let off = false; try { a.click("lios-demo is on", { contains: true }); await sleep(1200); off = /lios-demo is off|is off/i.test(a.text()); } catch (e) { off = false; }
    try { a.click("lios-demo is off", { contains: true }); await sleep(800); } catch { /* it was not switched off */ } // put it back
    return { ok: listed && used && off, seen: `listed: ${listed}; the skill's own text reached the AI (marker in the answer): ${used}; switch turned it off: ${off}` };
  });
  await fstep("F21", "a multi-step request shows the task list, step by step", async () => {
    let strip = "";
    const r = await chat("Make a todo list with three items: look at the folder, count the files, tell me the count. Then do them one by one.", { expect: /Copy this answer/i, approve: "yes", ms: 300000, every: async (t) => { const m = /Task \d+ of \d+[^\n]*/.exec(t); if (m) strip = m[0]; } });
    return { ok: strip !== "", seen: strip ? `the strip said: ${strip}` : "no 'Task n of m' line was seen (the model may not have used the task tool)" };
  });
  await fstep("F27", "chat menu: rename, pin, fork and delete (export needs the system save window: by hand)", async () => {
    const word = `pine${Date.now() % 10000}`;
    const r = await chat(`Say the single word ${word}.`, { expect: new RegExp(word, "i") });
    const seen = [];
    let cur = `Say the single word ${word}`; const openMenu = async () => { try { a.click(`Options for ${cur}`, { enabled: true }); } catch (e) { if (!/switched off/.test(e.message)) throw e; throw new Error(`the chat's Options button is switched off (the app says it is busy): ${e.message}`); } await sleep(800); };
    await openMenu(); a.click("Rename"); await sleep(500);
    a.type("Chat name", `Renamed ${word}`, "inplace"); keys(pid, `se.keyCode(36); return "";`); await sleep(1500);
    const renamed = new RegExp(`Renamed ${word}`).test(a.text()); if (renamed) cur = `Renamed ${word}`; seen.push(`renamed: ${renamed}`);
    await openMenu(); a.click("Pin"); await sleep(1200);
    const pinned = /Pinned/.test(a.text()); seen.push(`pinned group: ${pinned}`);
    await openMenu(); a.click("Fork: carry on in a copy"); await sleep(4000);
    const forked = (a.text().match(new RegExp(`Renamed ${word}`, "g")) || []).length >= 1; seen.push(`fork opened: ${forked}`);
    await openMenu(); a.click("Delete"); await sleep(600);
    const asked = /Delete this chat\? It goes to the Trash/.test(a.text()); seen.push(`asked first: ${asked}`);
    a.click("Yes, delete"); await sleep(2000);
    seen.push(`one copy left in the list: ${(a.text().match(new RegExp(`Renamed ${word}`, "g")) || []).length <= 1}`);
    return { ok: renamed && pinned && asked, seen: seen.join("; ") };
  });
  const openServers = async () => { await settings.open("Skills and tools"); a.click("Servers", { role: "RadioButton" }); await a.waitText("Add a server", 30000); };
  await fstep("F29", "tool servers: add a program of your own on the screen, see it working with its tool count, the AI calls its tool", async () => {
    await freshChat();
    await openServers();
    a.type("Name", "ping"); a.type("Command", `python3 ${join(out, "ping-mcp.py")}`); a.click("Add"); await sleep(1500);
    let line = ""; const until = Date.now() + 30000;
    while (Date.now() < until) { line = (/connected \(\d+ tools?\)|not connected[^\n]*/.exec(a.text()) || [""])[0]; if (line) break; await sleep(1500); }
    a.click("Close"); await sleep(800);
    const r = await chat("Use the ping tool once and tell me exactly what it answered.", { expect: /Copy this answer|pong from the test server/i, approve: "yes" });
    const called = /pong from the test server/i.test(r.tail);
    // switch it off, then remove it (the screen asks once more)
    await openServers();
    let removed = false; try { a.click("ping is on"); await sleep(800); a.click("Remove", { nth: 0 }); await sleep(500); a.click("Yes, remove"); await sleep(1200); removed = !/ping is (on|off)/.test(a.text()); } catch { removed = false; }
    return { ok: /^connected \(1 tool\)/.test(line) && called, seen: `status: ${line || "none"}; the AI called it: ${called}; removed from the screen: ${removed}` };
  });
  await fstep("F38", "folder choice: the workspace menu lists recent folders and offers another", async () => {
    a.click("Workspace:", { contains: true }); await sleep(900);
    const t = a.text();
    const ok = /Recent folders/.test(t) && /Choose another folder…/.test(t);
    keys(pid, `se.keyCode(53); return "";`); await sleep(700); const closed = !/Choose another folder…/.test(a.text()); // Escape, and look: a menu left open takes the next step's clicks
    if (!closed) { try { a.click("Workspace:", { contains: true }); await sleep(700); } catch { /* gone */ } }
    return { ok: ok && (closed || !/Choose another folder…/.test(a.text())), seen: `menu shows Recent folders: ${/Recent folders/.test(t)}; Choose another folder…: ${/Choose another folder…/.test(t)}` };
  });
  await fstep("F39", "plan mode", async () => ({ skip: true, seen: "not offered: over the engine's rpc /plan and Alt+Shift+P do nothing, so the window has no plan mode (parity rows PM1-PM3). Nothing to exercise." }));
  await fstep("F40", "notices: a failed command shows the engine's own words, masked", async () => {
    const r = await chat("Run the command `ls /no/such/folder-lios` and tell me what it said.", { expect: /Copy this answer|No such file/i, approve: "yes" });
    const t = a.text();
    return { ok: /No such file|cannot access/i.test(t) && !FORBIDDEN.test(t), seen: redact(r.tail.slice(0, 160)).replace(/\n/g, " | ") };
  });
  // The steps that live in full-extra.mjs: F10 F11 F12 F14 F28 F30 F33 F34a F34b F35 F36 F37 (F37 quits and reopens the app, so it is last).
  const ctx = {
    get a() { return a; }, get pid() { return pid; }, app, home, out, data, workspace, only: ONLY,
    forcedErrors: (on) => { forcedErrors = on; }, fstep, chat, say, sleep, redact, FORBIDDEN, shot, keys, newChat, StopRun, STOP_ERR, stopRequested, pickFile,
    relaunch: async () => { pid = await launchApp(); if (!pid) throw new Error("the app did not start again"); a = marked(connect(pid)); },
    extra2: async () => { await fullStepsBatch2(ctx); await accept16(ctx); }, // the second batch (full-extra2.mjs), run before F37
  };
  const extra = makeExtraSteps(ctx);
  await extra();
}
try {
  await a.waitText("My workspace", 30000); stamp("window up");
  // After a quit or kill the last chat can stay "in use" for a while; the app recovers by itself, but until then the message box drops typed words. Wait (at most 3 min) until a test letter is accepted, then take it out again.
  { const until = Date.now() + 180000; let ok = false; while (Date.now() < until && !ok) { try { a.type("Message", "x"); ok = true; } catch { /* not ready: ax already waited a little; look again */ } } if (ok) { keys(pid, `se.keystroke("a", { using: ["command down"] }); se.keyCode(51); return "";`); await sleep(500); } console.log(ok ? `message box ready after ${((Date.now() - t0) / 1000).toFixed(0)} s` : "WARN  the message box took no text for 3 minutes"); }
  note("first run shows My workspace with no folder step", true);
  const ASSIST = process.argv.includes("--assist"); // fallback: the person already signed in and picked a model; start from the chat screen
  const NOT_READY = /Choose a model|No model chosen yet|Paste the authorization|Sign in and choose|To start, sign in/;
  if (!process.argv.includes("--no-login")) {
    let sawPaste = false, sawDropdown = false;
    if (ASSIST) console.log("\n=== ASSIST MODE === Sign in and pick a model yourself in the window, then leave it on the chat screen. Waiting up to 15 minutes for a model to be chosen...\n");
    else console.log("\n=== LOGIN NEEDED ===\nIn the LiOS-Surf window: click \"Sign in\" (or \"Choose a model\" then \"Sign in\") and approve in the browser that opens. Nothing needs to be copied or pasted. Then take your hands off the keyboard and mouse. Waiting up to 15 minutes...\n");
    const until = Date.now() + 15 * 60000;
    for (;;) {
      let t = "Choose a model"; try { t = a.text(); } catch { /* the browser or a sign-in box has the front; look again */ }
      noDialog("while signing in");
      if (/Paste the authorization/.test(t)) sawPaste = true;
      if (/Model\s*\n?\s*Choose a model/.test(t)) sawDropdown = true;
      if (!NOT_READY.test(t)) break;
      if (Date.now() > until) throw new Error("no model chosen in 15 minutes");
      await sleep(3000);
    }
    stamp("model chosen");
    // The app records which road won, the seconds from the Sign in click to a ready composer and the model's friendly name (no secrets).
    for (let i = 0; i < 10 && !existsSync(join(data, "signin-path.txt")); i++) await sleep(1000);
    if (existsSync(join(data, "signin-path.txt"))) { const sp = readFileSync(join(data, "signin-path.txt"), "utf8").trim(); console.log("SIGN-IN RESULT: " + sp.replace(/\n/g, " | ")); log.push("## sign-in result\n" + sp + "\n"); note("the app recorded the sign-in road, seconds and model", /path=/.test(sp), sp); }
    else note("the app recorded the sign-in road, seconds and model", false, "no signin-path.txt (signed in by hand or the flow did not finish)");
    if (!ASSIST) { note("sign-in needed no pasted code (the box never appeared)", !sawPaste, sawPaste ? "the paste box was shown" : ""); note("sign-in left no model dropdown step", !sawDropdown, sawDropdown ? "the Model dropdown still read 'Choose a model'" : ""); }
    let ready = ""; for (let i = 0; i < 10; i++) { await sleep(1000); try { ready = a.text(); } catch { continue; } if (!NOT_READY.test(ready) && /Type a message|Message, \/ commands/.test(ready)) break; }
    note(probeBlind ? "no macOS security dialog appeared during sign-in (NOT CHECKED: this shell may not read other programs' windows)" : "no macOS security dialog appeared during sign-in", !dialogUp() && !probeBlind);
    note("after sign-in the window is on the chat screen with a model named and the composer ready", !NOT_READY.test(ready) && /Type a message|Message, \/ commands/.test(ready), ready.slice(-200));
  }
  await setDeveloper(false); // a re-used profile may have been left in Developer mode by an earlier run
  if (ONLY && !ONLY.has("first") && !ONLY.has("F36")) console.log("(--only without the Finance question: the Finance Suite is not installed)");
  else if (existsSync(join(data, "modules/finance"))) note("Finance Suite already in this profile (re-used --home)", true); else await install(financeZip, "Finance");
  let t = "";
  if (!ONLY || ONLY.has("first")) {
  t = await ask("What is the price of a 10-year bond with a 5% coupon at a 5% yield?", "100");
  note("bond answer shows a price of 100", /\b100(\.0+)?\b/.test(t), t.slice(-400)); await scan("bond answer"); shot("bond");
  const auditLines = () => files(data, /gateway-audit\.jsonl$/).flatMap((f) => readFileSync(f, "utf8").split("\n").filter(Boolean));
  const auditBefore = auditLines().length;
  // The first-year cash flow is stated, so there is one right answer: year 1 = 105, growing 5% after that: enterprise value 1,821.44. Finance has no DCF tool: this is the assistant's own arithmetic, never a Finance proof.
  const DCF = "Value a company with a 10-year DCF: the free cash flow in year 1 is 105, growing 5% a year after that, 9% discount rate, 2% terminal growth. Tell me where the numbers come from.";
  t = await ask(DCF, "Copy this answer");
  note("the DCF answer (the assistant's own answer; Finance has no DCF tool) gives the one expected value 1,821.44", /1,?821\.4/.test(t), t.slice(-300));
  log.push(`## DCF evidence: the assistant's own answer, NOT a Finance proof. Suite calls in the audit file since the bond question: ${auditLines().length - auditBefore}\n`);
  await scan("DCF answer"); shot("dcf");
  // Blocks: open the step (Detailed in a personal workspace) and look at it. Its title is the step's own words (run 1 showed "Valued the company from its cash flows 5 s"): it is the first line after the person's message that is not the reasoning line.
  try {
    const lines = a.text().split("\n"); const at = lines.lastIndexOf(DCF);
    const title = (at < 0 ? [] : lines.slice(at + 1)).find((l) => l.trim() && !/^(Thought for|.*Copy this answer|Thinking)/.test(l) && !/^\d+$/.test(l.trim()) && /\s\d+ s$/.test(l)); // a step line ends with its clock; an answer line does not
    if (!title) skip("a step can be opened on the DCF answer", "the assistant answered itself (Finance has no DCF tool): there is no step to open");
    else { a.click(title.replace(/\s+\d+ s$/, "")); await sleep(1200); await scan("a step opened"); note("an opened step shows no raw JSON", !/^\s*[{[]\s*"/m.test(a.text())); }
  } catch (e) { note("a step can be opened", false, e.message); }
  }
  const thought = /Thought for \d+ second/.test(a.text());
  if (thought) { try { a.click("Thought for"); await sleep(1000); await scan("the reasoning block opened"); note("reasoning shown, masked (no paths, tokens, engine name)", true); } catch (e) { note("reasoning block opens", false, e.message); } }
  else console.log("no reasoning block: this model sent no reasoning (nothing is invented)");
  log.push(`## reasoning block present: ${thought}\n`);
  if (RESTORE && (!ONLY || [...ONLY].some((id) => /^R\d+$/.test(id)))) await restoreSteps(); else console.log(ONLY ? "(--only given without an R step: the restore steps R6-R17 are skipped)" : "(--restore not given: steps 6-17 of docs/REAL-SESSION.md skipped)");
  if (FULL) await fullSteps(); else console.log("(--full not given: the F-steps of docs/design/FULL-RUN.md skipped)");
  if (!ONLY || ONLY.has("notes")) {
  await install(notesZip, "Notes");
  await setAsking(); // a Suite's own change goes through without a card in every mode, is said in words and can be undone
  await newChat();
  a.type("Message", "Add a note: buy milk"); a.click("Send");
  await a.waitText("Undo", 240000); note("change done and Undo offered", true); await scan("a Suite change"); shot("done");
  a.click("Undo"); await a.waitText("Undone", 30000); note("Undo took the change back", true);
  note("Pause the AI reads on", await settings.pause(true)); await newChat();
  a.type("Message", "Add a note: call Priya"); a.click("Send"); await sleep(20000);
  t = a.text(); note("while paused, no approval card appears", !engineCardUp(t), t.slice(-300)); await scan("paused");
  // The terminal view must have no way in at all: not in Settings, not behind •••, not with Developer mode on.
  await setDeveloper(true);
  let st = ""; for (const part of ["Safety", "This chat", "Help"]) { await settings.open(part); await sleep(1200); const t = await scan(`Settings > ${part}`); st += `${t}\n`; log.push(`## Settings > ${part}\n${redact(t)}\n`); }
  note("Settings has no terminal entry point (Developer mode on)", !/terminal(?! growth)/i.test(st), (/.{0,40}terminal(?! growth).{0,40}/i.exec(st) || [""])[0]);
  note("Settings > Help has the legal notices", /(^|\n)Legal notices(\n|$)/.test(st), "no button Legal notices");
  await settings.close();
  a.click("More", { exact: true }); await sleep(1200); const more = a.text(); note("the More menu has no terminal entry point", !/terminal(?! growth)/i.test(more), (/.{0,40}terminal(?! growth).{0,40}/i.exec(more) || [""])[0]); keys(pid, `se.keyCode(53); return "";`); await sleep(600);
  }
} catch (e) { note(e instanceof StopRun ? "run stopped on a provider error (evidence so far is kept)" : "run completed", false, e.message); shot("fail"); try { log.push("## screen at failure\n" + redact(a.text())); } catch {} }
// What the app saved, read from disk (works even where the screen cannot be read).
const audit = files(data, /gateway-audit\.jsonl$/);
const histories = files(join(data, "profile/sessions"), /\.jsonl$/);
if (!ONLY || ONLY.has("notes")) note("a gateway audit exists for the Suites used", audit.length > 0, audit.join(","));
const auditText = audit.map((f) => readFileSync(f, "utf8")).join("\n");
note("the audit never holds arguments or secrets", !/hunter|sk-|Bearer|buy milk|call Priya|LIOSPLANT/.test(auditText));
if (!ONLY || ONLY.has("notes")) note("a saved chat history exists", histories.length > 0);
const failed = checks.filter((c) => !c.ok).length; const skipped = checks.filter((c) => c.skipped).length;
writeFileSync(join(out, "screen-text.txt"), log.join("\n"));
writeFileSync(join(out, "summary.md"), `# Installed-app real-model run (J1 / 6.1)\n\n- App: ${redact(app)}\n- Date: ${new Date().toISOString()}\n- Seconds: ${((Date.now() - t0) / 1000).toFixed(0)}\n- Result: ${failed ? failed + " check(s) failed" : "all checks passed"}${skipped ? ", " + skipped + " skipped (see SKIP lines)" : ""}\n\n${checks.map((c) => `- ${c.skipped ? "SKIP" : c.ok ? "PASS" : "FAIL"}: ${c.name}${c.ok && !c.skipped ? "" : " (" + redact(c.detail).replace(/\n/g, " ").slice(0, 200) + ")"}`).join("\n")}\n`);
execSync(`pkill -f ${JSON.stringify(app + "/Contents/MacOS/")} || true`);
const nOf = (v) => evidence.filter((l) => l.split(" | ")[1] === v).length; // the F-steps (one verdict each)
const cOf = (v) => checks.filter((c) => (v === "SKIP" ? c.skipped : v === "PASS" ? c.ok && !c.skipped : !c.ok)).length; // every check line of summary.md
const scoreText = () => `F-steps: ${nOf("PASS")} of ${nOf("PASS") + nOf("FAIL")} that could run passed (${nOf("SKIP")} skipped with a reason). Check lines behind them and the R-steps (summary.md, including the screen scans): ${cOf("PASS")} passed, ${cOf("FAIL")} failed, ${cOf("SKIP")} skipped. The two counts are different units: one verdict per F-step, one line per check.`;
if (evidence.length) writeFileSync(join(out, "full-score.txt"), scoreText() + "\nRows exercised on a real model / total rows: count the steps named in the proof column of docs/design/PARITY-TABLE.md.\n");
writeFullSummary();
if (evidence.length) console.log(`\nfull run: ${scoreText()} (full-evidence.txt, full-summary.txt)`);
console.log(`\nresults: ${out}  (throwaway home ${redact(home)} left for the OS to clean)`); process.exit(failed ? 1 : 0);
