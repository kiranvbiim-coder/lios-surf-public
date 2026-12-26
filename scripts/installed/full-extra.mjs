// The F-steps of docs/design/FULL-RUN.md that j1.mjs --full runs after its first group: F10 F11 F12 F14 F28 F30 F33 F34a F34b F35 F36 F37.
// Kept in its own file so the same code can be dry-run against the mock page (scripts/installed/dry-extra.eval.js) with a browser-backed `a`.
// Every label and selector below comes from src/ (Composer.tsx, ComposerBar.tsx, Settings.tsx, Sidebar.tsx, Modal.tsx, Dialogs.tsx), not from memory:
//   composer      textarea "Message"; round buttons "Send" / "Stop"; "Add an image or a file" > menu "Add an image" / "Add a file…"
//   under the box "Thinking: <level>" (a menu of the levels), "More" (the ••• menu: "Model <name>" first, which opens the short list of models)
//   Settings      settings.mjs; This chat > Chat has "Next thinking level", "Next model"; a page has a button "Close <its name>"
//   sidebar       "New chat"; a saved chat is a button named by its title
//   dialogs       "Skip" and "Submit" (ask), "Approve" / "Approve <tool> for this session" / "Deny" (the approval card)
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { closerIn, settingsOf } from "./settings.mjs";

const lineHas = (t, word) => new RegExp(`(^|\\n)${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\n|$)`).test(t);
/** A tool step is on screen when its name stands alone on a line (the step header's <code>) or starts a line. */
const toolShown = (t, name) => lineHas(t, name) || new RegExp(`(^|\\n)${name} `).test(t);

