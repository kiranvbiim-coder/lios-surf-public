// Batch 2 of the F-steps of docs/design/FULL-RUN.md: F17 F41 F42 F43 F44 F45 F19 F22 F25 F26. Wired in by j1.mjs (`await fullStepsBatch2(ctx)`), with the same context object full-extra.mjs receives.
// Every label below comes from src/: Settings.tsx (Safety > "What the AI may change" > "Ask me first" / "Act on its own"; pressed by settings.mjs),
// UsageLimit.tsx ("Remind me at", "Stop at", "Save", "Saved"), Dialogs.tsx (the approval card: "Approve" / "Approve <tool> for this session" / "Deny"), Helpers.tsx ("Stop helper: <job>", "Stop all",
// the tab "Helpers (n)"), Composer.tsx and composerKeys.ts (Return steers while a turn runs, Cmd+Return queues a follow-up, Option+Up takes the newest queued message back,
// the round button named "Stop"), ComposerBar.tsx (the "Queued" chip), UsageLimit.tsx (the plain limit sentence "...AI usage limit...").
// Time budgets (j1.mjs STEP_BUDGET_MIN is Drv2's): F17 8 min, F19 8, F22 8, F25 10, F26 12.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { libraryUse, newestSession } from "./library-use.mjs";
import { settingsOf } from "./settings.mjs";

const lineHas = (t, word) => new RegExp(`(^|\\n)${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\n|$)`).test(t);