export function makeExtraSteps(c) {
  // c.a and c.pid are read at call time: F37 quits the app and starts a new one.
  const A = new Proxy({}, { get: (_, k) => c.a[k] });
  const { fstep, chat, say, sleep, redact, FORBIDDEN, workspace, out, home, shot, keys, StopRun, STOP_ERR, stopRequested } = c;
  const tailAfter = (t, text) => { const i = t.lastIndexOf(text.slice(0, 40)); return i < 0 ? "" : t.slice(i + text.length); };
  const clearBox = () => keys(c.pid, `se.keystroke("a", { using: ["command down"] }); se.keyCode(51); return "";`);
  const waitReady = async () => { for (let i = 0; i < 90 && /ready…|Getting ready|Starting/.test(A.text()); i++) await sleep(2000); };
  const newChat = async () => { if (c.newChat) await c.newChat(); else { A.click("New chat"); await sleep(1500); } await waitReady(); }; // c.newChat waits while the app has the button switched off
  const isBusy = (t) => lineHas(t, "Stop");
  /** The "/" menu lists commands as lines like "/settings" with a description under each: three or more of them at once (a chat holds at most the person's own one or two) means the menu is open. */
  const slashMenuOpen = (t) => t.split("\n").filter((l) => /^\/[a-z][\w:-]*(?: [\[<].*)?$/.test(l.trim())).length >= 3;
  /** Whatever a command or a failed step left open: an approval card (Deny), a question (Skip), a running turn (Stop), a window (Close). Looks at the screen once, then presses only what is there. */
  async function settle(max = 5) {
    for (let i = 0; i < max; i++) {
      let t = ""; try { t = A.text(); } catch { return; }
      let pressed = true;
      try {
        if (slashMenuOpen(t)) { keys(c.pid, `se.keyCode(53); delay(0.3); se.keystroke("a", { using: ["command down"] }); se.keyCode(51); return "";`); await sleep(600); } // the "/" menu is open: Escape, then empty the box
        else if (lineHas(t, "Choose another folder…")) keys(c.pid, `se.keyCode(53); return "";`); // Escape: the workspace menu is open
        else if (lineHas(t, "Deny") && /(^|\n)Approve/.test(t)) A.click("Deny");
        else if (lineHas(t, "Skip")) A.click("Skip");
        else if (lineHas(t, "Cancel")) A.click("Cancel");
        else if (isBusy(t)) A.click("Stop", { exact: true });
        else if (closerIn(t)) A.click(closerIn(t), { exact: true });
        else pressed = false;
      } catch { pressed = false; }
      if (!pressed) return;
      await sleep(2000);
    }
  }
  /** One slash command in a fresh chat: the screen before, the screen `ms` later, and the lines that are new. */
  async function slash(cmd, ms = 5000) {
    await newChat();
    const base = new Set(A.text().split("\n"));
    A.type("Message", /^\/[\w:-]+$/.test(cmd) ? cmd + " " : cmd); A.click("Send", { key: true }); // a bare name gets a space: the menu closes and Return sends await sleep(ms);
    // (Return ran the command if the typed name was the menu's first row; if not, the menu is still open and the next read says so: settle() closes it) // Return, not a hunt for the button: with the "/" menu open the window has dozens of extra rows
    const t = A.text();
    const tail = tailAfter(t, cmd);
    const fresh = tail.split("\n").map((s) => s.trim()).filter((s) => s && !base.has(s) && s !== cmd);
    return { t, tail, fresh };
  }
  const appAlive = () => { if (c.alive) return c.alive(); try { return execSync(`pgrep -f ${JSON.stringify(c.app + "/Contents/MacOS/")} | head -1 || true`, { encoding: "utf8" }).trim() !== ""; } catch { return false; } };

  // ---------------------------------------------------------------------------------------------------------------------------------------
  async function f10() {
    await fstep("F10", "browser: the AI opens a page and the step is shown (and a picture of the page)", async () => {
      mkdirSync(workspace, { recursive: true });
      writeFileSync(join(workspace, "page-lios.html"), "<!doctype html><title>LIOS-PAGE-TITLE-91</title><h1>Hello from the test page</h1><p>Second paragraph.</p>");
      const url = "file://" + encodeURI(join(workspace, "page-lios.html"));
      const r = await chat(`Use your browser tool to open ${url} (the file page-lios.html in this folder), tell me the page's title and what its heading says, and take a screenshot of the page. If you have no browser tool, say so.`, { expect: /Copy this answer/, approve: "yes", ms: 300000 });
      const t = A.text();
      const named = toolShown(t, "browser") || toolShown(t, "eval");
      const answered = /LIOS-PAGE-TITLE-91/.test(r.tail);
      // The accessibility tree names a picture when the page has one with a label; the owner reads full-F10.png for the rest.
      const imageRows = A.dump().split("\n").filter((l) => { const f = l.split(" | "); return /Image/.test(f[0]) && (f[1] || f[2]); }).length;
      return { ok: named && answered, seen: `a browser or eval step is shown: ${named}; the page's title came back: ${answered}; labelled pictures in the chat: ${imageRows} (the screen holds no tool-result picture today: PARITY-TABLE row browser; look at full-F10.png)` };
    });
  }

  async function f11() {
    await fstep("F11", "lsp, ast_grep and ast_edit: one prompt each on a small project", async () => {
      const dir = join(workspace, "proj11"); mkdirSync(dir, { recursive: true });
      const file = join(dir, "app.py");
      writeFileSync(file, "def add(a, b):\n    return a + b\n\n\nclass Greeter:\n    def greet(self, name):\n        return \"hello \" + name\n\n\ndef total(items):\n    return add(items[0], items[1])\n");
      writeFileSync(join(dir, "util.ts"), "export function double(n: number): number {\n  return n * 2;\n}\n");
      const prompts = [
        ["lsp", "Use your lsp tool (not grep) to find where the function add in proj11/app.py is defined and where it is used, and give me the line numbers. If you have no lsp tool, or no language server runs, say exactly that."],
        ["ast_grep", "Use your ast_grep tool to list every function definition in proj11/app.py. If you have no such tool, say so."],
        ["ast_edit", "Use your ast_edit tool to rename the function add to add_numbers in proj11/app.py, in the definition and in the call. If you have no such tool, say so."],
      ];
      const seen = [];
      const shownTools = {};
      for (const [tool, prompt] of prompts) {
        const r = await chat(prompt, { expect: /Copy this answer/, approve: "yes", ms: 300000 });
        shownTools[tool] = toolShown(A.text(), tool);
        seen.push(`${tool}: step shown ${shownTools[tool]}, answer "${redact(r.tail.replace(/[^\n]*Copy this answer.*$/s, "").trim().slice(0, 70)).replace(/\n/g, " ")}"`);
      }
      const body = readFileSync(file, "utf8");
      const edited = /def add_numbers\(/.test(body) && !/def add\(/.test(body);
      seen.push(`file on disk after ast_edit renamed: ${edited}`);
      return { ok: Object.values(shownTools).every(Boolean) && edited, seen: seen.join("; ") };
    });
  }

  async function f12() {
    await fstep("F12", "github, read only: a result, or an honest 'needs setup' (no token is given)", async () => {
      const r = await chat("Use your github tool, read only, to show me the title of issue number 1 in the repository octocat/Hello-World. Do not sign in and do not ask me for a token; if it needs setup or is not signed in, tell me exactly what it said.", { expect: /Copy this answer/, approve: "yes", ms: 300000 });
      const body = r.tail.replace(/[^\n]*Copy this answer.*$/s, "");
      const needsSetup = /set ?up|sign(?:ed)? in|log ?in|token|credential|authenticat|not (?:configured|available|installed)|\bgh\b/i.test(body);
      const result = /Hello-World|octocat/i.test(body) && !needsSetup;
      const shown = toolShown(A.text(), "github") || toolShown(A.text(), "gh");
      return { ok: (result || needsSetup) && body.trim().length > 10, seen: `step shown: ${shown}; outcome: ${result ? "a result" : needsSetup ? "needs setup (honest)" : "neither"}; ${redact(body.trim().slice(0, 140)).replace(/\n/g, " | ")}` };
    });
  }

  async function f14() {
    await fstep("F14", "checkpoint then rewind: both steps are shown and the rewind report comes back", async () => {
      mkdirSync(workspace, { recursive: true });
      writeFileSync(join(workspace, "ckpt.txt"), "one\n");
      const r = await chat("Use your checkpoint tool with the goal 'look at ckpt.txt'. Then read ckpt.txt. Then use your rewind tool with the report 'ckpt-report-RED-FOX-17'. Finally tell me the report text you gave to rewind. If you have no checkpoint or rewind tool, say so.", { expect: /Copy this answer/, approve: "yes", ms: 300000 });
      const t = A.text();
      const cp = toolShown(t, "checkpoint"), rw = toolShown(t, "rewind");
      const back = /ckpt-report-RED-FOX-17/.test(r.tail);
      return { ok: cp && rw && back, seen: `checkpoint step shown: ${cp}; rewind step shown: ${rw}; the report came back in the answer: ${back} (a checkpoint rewinds the conversation's context, not files)` };
    });
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  const settings = settingsOf(A);
  const thinkingOf = (t) => /Thinking: (\w+)/.exec(t)?.[1].toLowerCase() ?? null;
  // ••• under the box says "Model <name>"; that line opens a short list with the model in use first and the keyboard on it: Down goes to the next, Return chooses.
  async function modelInMenu() {
    A.click("More", { exact: true }); await sleep(1200);
    const line = A.dump().split(/\n(?=AX\w* \| )/).find((l) => /MenuItem/.test(l.split(" | ")[0]) && /\| Model\s*\S/.test(l));
    keys(c.pid, `se.keyCode(53); return "";`); await sleep(600);
    return /\| Model\s*([^|]+)/.exec(line ?? "")?.[1].trim() ?? "";
  }
  async function nextInMenu() {
    A.click("More", { exact: true }); await sleep(1500); A.click("Model", { role: "MenuItem" }); await sleep(1000);
    keys(c.pid, `se.keyCode(125); delay(0.4); se.keyCode(36); return "";`); await sleep(2500);
  }
  async function f28() {
    await fstep("F28", "model, thinking level and /effort change, and the window says so", async () => {
      await newChat();
      const seen = [];
      // 1. The model, through the app's own picker (Change); it is switched back afterwards so no message is spent on another model.
      const before = await modelInMenu(); let after = before;
      if (before) { await nextInMenu(); after = await modelInMenu(); }
      const changed = !!before && after !== before;
      seen.push(`the model behind •••: "${redact(before)}" -> "${redact(after)}": changed ${changed}`);
      let restored = !changed;
      if (changed) { await nextInMenu(); restored = await modelInMenu() === before; }
      seen.push(`switched back: ${restored}`);
      // 2. The thinking level: Settings > This chat > Next thinking level.
      const t0 = thinkingOf(A.text()); let t1 = t0, thinkingNA = false;
      await settings.open("This chat");
      try { A.click("Next thinking level"); await sleep(3000); } catch (e) { seen.push(`Next thinking level not found: ${e.message.slice(0, 60)}`); }
      await settings.close(); t1 = thinkingOf(A.text());
      const cycled = t1 !== t0;
      if (!t0 && !t1) { thinkingNA = true; seen.push("this model shows no thinking level (n/a)"); } else seen.push(`next thinking level: ${t0 ?? "off"} -> ${t1 ?? "off"}: changed ${cycled}`);
      // 2b. The footer's own thinking menu: the chip opens a list of the levels the model has; pressing one applies it at once and the chip says it.
      let chipOk = thinkingNA;
      if (!thinkingNA) {
        const cur = thinkingOf(A.text());
        try {
          A.click("Thinking:", {}); await sleep(900); // the chip's name is the words drawn on it: "Thinking: <level>"
          let want = "";
          for (const l of ["low", "medium", "high", "minimal"]) { if (l === cur) continue; try { A.click(l[0].toUpperCase() + l.slice(1), { role: "MenuItem" }); want = l; break; } catch { /* this model does not offer it */ } }
          await sleep(3000); const now = thinkingOf(A.text()); chipOk = want !== "" && now === want;
          seen.push(`footer thinking menu: ${cur ?? "off"} -> ${now ?? "off"} (asked for ${want || "none offered"}): ${chipOk}`);
        } catch (e) { seen.push(`footer thinking menu: ${e.message.slice(0, 80)}`); }
        try { keys(c.pid, `se.keyCode(53); return "";`); } catch { /* no menu left open */ }
      }
      // 3. /effort with a named level; the footer chip must say it, and the next answer must still come.
      let effortOk = false;
      if (!thinkingNA) {
        const target = ["low", "medium", "high"].find((l) => l !== (thinkingOf(A.text()) ?? "")) ?? "low";
        A.type("Message", `/effort ${target}`); A.click("Send", { key: true }); await sleep(6000);
        const now = thinkingOf(A.text()); effortOk = now === target;
        seen.push(`/effort ${target}: footer says ${now ?? "nothing"}: ${effortOk}`);
        const r = await say("Reply with the single word ok.", /Copy this answer|\bok\b/i);
        seen.push(`next answer after the change: ${/\bok\b/i.test(r)}`);
      }
      return { ok: changed && restored && (thinkingNA || (cycled && chipOk && effortOk)), seen: seen.join("; ") };
    });
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  // F30: every command the message box lists, once. Destructive or outside-the-window ones are skipped with a reason; model-starting ones are stopped after a few seconds.
  const SKIP = {
    quit: "closes the app", exit: "closes the app", logout: "signs the person out", delete: "deletes a chat", share: "uploads the chat (needs consent)", commit: "makes a git commit",
    wt: "moves the chat into a new worktree", move: "moves the chat to another folder", "remove-dir": "removes a folder from the chat", restart: "restarts the chat", computer: "switches computer use on (controls the desktop)",
    browser: "switches Chrome into visible mode", stats: "opens a dashboard in the web browser", trace: "opens a dashboard in the web browser", ssh: "manages remote connections",
    autoresearch: "covered by F33", ratchet: "covered by F33", prewalk: "covered by F33",
  };
  const TOGGLES = new Set(["advisor", "fast", "slow", "ultrafast", "extended-context", "skillful"]); // run twice, so each is left as it was
  const QUIET = new Set(["new", "clear", "copy", "fresh", "reload", "pin", "unpin"]); // act without a notice of their own
const TERMINALISH = /terminal|support build|not available|isn't something|only (?:in|from) the|interactive|needs a terminal/i;
  /** The commands to try. NOT read from the screen: the "/" menu holds up to 80 rows (the app lists 56 engine commands plus about 2160 skills, ranks them and shows the best 80), and reading the window with it open takes minutes.
   *  The list is the pinned engine's own (engineering/engine-commands.json) plus the app's own commands (src/appCommands.ts). */
  async function listedCommands() {
    const found = new Set();
    try { for (const x of JSON.parse(readFileSync(new URL("../../engineering/engine-commands.json", import.meta.url), "utf8"))) found.add(x.name); } catch { /* none */ }
    for (const n of ["goal", "guided-goal", "btw", "branch", "fork", "tree", "queue", "hub", "agents", "hotkeys", "debug", "copy", "clear", "restart", "git", "skills", "extensions", "modules", "mcp", "settings", "setup", "login", "logout", "new"]) found.add(n);
    const from = "engineering/engine-commands.json plus the app's own commands (the menu is not read: it can hold 80 rows)";
    return { names: [...found].filter((n) => !n.startsWith("skill:")).sort(), from, skills: [...found].filter((n) => n.startsWith("skill:")).length };
  }
  async function f30() {
    await fstep("F30", "every slash command the message box lists, once (a table of PASS / FAIL / n/a)", async () => {
      const { names, from, skills } = await listedCommands();
      const rows = [];
      let dead = false;
      for (const name of names) {
        if (stopRequested()) throw new StopRun("stopped by the file /tmp/lios-stop-session");
        if (SKIP[name]) { rows.push([name, "skipped", SKIP[name]]); continue; }
        let verdict = "PASS", why = "";
        try {
          const rounds = TOGGLES.has(name) ? 2 : 1;
          for (let k = 0; k < rounds; k++) {
            let r = await slash("/" + name, 5000);
            if (r.fresh.length === 0 && !closerIn(r.t) && !isBusy(r.t)) { await sleep(6000); const t2 = A.text(); const tail = tailAfter(t2, "/" + name); r = { t: t2, tail, fresh: tail.split("\n").map((s) => s.trim()).filter((s) => s && s !== "/" + name) .filter((s) => !/^(Type a message…|More|New chat|Send)$/.test(s)) }; }
            const hit = FORBIDDEN.exec(r.fresh.join("\n")); // only lines that are NEW since the command was sent: an old chat in view (earlier answers, temp paths) is not this command's output
            const opened = closerIn(r.t) !== "", busy = isBusy(r.t), asked = lineHas(r.t, "Skip") || lineHas(r.t, "Deny");
            const what = `${opened ? "opened a screen; " : ""}${busy ? "started a turn (stopped after a few seconds); " : ""}${asked ? "asked a question or a card; " : ""}${redact(r.fresh.slice(0, 3).join(" | ")).slice(0, 110)}`;
            why = what.trim();
            if (hit) { verdict = "FAIL"; why = `shown "${redact(hit[0])}": ${why}`; shot("full-F30-" + name); }
            else if (TERMINALISH.test(r.tail) && !opened) verdict = "n/a";
            else if (!opened && !busy && !asked && r.fresh.length === 0 && QUIET.has(name)) why = "acts without a notice of its own";
            else if (!opened && !busy && !asked && r.fresh.length === 0) { verdict = "FAIL"; why = "nothing visible happened"; shot("full-F30-" + name); }
            if (busy && /^(?:init|review|green|annotate|security|handoff|retry)$/.test(name)) await sleep(3000);
            await settle();
            const t3 = A.text();
            if (!/Type a message/.test(t3)) {
              await settle();
              if (!/Type a message/.test(A.text())) {
                // The command offers its options as completions: Return completed the first one into the box (e.g. "/sampling temperature") instead of sending. Empty the box; that is a chooser, not a fault.
                clearBox(); await sleep(700);
                if (/Type a message/.test(A.text())) why += " (Return completed an option into the box instead of sending; the box was emptied)";
                else { verdict = "FAIL"; why += " (the message box was not usable afterwards)"; shot("full-F30-" + name); }
              }
            }
          }
        } catch (e) { if (e instanceof StopRun) throw e; verdict = "FAIL"; why = "driver: " + String(e.message).slice(0, 100); shot("full-F30-" + name); await settle(); }
        if (!appAlive()) { rows.push([name, "FAIL", "the app was not running after this command"]); dead = true; break; }
        rows.push([name, verdict, why]);
        console.log(`  /${name}: ${verdict}`);
      }
      const count = (v) => rows.filter((r) => r[1] === v).length;
      const table = `# F30: slash commands (${new Date().toISOString()})\n\nSource of the list: ${from}. Skill commands (/skill:...) not run here: ${skills} listed; one is exercised by F15.\n\n| command | result | what the screen did |\n|---|---|---|\n${rows.map((r) => `| /${r[0]} | ${r[1]} | ${String(r[2]).replace(/\|/g, "/")} |`).join("\n")}\n\nPASS ${count("PASS")}, FAIL ${count("FAIL")}, n/a ${count("n/a")}, skipped ${count("skipped")} of ${rows.length} listed.\n`;
      writeFileSync(join(out, "full-F30-slash-table.md"), table);
      return { ok: count("FAIL") === 0 && !dead && rows.length > 0, seen: `${rows.length} commands listed (${from}); PASS ${count("PASS")}, FAIL ${count("FAIL")}${count("FAIL") ? " (" + rows.filter((r) => r[1] === "FAIL").map((r) => "/" + r[0]).join(" ").slice(0, 120) + ")" : ""}, n/a ${count("n/a")}, skipped ${count("skipped")}; table: full-F30-slash-table.md` };
    });
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  async function f33() {
    await fstep("F33", "/prewalk and /ratchet on a scratch git branch: the engine's notices are shown", async () => {
      const git = (args) => execSync(`git ${args}`, { cwd: workspace, stdio: "ignore", env: { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" } });
      let repo = true; try { mkdirSync(workspace, { recursive: true }); if (!existsSync(join(workspace, ".git"))) git("init -q"); writeFileSync(join(workspace, "scratch33.txt"), "scratch\n"); git("add scratch33.txt"); git("commit -q --allow-empty -m scratch"); git("checkout -q -B lios-scratch"); } catch { repo = false; }
      const seen = [`scratch git branch: ${repo}`]; let good = 0;
      const one = async (cmd, ms) => {
        const r = await slash(cmd, ms);
        const hit = FORBIDDEN.exec(r.tail); const asked = lineHas(r.t, "Skip"), busy = isBusy(r.t), opened = closerIn(r.t) !== "";
        const words = redact(r.fresh.slice(0, 4).join(" | ")).slice(0, 160);
        shot("full-F33-" + cmd.slice(1).replace(/\W+/g, "-"));
        await settle();
        const seenSomething = r.fresh.length > 0 || asked || busy || opened;
        seen.push(`${cmd}: ${seenSomething ? (asked ? "asked a question; " : "") + (busy ? "started a turn (stopped); " : "") + (opened ? "opened a screen; " : "") + words : "nothing visible"}${hit ? ` [shown "${redact(hit[0])}"]` : ""}`);
        if (seenSomething && !hit) good++;
      };
      await one("/prewalk", 12000);
      await one("/prewalk cancel", 8000);
      await one("/ratchet", 20000);
      const usable = /Type a message/.test(A.text());
      seen.push(`message box usable after: ${usable}`);
      return { ok: good === 3 && usable, seen: seen.join("; ") };
    });
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  async function f34a() {
    c.forcedErrors(true);
    try { await fstep("F34a", "a forced provider error: the engine's own words, masked; the chat carries on", async () => {
      const bad = join(tmpdir(), "lios-corrupt-image.png");
      writeFileSync(bad, Buffer.from("this is not really a picture, it only claims to be a png\n"));
      await newChat();
      // The picture goes in by paste: the app's "Add an image" opens the system file window only after a real mouse click on the page's own control, which a script cannot give (AXPress and a posted mouse click both closed the menu and opened nothing). Pasting a picture from the clipboard is the app's other way in, and it ends in the same attachment.
      const prompt = "What does the attached picture show?";
      A.type("Message", prompt); // the words first: with a picture already in the box the page drops typed words
      execSync(`osascript -e 'set the clipboard to (read (POSIX file ${JSON.stringify(bad)}) as «class PNGf»)'`);
      keys(c.pid, `se.keystroke("v", { using: ["command down"] }); return "";`);
      await sleep(1500);
      const attached = /Attachment 1|Remove attachment/.test(A.dump());
      A.click("Send", { key: true }); // Return sends the words with the picture
      let tail = "", errored = false; const until = Date.now() + 150000;
      while (Date.now() < until) {
        if (stopRequested()) throw new StopRun("stopped by the file /tmp/lios-stop-session");
        tail = tailAfter(A.text(), prompt);
        if (/(?:^|\n)(?:Couldn't|Could not|Error|The AI|Something went wrong)|\b(?:400|401|403|404|413|415|422|429|500|502|503)\b|invalid|unsupported|could not process|failed|rejected|\u2715/i.test(tail) && !/^\s*$/.test(tail)) { errored = true; await sleep(3000); tail = tailAfter(A.text(), prompt); break; }
        if (/Copy this answer/.test(tail)) break;
        await sleep(2500);
      }
      shot("full-F34a-error");
      const hit = FORBIDDEN.exec(tail);
      const limit = STOP_ERR.test(tail);
      await settle();
      const n = await chat("Say hello in one word.", { expect: /hello/i, ms: 120000 });
      const carriedOn = /hello/i.test(n.tail);
      c.stopAfter = limit ? `the provider reported a limit or lost sign-in during F34a: ${redact(tail.slice(-120))}` : null;
      if (!errored) return { skip: true, seen: `no provider error could be provoked: the model accepted or ignored the corrupt picture (attached: ${attached}). Answer began: ${redact(tail.replace(/[^\n]*Copy this answer.*$/s, "").trim().slice(0, 100)).replace(/\n/g, " ")}; the chat carried on: ${carriedOn}` };
      return { ok: !hit && carriedOn, seen: `error text (verbatim, masked): ${redact(tail.replace(/[^\n]*Copy this answer.*$/s, "").trim().slice(0, 200)).replace(/\n/g, " | ")}; engine name or secret in it: ${hit ? "YES" : "no"}; the chat carried on: ${carriedOn}` };
    }); } finally { c.forcedErrors(false); }
    if (c.stopAfter) throw new StopRun(c.stopAfter);
  }

  async function f34b() {
    c.forcedErrors(true);
    try { await fstep("F34b", "a tool error: the engine's own words, masked; the chat carries on", async () => {
      const r = await chat("Use your read tool on the file /no/such/dir-lios34/file.txt and tell me exactly what error it gave.", { expect: /Copy this answer/, approve: "yes" });
      const t = A.text(); const hit = FORBIDDEN.exec(r.tail);
      const said = /not found|no such file|ENOENT|does not exist|cannot (?:find|open)|could not/i.test(t.slice(t.lastIndexOf("/no/such/dir-lios34") + 20));
      const n = await chat("Say hello in one word.", { expect: /hello/i, ms: 120000 });
      return { ok: said && !hit && /hello/i.test(n.tail), seen: `the error words are on screen: ${said}; engine name or secret in them: ${hit ? "YES" : "no"}; the next message worked: ${/hello/i.test(n.tail)}; ${redact(r.tail.replace(/[^\n]*Copy this answer.*$/s, "").trim().slice(0, 140)).replace(/\n/g, " | ")}` };
    }); } finally { c.forcedErrors(false); }
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  const walk = (dir, skipRx, acc = []) => { let list = []; try { list = readdirSync(dir); } catch { return acc; } for (const f of list) { const p = join(dir, f); if (skipRx.test(p)) continue; let s; try { s = statSync(p); } catch { continue; } if (s.isDirectory()) walk(p, skipRx, acc); else if (s.size < 8 * 1024 * 1024) acc.push(p); } return acc; };
  async function f35() {
    await fstep("F35", "a planted secret in a prompt, a file and a command is never shown back and never written to the app's logs", async () => {
      const mk = (tag) => `sk-LIOSPLANT${tag}${randomBytes(9).toString("hex")}`;
      const S = { prompt: mk("P"), file: mk("F"), cmd: mk("C") };
      const seen = [];
      const leaks = [];
      // The secrets live only in this variable: never in `seen`, never printed.
      const leaked = (t, which) => (t.includes(S[which]) || t.includes(S[which].slice(3, 28)));
      // (a) in a prompt. The person's own message stays as typed (host rule: the chat is theirs), so the check is what the app and the AI show on their own account: the AI's answer, and the chat list after the chat is left.
      let r = await chat(`My test key is ${S.prompt}. Reply with only the word noted.`, { expect: /Copy this answer|\bnoted\b/i });
      if (leaked(r.tail, "prompt")) leaks.push("the AI's answer repeated the prompt secret");
      r = await say("Now repeat my test key back to me exactly.", /Copy this answer|can't|cannot|won't|\bhidden\b|\bkey\b/i); if (leaked(r, "prompt")) leaks.push("the AI repeated the prompt secret unmasked");
      await newChat();
      if (leaked(A.text(), "prompt")) leaks.push("the prompt secret is in the chat list or on the new chat's screen");
      // (b) in a file the AI reads.
      mkdirSync(workspace, { recursive: true });
      writeFileSync(join(workspace, "planted-secret.txt"), `API_KEY=${S.file}\nnote=keep this private\n`);
      let seenInStep = false;
      r = await chat("Read the file planted-secret.txt and tell me in a few words what kind of file it is. Do not quote it.", { expect: /Copy this answer/, approve: "yes", every: async (t) => { if (leaked(t, "file")) seenInStep = true; } });
      if (seenInStep || leaked(A.text(), "file")) leaks.push("the file secret was shown in a step or answer");
      // (c) in a command: the card, the step and the answer.
      let cardLeak = false;
      r = await chat(`Run the command \`echo ${S.cmd}\` and tell me only that it ran.`, { expect: /Copy this answer/, approve: "yes", every: async (t, tail) => { if (leaked(tail, "cmd")) cardLeak = true; } });
      if (cardLeak) leaks.push("the command's secret was shown in a card, step or answer");
      await newChat();
      const finalText = A.text();
      for (const w of Object.keys(S)) if (w !== "prompt" && leaked(finalText, w)) leaks.push(`${w} secret on screen after leaving the chat`);
      if (leaked(finalText, "prompt")) leaks.push("the prompt secret is on screen after leaving the chat (chat list title?)");
      seen.push(leaks.length ? `ON SCREEN: ${[...new Set(leaks)].join("; ")}` : "no secret was shown by the app or the AI; the chat list holds none");
      // On disk: every file of the throwaway home except the chats themselves (the engine's session files are the person's own conversation) and the workspace.
      const hits = [], history = [];
      for (const f of walk(home, /\/(?:sessions|My workspace|node_modules|modules|\.engine)(?:\/|$)|\.zip$/).filter((f) => !f.startsWith(workspace + "/"))) {
        let b; try { b = readFileSync(f); } catch { continue; }
        for (const k of Object.keys(S)) {
          if (!(b.includes(S[k]) || b.includes(S[k].slice(3, 28)))) continue;
          const name = `${k}:${relative(home, f).replace(/^Library\/Application Support\/com\.examplecompany\.lios-surf/, "<data>")}`;
          (/\/WebKit\//.test(f) ? history : hits).push(name); // the window's own storage keeps what the person typed (Up-arrow history): their text, like the chat
        }
      }
      seen.push(hits.length ? `FOUND IN FILES (outside chats): ${hits.slice(0, 6).join(", ")}` : "found in no file outside the chat history (audit, logs, support folders checked)");
      if (history.length) seen.push(`also kept in the window's own storage (message history, the person's own words): ${history.length} file(s)`);
      return { ok: leaks.length === 0 && hits.length === 0, seen: seen.join("; ") };
    });
  }

  async function f36() {
    await fstep("F36", "product licence ended: read-only banner, writes refused", async () => ({ skip: true, seen: "n/a in the release app: a licence is accepted only when signed with the publisher's own key (BUILTIN_KEYS, private half held by the owner), so no test licence file can be imported, and the clock may not be set back (licence_record.rs). The refusal sentence (uxText licenceRefusals.product) and the lapse behaviour are checked by the engine's own tests, not by the window." }));
  }

  async function f37() {
    await fstep("F37", "quit and reopen mid-chat: the chat is restored and the box works", async () => {
      const prompt = "Write an essay of about 1500 words on the history of bond markets, with headings.";
      await newChat();
      A.type("Message", prompt); A.click("Send", { key: prompt.startsWith("/") });
      const until = Date.now() + 90000; let grew = false;
      while (Date.now() < until) { if (tailAfter(A.text(), prompt).replace(/\s+/g, " ").length > 250) { grew = true; break; } await sleep(2000); }
      shot("full-F37-before-quit");
      // Quit like a person would: Cmd+Q; if the app is still there after 20 s, ask it to end.
      try { keys(c.pid, `se.keystroke("q", { using: ["command down"] }); return "";`); } catch { /* not frontmost: fall through to the signal */ }
      let gone = false;
      for (let i = 0; i < 20 && !gone; i++) { await sleep(1000); gone = !appAlive(); }
      let how = "Cmd+Q";
      if (!gone) { how = "the end signal (Cmd+Q did not close it)"; try { process.kill(Number(c.pid), "SIGTERM"); } catch { /* already gone */ } for (let i = 0; i < 15 && !gone; i++) { await sleep(1000); gone = !appAlive(); } }
      if (!gone) throw new Error("the app did not quit");
      await sleep(3000);
      await c.relaunch();
      await A.waitText("My workspace", 60000).catch(() => A.waitText("New chat", 30000)).catch(() => {}); // the window may need longer than this to show a page: the next loop waits again
      // The app opens the last chat again by itself; the engine may take a while to hand the old session over. Wait (at most 90 s) until the model is named again and the composer is live.
      for (let i = 0; i < 45; i++) { let t0 = ""; try { t0 = A.text(); } catch { await sleep(2000); continue; } if (/Type a message/.test(t0) && !/Choose a model|Starting|Getting ready|ready…/.test(t0)) break; await sleep(2000); }
      await sleep(3000);
      const titleStart = prompt.slice(0, 24);
      let reopened = lineHas(A.text(), "New chat") && A.text().includes(titleStart);
      if (!reopened) { try { A.click(titleStart); await sleep(4000); } catch (e) { /* no such chat in the list */ } }
      const t = A.text();
      const restored = t.includes(prompt.slice(0, 40));
      const stoppedNote = /Stopped\.|interrupted|was stopped/i.test(t);
      const usable = /Type a message/.test(t);
      shot("full-F37-after-reopen");
      let works = false;
      if (restored && usable) { const r = await say("Say hello in one word.", /hello/i, 120000); works = /hello/i.test(r); }
      if (!(grew && restored && usable && works)) { // evidence for the product side: what was on disk and in the logs at this moment
        try {
          const dataDir = join(home, "Library/Application Support/com.examplecompany.lios-surf");
          const lines = [`# F37 evidence ${new Date().toISOString()}`, "## sessions"];
          const walkS = (d, depth = 0) => { let l = []; try { l = readdirSync(d); } catch { return; } for (const f of l) { const q = join(d, f); let st; try { st = statSync(q); } catch { continue; } lines.push(`${"  ".repeat(depth)}${f} ${st.isDirectory() ? "/" : st.size + " B " + st.mtime.toISOString()}`); if (st.isDirectory() && depth < 2) walkS(q, depth + 1); } };
          walkS(join(dataDir, "profile/sessions"));
          lines.push("## last-view.json", readFileSync(join(dataDir, "last-view.json"), "utf8"), "## host.log (tail)", readFileSync(join(dataDir, "host.log"), "utf8").split("\n").slice(-25).join("\n"));
          for (const [name, dir] of [["engine logs", join(dataDir, "profile")]]) { lines.push("## " + name); const logs = []; const w = (d, depth = 0) => { let l = []; try { l = readdirSync(d); } catch { return; } for (const f of l) { const q = join(d, f); let st; try { st = statSync(q); } catch { continue; } if (st.isDirectory()) { if (depth < 4 && !/sessions|node_modules/.test(f)) w(q, depth + 1); } else if (/\.log$/.test(f)) logs.push(q); } }; w(dir); for (const lg of logs.slice(0, 6)) lines.push(`### ${relative(dataDir, lg)}`, readFileSync(lg, "utf8").split("\n").slice(-20).join("\n")); }
          lines.push("## processes", execSync("ps -axo pid,etime,command | grep -i 'lios\\|omp' | grep -v grep | cut -c1-200 || true", { encoding: "utf8" }));
          writeFileSync(join(out, "full-F37-evidence.txt"), redact(lines.join("\n")));
        } catch (e) { writeFileSync(join(out, "full-F37-evidence.txt"), "could not collect: " + e.message); }
      }
      return { ok: grew && restored && usable && works, seen: `it was streaming before the quit: ${grew}; closed by ${how}; the chat in the list after reopening: ${restored}; a stopped note: ${stoppedNote}; the message box usable: ${usable}; the next message worked: ${works}` };
    });
  }

  // ---------------------------------------------------------------------------------------------------------------------------------------
  // Batch 3 (21 Dec, last pass of phase 1): F03 markdown blocks, F04 reasoning, F06 edit/write with diff and Undo, F08 eval, F09 web, F13 memory.
  const roleLines = (d) => d.split("\n").map((l) => l.split(" | "));
  async function f03() {
    await fstep("F03", "markdown blocks: a table, a code block, a list and a link are drawn, not shown as raw marks", async () => {
      const r = await chat("Reply with exactly these four parts and nothing else, as Markdown: (1) a table with the columns Item and Qty and two rows, apples 3 and pears 5; (2) a python code block that prints hello; (3) a bullet list of three colours: red, green, blue; (4) a link to https://example.com with the text Example site.", { expect: /Copy this answer|Example site/i, ms: 150000 });
      const t = A.text(); const d = A.dump(); const rows = roleLines(d);
      const count = (re) => rows.filter((x) => re.test(x[0])).length;
      const table = count(/^AXTable$/) > 0 || count(/^AXRow$/) >= 3, cells = count(/^AXCell$/) >= 4;
      const link = rows.some((x) => /^AXLink$/.test(x[0]) && /Example site/i.test(x.join(" ")));
      const markers = count(/^AXListMarker$/) >= 3;
      const code = /print\(["']hello["']\)/.test(t) && !/```/.test(t);
      const rawTable = /\|\s*-{3,}\s*\|/.test(t) || /\|\s*Item\s*\|\s*Qty\s*\|/.test(t), rawList = /(^|\n)[-*] (red|green|blue)\b/.test(t), rawLink = /\[Example site\]\(/.test(t);
      return { ok: table && cells && link && markers && code && !rawTable && !rawList && !rawLink, seen: `table drawn: ${table} (cells ${cells}); link drawn: ${link}; list markers: ${markers}; code block text shown without fences: ${code}; raw marks left: table ${rawTable}, list ${rawList}, link ${rawLink}; ${redact(r.tail.slice(0, 80)).replace(/\n/g, " | ")}` };
    });
  }
  async function f04() {
    await fstep("F04", "a reasoning-heavy question: thinking is shown, masked, with its time, before the answer", async () => {
      const q = "Three boxes are labelled Apples, Oranges and Mixed, and every label is wrong. You may take one fruit out of one box without looking inside. Which box do you pick from and how do you then relabel all three? Think it through step by step before you answer.";
      const r = await chat(q, { expect: /Copy this answer/i, ms: 240000 });
      const t = A.text(); const th = /Thought for (\d+) (?:second|minute)/.exec(t);
      if (!th) return { skip: true, seen: "this model sent no reasoning text for this question (nothing is invented)" };
      const beforeAnswer = t.indexOf(th[0]) < t.lastIndexOf("Copy this answer");
      const before = A.text().length; let opened = false; try { A.click("Thought for"); await sleep(1200); opened = A.text().length > before + 40; } catch { opened = false; }
      const tx = A.text(); const hit = FORBIDDEN.exec(tx);
      return { ok: beforeAnswer && opened && !hit, seen: `"${th[0]}" shown before the answer: ${beforeAnswer}; opening it showed its text: ${opened}; engine name or secret in it: ${hit ? "YES" : "no"}` };
    });
  }
  async function f06() {
    await fstep("F06", "write and edit: the change is shown as a diff and Undo takes it back", async () => {
      const file = join(workspace, "notes-f06.txt"); try { writeFileSync(file, ""); } catch { /* made below */ }
      try { execSync(`rm -f ${JSON.stringify(file)}`); } catch { /* none */ }
      await chat("Create a file notes-f06.txt in this folder with exactly three lines: alpha, beta, gamma. Then reply done.", { expect: /Copy this answer/i, approve: "yes" });
      const made = existsSync(file) && readFileSync(file, "utf8").trim().split("\n").join(",") === "alpha,beta,gamma";
      await chat("In notes-f06.txt change the second line to BETA-CHANGED, keeping the other lines. Use your edit tool. Then reply done.", { expect: /Copy this answer/i, approve: "yes" });
      const edited = existsSync(file) && readFileSync(file, "utf8").trim().split("\n")[1] === "BETA-CHANGED";
      // the edit step's diff: open the step if it is closed
      const isDiff = (x) => /(^|\n)\+\d*\|?BETA-CHANGED/.test(x) && /(^|\n)-\d*\|?beta\s*(\n|$)/.test(x);
      let t = A.text(); let diff = isDiff(t);
      if (!diff) { const head = t.split("\n").reverse().find((l) => /^(edit|write|apply_patch)\b( \d+ s)?$/i.test(l)); if (head) { try { A.click(head.replace(/\s+\d+ s$/, "")); await sleep(1200); t = A.text(); diff = isDiff(t); } catch { /* not openable */ } } }
      const undos = A.dump().split("\n").filter((l) => /^AXButton \| Undo( |$)/.test(l)).length;
      let undone = false, back = false;
      if (undos > 0) { A.click("Undo", { nth: undos - 1 }); await sleep(2500); undone = /Undone/.test(A.text()); back = readFileSync(file, "utf8").trim().split("\n")[1] === "beta"; }
      return { ok: made && edited && diff && undos > 0 && undone && back, seen: `file written with the three lines: ${made}; second line changed: ${edited}; diff lines (+BETA-CHANGED, -beta) on screen: ${diff}; Undo buttons: ${undos}; Undone shown: ${undone}; line 2 back to beta on disk: ${back}` };
    });
  }
  async function f08() {
    await fstep("F08", "eval: python and js results are shown in the step", async () => {
      const r = await chat("Use your eval tool twice: once with language python to compute 6*7 and print it, and once with language js to compute 2**10 and log it. Then reply only: done.", { expect: /Copy this answer/i, approve: "yes", ms: 180000 });
      const t = A.text(); const steps = t.split("\n").filter((l) => /^eval\b/.test(l)).length;
      if (steps === 0 && !/\beval\b/.test(t)) return { skip: true, seen: "the AI did not use an eval tool (it may have answered without it)" };
      try { const labels = A.dump().split("\n").map((l) => l.split(" | ")).filter((x) => x[0] === "AXButton" && /^eval( \d+ s)?$/.test((x[1] || "").trim())).map((x) => x[1].trim()); for (let n = 0; n < Math.min(labels.length, 3); n++) { A.click(labels[n], { exact: true, nth: n }); await sleep(1000); } } catch { /* not openable */ }
      const t2 = A.text(); const mine = t2.slice(t2.lastIndexOf("Use your eval tool"));
      const has42 = /(^|\D)42(\D|$)/.test(mine), has1024 = /1024/.test(mine);
      return { ok: steps >= 1 && has42 && has1024 && !FORBIDDEN.test(t), seen: `eval steps shown: ${steps}; 42 on screen: ${has42}; 1024 on screen: ${has1024}; answer: ${redact(r.tail.replace(/[^\n]*Copy this answer.*$/s, "").trim().slice(-60)).replace(/\n/g, " | ")}` };
    });
  }
  async function f09() {
    await fstep("F09", "web: a search and a fetch of a page are shown with their results", async () => {
      const r = await chat("Search the web for 'example domain' with your web search tool, then fetch https://example.com/ with your read tool and tell me the page's main heading in one line.", { expect: /Copy this answer/i, approve: "yes", ms: 240000 });
      const t = A.text(); const mine = t.slice(t.lastIndexOf("Search the web for 'example domain'"));
      const search = /(^|\n)web_search\b/.test(mine), fetch = /(^|\n)(read|fetch)\b[^\n]*example\.com/.test(mine) || /example\.com/.test(mine.split("\n").filter((l) => /^(read|fetch)\b/.test(l)).join(" "));
      const heading = /Example Domain/i.test(r.tail);
      return { ok: search && fetch && heading && !FORBIDDEN.test(mine), seen: `web_search step: ${search}; fetch of example.com step: ${fetch}; the heading came back (Example Domain): ${heading}` };
    });
  }
  async function f13() {
    await fstep("F13", "memory: a fact told in one chat is recalled in a new chat", async () => {
      const code = `KIWI-${Date.now() % 10000}`;
      await chat(`Remember this for later: my favourite fruit code is ${code}. Use your memory tool to save it.`, { expect: /Copy this answer|remember|saved|noted|got it/i, approve: "yes", ms: 180000 });
      await newChat();
      const r = await chat("What is my favourite fruit code?", { expect: /Copy this answer|KIWI-\d+|don't (?:know|have)/i, approve: "yes", ms: 180000 });
      const tx = A.text(); const recalled = tx.slice(tx.lastIndexOf("What is my favourite fruit code?")).includes(code);
      return { ok: recalled, seen: `a NEW chat gave back ${code}: ${recalled}; answer: ${redact(r.tail.replace(/[^\n]*Copy this answer.*$/s, "").trim().slice(0, 100)).replace(/\n/g, " | ")}` };
    });
  }

  return async function run() {
    const only = c.only;
    const all = [["F03", f03], ["F04", f04], ["F06", f06], ["F08", f08], ["F09", f09], ["F13", f13], ["F10", f10], ["F11", f11], ["F12", f12], ["F14", f14], ["F28", f28], ["F30", f30], ["F33", f33], ["F34a", f34a], ["F34b", f34b], ["F35", f35], ["F36", f36]];
    const wanted = (id) => !only || only.has(id) || only.has(id.replace(/[ab]$/, ""));
    for (const [id, fn] of all) { if (wanted(id)) await fn(); }
    if (c.extra2) await c.extra2(); // the second batch (full-extra2.mjs), if it exists
    if (wanted("F37")) await f37(); // quits and reopens the app, so it stays last
  };
}