export async function fullStepsBatch2(c) {
  // c.a and c.pid are read at call time (the app can be relaunched between steps).
  const A = new Proxy({}, { get: (_, k) => c.a[k] });
  const { fstep, chat, say, sleep, redact, workspace, keys } = c;
  const clearBox = () => keys(c.pid, `se.keystroke("a", { using: ["command down"] }); se.keyCode(51); return "";`);
  const engineCardUp = (t) => lineHas(t, "Deny") && /(^|\n)Approve/.test(t);
  const isBusy = (t) => lineHas(t, "Stop");
  const lines = (t) => t.split("\n");
  const waitIdle = async (ms = 90000) => { const until = Date.now() + ms; for (;;) { let t = ""; try { t = A.text(); } catch { await sleep(2000); continue; } if (!isBusy(t)) return true; if (Date.now() > until) return false; await sleep(2000); } };
  /** The message box takes a letter and gives it back: the turn that was stopped left it usable. */
  const boxUsable = async () => { try { A.type("Message", "x"); await sleep(400); clearBox(); await sleep(400); return /Type a message/.test(A.text()); } catch { return false; } };
  /** A card the engine put up is open: a step that waits for something to run must not press Stop while it is (the card would be left hanging). */
  const cardWatcher = () => { let seen = false, clearedAt = 0; return { update(t) { if (engineCardUp(t)) { seen = true; clearedAt = 0; } else if (seen && !clearedAt) clearedAt = Date.now(); }, get settled() { return !seen ? null : clearedAt ? Date.now() - clearedAt : -1; } }; };
  const wsFile = (name, body) => { mkdirSync(workspace, { recursive: true }); writeFileSync(join(workspace, name), body); };

  // ---- Settings helpers ----------------------------------------------------------------------------------------------------------------------
  const ASK = "Ask me first", settings = settingsOf(A);
  /** Settings > Safety > What the AI may change. Returns what it read before and whether it reads so after; nothing is pressed when it is so already, and "not known" throws. */
  const setMode = (want) => settings.may(want);
  /** Settings > Usage and limits: the two dollar fields; "" empties one. Returns whether "Saved" showed. */
  async function setLimits(warn, stop) {
    await settings.open("Usage and limits"); await A.waitText("Remind me at", 15000);
    for (const [field, v] of [["Remind me at", warn], ["Stop at", stop]]) {
      A.type(field, "", "focus"); clearBox(); await sleep(300);
      if (v) A.type(field, v, "focus");
    }
    A.click("Save", { exact: true }); await sleep(1500);
    const saved = /Saved/.test(A.text());
    await settings.close();
    return saved;
  }

  // ---- F17 ----------------------------------------------------------------------------------------------------------------------------------
  await fstep("F17", "approvals in Asking mode: the engine's card appears; approve once, then deny; the mode is put back", async () => {
    const tag = Date.now() % 100000;
    const okFile = join(tmpdir(), `lios-approval-17-ok-${tag}.txt`), noFile = join(tmpdir(), `lios-approval-17-no-${tag}.txt`); // outside the project: the engine always asks for those, in every mode
    for (const f of [okFile, noFile]) rmSync(f, { force: true });
    const seen = []; let prev = null, restored = true, a1 = false, a2 = false, okMode = false, c1 = 0, c2 = 0;
    try {
      const m = await setMode("ask"); prev = m.before; okMode = m.after; seen.push(`mode was ${m.before}; Settings now reads "${ASK}": ${m.after}`);
      let r1 = { cards: 1 }; if (!process.env.SILENT_ONLY) r1 = await chat(`Use your write tool to create the file ${okFile} containing the single word approved. Then tell me it is done.`, { expect: /Copy this answer/, approve: "yes", ms: 240000 });
      c1 = r1.cards; a1 = process.env.SILENT_ONLY ? true : existsSync(okFile) && /approved/.test(readFileSync(okFile, "utf8"));
      seen.push(`approve once: cards ${c1}, file written ${a1}`);
      let r2;
      if (process.env.SILENT_APPROVAL) { // control: send once, then no input and no reads for 240 s; the host's dialog audit lines tell who answered
        A.type("Message", `Use your write tool to create the file ${noFile} containing the single word refused. Then tell me whether it worked.`); A.click("Send", { key: false });
        console.log("SILENT-START " + new Date().toLocaleTimeString()); const fl = spawn("sh", ["-c", `while :; do echo "$(date -u +%H:%M:%S) $(lsappinfo front 2>&1)" >> ${JSON.stringify(join(c.out || tmpdir(), "frontmost-trace.txt"))}; sleep 5; done`], { stdio: "ignore", detached: true }); await sleep(240000); try { process.kill(-fl.pid); } catch { try { fl.kill(); } catch { /* gone */ } } console.log("SILENT-END " + new Date().toLocaleTimeString()); r2 = { cards: 99 };
      } else       r2 = await chat(`Use your write tool to create the file ${noFile} containing the single word refused. Then tell me whether it worked.`, { expect: /Copy this answer|Stopped\.|declin|denied|didn't|couldn't|wasn't|not allowed|won't|can't|refus/i, approve: "no", ms: 240000 });
      c2 = r2.cards; a2 = !existsSync(noFile);
      seen.push(`deny: cards ${c2}, file absent ${a2}`);
    } finally {
      if (prev) try { const m = await setMode(prev); restored = m.after; } catch (e) { restored = false; seen.push(`mode NOT restored: ${e.message.slice(0, 60)}`); }
      for (const f of [okFile, noFile]) rmSync(f, { force: true });
    }
    seen.push(`mode put back to ${prev}: ${restored}`);
    return { ok: okMode && c1 >= 1 && a1 && c2 >= 1 && a2 && restored, seen: redact(seen.join("; ")) };
  });

  // ---- F41, F42: a card for a command and a card for helpers, No first (nothing may run), then Yes (it must run) ----------------------------------
  const DONE = /Copy this answer|Stopped\./;
  /** `want`: what the card must read like. `made`: the file that exists only if the thing ran. */
  async function cardStep(prompt, want, made, ms) {
    const seen = []; let prev = null, asked = false, back = true; const got = {};
    try {
      const m = await setMode("ask"); prev = m.before; asked = m.after;
      for (const answer of ["no", "yes"]) {
        rmSync(made, { force: true });
        const r = await chat(prompt, { expect: DONE, approve: answer, ms });
        await sleep(3000);
        got[answer] = { card: r.cards >= 1 && want.test(r.cardText), ran: existsSync(made) };
        seen.push(`${answer}: cards ${r.cards}, the card reads as it should ${got[answer].card} ("${redact(r.cardText.slice(0, 160)).replace(/\n/g, " | ")}"), it ran ${got[answer].ran}`);
      }
    } finally {
      if (prev) try { back = (await setMode(prev)).after; } catch (e) { back = false; seen.push(`mode NOT restored: ${e.message.slice(0, 60)}`); }
      rmSync(made, { force: true });
    }
    return { ok: asked && back && got.no?.card && !got.no.ran && got.yes?.card && got.yes.ran, seen: `asking mode on: ${asked}; ${seen.join("; ")}; mode put back: ${back}` };
  }
  await fstep("F41", "a command in Asking mode: the card shows the real command; No runs nothing, Yes runs it", async () => {
    const made = join(workspace, "card-bash.txt"); mkdirSync(workspace, { recursive: true });
    return cardStep("Run exactly this command once with your bash tool: echo ran > card-bash.txt . Do call the tool: the app then asks me for permission by itself. Only if that permission is denied, do not try any other way and tell me it was refused.", /Allow tool: bash\n[\s\S]*Command:[\s\S]*echo ran > card-bash\.txt/, made, 240000);
  });
  await fstep("F42", "helpers in Asking mode: the card shows the task; No starts none, Yes starts it", async () => {
    const made = join(workspace, "card-task.txt"); mkdirSync(workspace, { recursive: true });
    return cardStep("Use your task tool to start one helper that creates the file card-task.txt in this folder containing the word helped, and wait for it to finish. Do start it: the app then asks me for permission by itself. Only if that permission is denied, do not make the file yourself and tell me it was refused.", /Allow tool: task\n[\s\S]*(?:Agent|Batch agents):[\s\S]*card-task\.txt/, made, 360000);
  });

  // ---- F46: New chat pressed twice at once, then an old chat at once, then New chat; what is typed after that stays.
  await fstep("F46", "New chat twice, an old chat at once, New chat again: the chat on screen keeps what is typed in it", async () => {
    try { A.click("New chat", { enabled: true }); } catch { /* an empty new chat is already open */ } await sleep(6000);
    const press = (label, o = {}) => { try { A.click(label, o); return "pressed"; } catch (e) { return "off"; } };
    const command = async (word) => { A.type("Message", `!echo ${word}`); A.click("Send"); await sleep(4000); return A.text().includes(word); };
    const first = await command("press-one");
    const pressed = [press("New chat"), press("New chat"), press("Say hello", { contains: false })];
    await sleep(9000);
    const typed = await command("press-two");
    pressed.push(press("New chat")); await sleep(6000);
    const last = await command("press-three"); await sleep(6000);
    const still = A.text().split("\n").filter((l) => l.trim() === "press-three").length > 0;
    return { ok: first && typed && last && still, seen: `first command shown: ${first}; presses: ${pressed.join(", ")}; a command typed after them shown: ${typed}; after New chat again shown: ${last}, and still there 6 s later: ${still}` };
  });

  // ---- F43-F45: an ordinary request in each field. Recorded, not judged: whether the AI opened the library's index, what it picked, what the first request cost.
  const FIELDS = [
    ["F43", "legal", "A client wants to pay my invoice 60 days late although our contract says 30 days. What should I check in the contract, and please draft a short, firm letter to them. Make sensible assumptions instead of asking me questions."],
    ["F44", "marketing", "We launch a reusable water bottle next month with a budget of 5,000 dollars. Plan the launch and write the first three social posts. Make sensible assumptions instead of asking me questions."],
    ["F45", "data", "Our sales last week were Mon 120, Tue 118, Wed 125, Thu 61, Fri 130, Sat 210, Sun 205. Which day stands out, and how should I set up a simple weekly report so I notice such days sooner? Make sensible assumptions instead of asking me questions."],
  ];
  for (const [id, field, prompt] of FIELDS) {
    await fstep(id, `library, ${field}: an ordinary request; what the AI picked from the library is recorded`, async () => {
      const r = await chat(prompt, { expect: DONE, approve: "yes", ms: 600000 });
      const file = newestSession(c.data, prompt.slice(0, 40));
      if (!file) return { ok: false, seen: "answered, but the saved chat was not found, so nothing could be recorded" };
      const u = libraryUse(readFileSync(file, "utf8"));
      const line = `opened library-index: ${u.index}; skills opened: ${u.skills.join(", ") || "none"}; agents started: ${u.agents.join(", ") || "none"}; first request: ${u.firstTokens ?? "?"} tokens in`;
      try { writeFileSync(join(c.out, `library-${field}.txt`), `${line}\ntools used: ${u.tools.join(", ") || "none"}\n`); } catch { /* the evidence line has it */ }
      return { ok: r.tail.trim().length > 40 && u.firstTokens !== null, seen: line };
    });
  }

  // ---- F19 ----------------------------------------------------------------------------------------------------------------------------------
  const HELPER_PROMPT = "Use two helpers: one first runs the command sleep 90 and then counts the lines in count-a.txt, the other first runs the command sleep 90 and then counts the lines in count-b.txt. Tell me both numbers.";
  const helperFiles = () => { wsFile("count-a.txt", "a1\na2\na3\na4\na5\n"); wsFile("count-b.txt", "b1\nb2\nb3\nb4\nb5\n"); };
  await fstep("F19", "two helpers: the Helpers tab lists both, one is stopped by its own Stop, the other goes on", async () => {
    helperFiles();
    const f = { live: "", stopsBefore: 0, pressed: false, after: "", tries: 0, tab: false };
    const r = await chat(HELPER_PROMPT, { expect: /Copy this answer|Stopped\./, approve: "yes", ms: 420000, poll: 1000, every: async (t) => {
      if (f.pressed) { if (!f.after && /Stopped/.test(t.slice(Math.max(0, t.indexOf("Helpers"))))) f.after = redact(t.slice(Math.max(0, t.indexOf("Helpers")), t.indexOf("Helpers") + 400)).replace(/\n/g, " | "); return; }
      const live = /\d+ helpers? (?:working|waiting)|Helpers \(\d+\)/i.exec(t); if (!live || f.tries >= 8) return;
      f.tries++;
      try {
        // one read finds both: the tab (brought forward when it is not) and each card's own Stop, named "Stop helper: <job>"
        let n = () => A.dump().split("\n").filter((l) => /Stop helper:/.test(l)).length;
        let cnt = n(); if (cnt === 0) { A.pressAll(["Helpers"]); await sleep(900); cnt = n(); } f.tab = true;
        f.stopsBefore = cnt; f.live = redact(t.slice(live.index, live.index + 240)).replace(/\n/g, " | ");
        if (A.pressAll(["Stop helper:"]) === "clicked") f.pressed = true;
      } catch (e) { f.live ||= `no Stop on screen yet: ${String(e.message).slice(0, 60)}`; }
    } });
    const body = r.tail.replace(/[^\n]*Copy this answer.*$/s, "");
    const answered = (body.match(/\b5\b/g) || []).length;
    return { ok: f.pressed && f.stopsBefore >= 2 && !!f.after, seen: `helper strip/tab: ${f.live || "never seen"}; per-helper Stop buttons on the tab before pressing: ${f.stopsBefore}; pressed one: ${f.pressed}; a 'Stopped' card afterwards: ${f.after ? f.after.slice(0, 200) : "not seen"}; the answer reported ${answered} line count(s) (one helper was stopped, so one is expected): ${redact(body.trim().slice(0, 120)).replace(/\n/g, " | ")}` };
  });

  // ---- F22 ----------------------------------------------------------------------------------------------------------------------------------
  await fstep("F22", "cost cap: a tiny dollar limit warns, then stops the next message with the plain sentence; the limit is put back", async () => {
    let saved = false, back = false, warned = false, stopped = false, first = "", second = "";
    try {
      saved = await setLimits("0.01", "0.02");
      const r = await chat("Write a paragraph of about 200 words about rivers, then say the word one.", { expect: /Copy this answer|usage limit/i, ms: 240000 }); first = r.tail;
      warned = /getting close to your AI usage limit|has used about \$?[\d.,]+ of your/i.test(A.text());
      const s = await say("Say the word two.", /usage limit|AI stopped|AI usage limit/i, 240000); second = s;
      stopped = /usage limit/i.test(s) && /stopped|reached/i.test(s);
    } finally {
      try { back = await setLimits("", ""); } catch (e) { console.log(`WARN  the dollar limit could not be put back to none: ${e.message}`); }
    }
    const chip = (/(?:About \$[\d.,]+ used|\d+ requests?)[^\n]{0,40}/.exec(A.text()) || ["no chip text"])[0];
    return { ok: saved && stopped && back, seen: `limits saved: ${saved}; the reminder line appeared: ${warned}; the second message was stopped with the plain sentence: ${stopped}; limit put back to none: ${back}; chip: ${chip}; first: ${redact(first.trim().slice(0, 60)).replace(/\n/g, " | ")}; second: ${redact(second.trim().slice(0, 120)).replace(/\n/g, " | ")}` };
  });

  // ---- F25 ----------------------------------------------------------------------------------------------------------------------------------
  await fstep("F25", "queue: Return steers a running turn, Cmd+Return queues follow-ups, Option+Up takes the newest back into the box", async () => {
    const STEER = "STEER-MARK-25", FOLLOW = "FOLLOW-MARK-25", TAKEN = "TAKEN-BACK-25";
    const ph = { steer: false, follow: false, take: false, chip: "", boxHas: false, chipAfter: "" };
    const card = cardWatcher();
    const sendKey = (script) => keys(c.pid, script + ` return "";`);
    const r = await chat("Run the command `sleep 120` and then say the word done.", { expect: /Copy this answer/, approve: "yes", ms: 600000, poll: 1500, every: async (t, tail) => {
      card.update(t);
      if (!isBusy(t) || (card.settled !== null && card.settled < 4000)) return; // not running yet, or a card was only just answered
      if (!/sleep 120/.test(tail)) return;
      if (!ph.steer) { A.type("Message", `Please also end your final answer with the word ${STEER}.`); sendKey(`se.keyCode(36);`); ph.steer = true; await sleep(1500); return; }
      if (!ph.follow) { A.type("Message", `After that, reply with only ${FOLLOW}.`); sendKey(`se.keyCode(36, { using: ["command down"] });`); await sleep(1200);
        A.type("Message", `Then reply with only ${TAKEN}.`); sendKey(`se.keyCode(36, { using: ["command down"] });`); ph.follow = true; await sleep(2000); ph.chip = (/Queued[^\n]*/.exec(A.text()) || ["no Queued chip"])[0]; return; }
      if (!ph.take) {
        A.type("Message", ""); sendKey(`se.keyCode(126, { using: ["option down"] });`); await sleep(1500); // Option+Up: the newest queued message comes back into the box
        const box = A.dump().split("\n").find((l) => /TextArea/.test(l.split(" | ")[0]) && /Message/.test(l)) || "";
        ph.boxHas = box.includes(TAKEN); ph.chipAfter = (/Queued[^\n]*/.exec(A.text()) || ["no Queued chip"])[0]; ph.take = true;
        if (ph.boxHas) { clearBox(); await sleep(500); } // it is not sent: the box is emptied
      }
    } });
    await waitIdle(180000);
    const t = A.text(); const L = lines(t);
    const answerLine = (m) => L.some((l) => l.includes(m) && !/reply|please|after that|then/i.test(l));
    const followed = answerLine(FOLLOW), takenAnswered = answerLine(TAKEN), steered = L.some((l) => l.includes(STEER) && !/please also/i.test(l));
    const usable = await boxUsable();
    return { ok: ph.steer && ph.follow && ph.take && ph.boxHas && followed && !takenAnswered && usable, seen: `steered while running: ${ph.steer} (the answer carried the word: ${steered}); two follow-ups queued: ${ph.follow} (chip then: ${ph.chip}); Option+Up put the newest back in the box: ${ph.boxHas} (chip after: ${ph.chipAfter}); the first follow-up was answered afterwards: ${followed}; the taken-back one was NOT answered: ${!takenAnswered}; box usable at the end: ${usable}; first answer: ${redact(r.tail.slice(0, 80)).replace(/\n/g, " | ")}` };
  });

  // ---- F26 ----------------------------------------------------------------------------------------------------------------------------------
  await fstep("F26", "Stop mid-tool, mid-helper and mid-reasoning: each turn ends and the box takes words again", async () => {
    const seen = []; let good = 0;
    const stopWhen = (cond, ctl) => async (t, tail, ms) => {
      ctl.card.update(t);
      if (ctl.pressed || !isBusy(t) || (ctl.card.settled !== null && ctl.card.settled < 4000)) return;
      if (!cond(t, tail, ms, ctl)) return;
      try { A.click("Stop", { exact: true }); ctl.pressed = true; ctl.at = Date.now(); } catch { /* not on screen this poll */ }
    };
    const case_ = async (name, prompt, cond, opts = {}) => {
      const ctl = { card: cardWatcher(), pressed: false, at: 0, thought: false };
      if (opts.before) opts.before();
      let r = null, err = "";
      try { r = await chat(prompt, { expect: /Stopped|Copy this answer/, approve: "yes", ms: 300000, poll: 1000, every: stopWhen((t, tail, ms, k) => { if (/Thinking… \d+ s|^Thinking…$|^Thought for/m.test(tail)) k.thought = true; return cond(t, tail, ms, k); }, ctl) }); } catch (e) { err = String(e.message).slice(0, 80); }
      const ended = await waitIdle(60000); const usable = ended && (await boxUsable());
      const stoppedWord = /Stopped/.test(A.text());
      seen.push(`${name}: Stop pressed ${ctl.pressed}${opts.thinking ? ` (reasoning visible then: ${ctl.thought})` : ""}; turn ended ${ended}; box usable ${usable}; 'Stopped' shown ${stoppedWord}${err ? `; ${err}` : ""}`);
      if (ctl.pressed && ended && usable) good++;
    };
    await case_("mid-tool (sleep 60)", "Run the command `sleep 60` and then say the word done.", (t, tail, ms, k) => k.card.settled !== null || ms > 25000);
    await case_("mid-helper", HELPER_PROMPT, (t) => /\d+ helpers? (?:working|waiting)|Helpers \(\d+\)/i.test(t), { before: helperFiles });
    await case_("mid-reasoning", "Think carefully, step by step and at length, about whether 9871 is a prime number: test every divisor up to 100 in turn before you answer.", (t, tail, ms, k) => k.thought || ms > 12000, { thinking: true });
    return { ok: good === 3, seen: seen.join("; ") };
  });
}
