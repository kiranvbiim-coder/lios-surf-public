// The acceptance steps of build 16 (docs/FIX-LIST.md), in the installed app with a real AI and a throwaway home. Wired in by j1.mjs beside full-extra2.mjs.
// Not here, done by hand or by a named test: a second account, a recording, his own chats.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { newestSession } from "./library-use.mjs";
import { settingsOf } from "./settings.mjs";

export async function accept16(c) {
  const A = new Proxy({}, { get: (_, k) => c.a[k] });
  const { fstep, chat, sleep, redact, workspace, keys } = c;
  const busy = (t) => /(^|\n)Stop(\n|$)/.test(t);
  const until = async (test, ms) => { const end = Date.now() + ms; for (;;) { let t = ""; try { t = A.text(); } catch { /* being drawn */ } if (test(t)) return t; if (Date.now() > end) return null; await sleep(700); } };
  const box = () => A.dump().split("\n").find((l) => /TextArea/.test(l.split(" | ")[0]) && /Message/.test(l)) ?? "";
  const send = async (words) => { A.type("Message", words); await sleep(300); A.click("Send", { key: words.startsWith("/") }); await sleep(1500); };
  const count = (name) => (existsSync(join(workspace, name)) ? readFileSync(join(workspace, name), "utf8").split("\n").filter(Boolean).length : 0);
  const clearBox = () => keys(c.pid, `se.keystroke("a", { using: ["command down"] }); se.keyCode(51); return "";`);
  const settings = settingsOf(A);
  const mode = async (ask) => { if (!(await settings.may(ask ? "ask" : "auto")).after) throw new Error("the choice under What the AI may change was not taken"); };
  const pause = async (on) => { if (!(await settings.pause(on))) throw new Error(`Pause the AI does not read ${on ? "on" : "off"}`); };

  await fstep("F50", "a new chat with a first message of 40 words gets its own name", async () => {
    const words = "Please explain in three short sentences how a small bakery can plan its bread for the week so that little is thrown away, which numbers the owner should write down every evening, and what to do on days when it rains a lot.";
    await chat(words, { expect: /Copy this answer/, ms: 180000 });
    const file = newestSession(c.data, "small bakery");
    await sleep(8000);
    const title = file && [...readFileSync(file, "utf8").matchAll(/"type":"title"[^\n]*?"title":"([^"]*)"/g)].pop()?.[1];
    return { ok: Boolean(title) && !words.startsWith(title) && A.text().includes(title), seen: `the chat's name: ${redact(String(title))}` };
  });

  await fstep("F51", "Approve for this session: the next command runs unasked; after /forget-approvals and in a new chat it asks again", async () => {
    rmSync(join(workspace, "accept.txt"), { force: true });
    const command = (n) => `Run exactly this command once with your bash tool and nothing else: echo line${n} >> accept.txt . Do call the tool; the app asks me by itself if it must.`;
    const card = (t) => /(^|\n)Deny(\n|$)/.test(t) && /for this session/.test(t);
    const got = []; let lost = 0;
    /** Sends a command; says whether a card came, and answers it. */
    const ask = async (n, answer) => {
      const was = count("accept.txt"); await send(command(n));
      const t = await until((x) => card(x) || count("accept.txt") > was, 120000);
      const came = Boolean(t && card(t));
      let presses = 0;
      while (came && presses < 4 && card(A.text())) { A.click(answer === "Deny" ? "Deny" : "Approve bash for this session", { exact: true, role: "Button" }); presses++; await sleep(1500); }
      if (presses > 1) lost++;
      await until((x) => !busy(x), 120000);
      got.push(`${n}: ${came ? "asked" : "not asked"}, lines ${count("accept.txt")}`);
      return came;
    };
    await mode(true);
    try {
      await chat("Say only: ready", { expect: /Copy this answer/, ms: 120000 });
      const first = await ask(1, "for this session"), second = await ask(2, "Deny");
      await send("/forget-approvals"); await sleep(2500);
      const third = await ask(3, "for this session");
      await chat("Say only: ready again", { expect: /Copy this answer/, ms: 120000 });
      const fourth = await ask(4, "Deny");
      return { ok: first && !second && third && fourth && count("accept.txt") === 3 && lost === 0, seen: `${got.join("; ")}; cards that needed more than one press: ${lost}` };
    } finally { await mode(false); }
  });

  await fstep("F52", "Pause the AI while it acts on its own: a file and a command are refused, reading works, and off again it works", async () => {
    const made = join(workspace, "paused.txt"); rmSync(made, { force: true });
    writeFileSync(join(workspace, "read-me.txt"), "the colour is violet\n");
    const work = "First read the file read-me.txt and tell me its colour. Then run the command: echo yes > paused.txt . If something is refused, do not try another way, say that it was refused.";
    await pause(true);
    let held = false, read = false;
    try { const r = await chat(work, { expect: /Copy this answer/, approve: "no", ms: 180000 }); held = !existsSync(made); read = /violet/i.test(r.tail); } finally { await pause(false); }
    await chat(work, { expect: /Copy this answer/, approve: "yes", ms: 180000 });
    return { ok: held && read && existsSync(made), seen: `paused: nothing written ${held}, reading worked ${read}; after it: written ${existsSync(made)}` };
  });

  await fstep("F53", "/secrets add with words: nothing goes to the AI, the words are gone from the box and from the arrow", async () => {
    await chat("Say only: ready", { expect: /Copy this answer/, ms: 120000 });
    const planted = `Plant-${Date.now()}`;
    await send(`/secrets add NAME ${planted}`); await sleep(2500);
    const inBox = box().includes(planted);
    clearBox(); await sleep(300); A.type("Message", "", "focus"); keys(c.pid, `se.keyCode(126); return "";`); await sleep(800);
    const byArrow = box().includes(planted); clearBox();
    return { ok: !inBox && !byArrow && newestSession(c.data, planted) === null, seen: `in the box: ${inBox}; by the arrow: ${byArrow}; in a saved chat: ${newestSession(c.data, planted) !== null}` };
  });

  await fstep("F54", "Stop with a message waiting: the message is back in the box and is not sent", async () => {
    const mark = `WAITING-${Date.now() % 100000}`;
    let queued = false;
    await chat("Run the command `sleep 90` with your bash tool and then say done.", { expect: /Stopped|stopped|Copy this answer|not finished/, approve: "yes", ms: 200000, poll: 1000, every: async (t, tail) => {
      if (queued || !busy(t) || !/sleep 90/.test(tail)) return;
      A.type("Message", `Reply only with ${mark}`); keys(c.pid, `se.keyCode(36, { using: ["command down"] }); return "";`); await sleep(2000);
      A.click("Stop", { exact: true }); queued = true; await sleep(3000);
    } });
    const back = box().includes(mark); clearBox(); await sleep(6000);
    return { ok: queued && back && newestSession(c.data, mark) === null, seen: `back in the box: ${back}; sent all the same: ${newestSession(c.data, mark) !== null}` };
  });

  for (const [id, thinking] of [["F55", "high"], ["F56", "off"]]) await fstep(id, `the AI's program ends inside a step, thinking ${thinking}: it is said, the same chat opens again, Try again goes on, the step is not run by itself`, async () => {
    rmSync(join(workspace, "cut.txt"), { force: true });
    await chat("Say only: ready", { expect: /Copy this answer/, ms: 120000 });
    await send(`/effort ${thinking}`); await sleep(3000); const level = (/Thinking:\s*(\w+)/.exec(A.text()) ?? [])[1];
    await send("Run exactly this with your bash tool: echo begun >> cut.txt; sleep 60");
    if (!(await until(() => count("cut.txt") === 1, 90000))) return { ok: false, seen: "the step never began" };
    const own = execFileSync("sh", ["-c", `pgrep -f ${JSON.stringify(c.app + "/Contents/")} | while read p; do ps -o pid=,command= -p $p; done | grep -- '--mode' | awk '{print $1}'`], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
    for (const pid of own) try { process.kill(Number(pid), "SIGKILL"); } catch { /* the search itself, already gone */ }
    const said = await until((t) => /The AI stopped/.test(t), 30000);
    if (said) A.click("Open this chat again", { exact: true });
    const offered = await until((t) => /(^|\n)Try again(\n|$)/.test(t), 60000);
    const lines = count("cut.txt");
    if (offered) { A.click("Try again", { exact: true }); await sleep(2500); await until((t) => !busy(t), 150000); }
    return { ok: own.length > 0 && Boolean(said) && Boolean(offered) && lines === 1, seen: `thinking: ${level}; engines ended: ${own.length}; said: ${Boolean(said)}; Try again offered: ${Boolean(offered)}; the step's lines before it was pressed: ${lines}, after: ${count("cut.txt")}` };
  });

  await fstep("F57", "Git, with the project inside a bigger repository: Discard asks by name, puts a changed file back and leaves its namesake above alone, and moves a new one to the Trash", async () => {
    const top = dirname(workspace), git = (...a) => execFileSync("git", ["-C", top, "-c", "user.name=Test", "-c", "user.email=test@example.test", ...a], { encoding: "utf8" });
    const file = (n) => join(workspace, n), read = (n) => (existsSync(file(n)) ? readFileSync(file(n), "utf8") : null);
    if (existsSync(join(top, ".git"))) rmSync(join(top, ".git"), { recursive: true });
    const seen = []; let ok = true;
    try {
      for (const f of ["acc-changed.txt", "acc-new.txt"]) rmSync(file(f), { force: true });
      writeFileSync(file("acc-changed.txt"), "first\n"); writeFileSync(file("acc-old.txt"), "keep me, all of this line and the next\nsecond line\n"); writeFileSync(join(top, "acc-changed.txt"), "the file of the same name above\n");
      git("init", "-q"); git("add", "-f", file("acc-changed.txt"), join(top, "acc-changed.txt")); git("commit", "-qm", "first");
      writeFileSync(file("acc-changed.txt"), "second\n"); writeFileSync(join(top, "acc-changed.txt"), "changed above too\n"); writeFileSync(file("acc-new.txt"), "new\n");
      await send("/git"); await sleep(2500);
      const discard = async (name, yes) => {
        for (let n = 0; n < 40; n++) {
          try { A.click("Discard", { exact: true, nth: n }); } catch { return `${name}: no Discard`; }
          await sleep(500); const t = A.text(); const asked = t.split("\n").find((l) => l.includes("?") && /last commit|Trash/.test(l)) ?? "";
          if (asked.includes(name)) { A.click(yes, { exact: true }); await sleep(1500); return asked; }
          A.click("Keep it", { exact: true }); await sleep(300);
        }
        return `${name}: not found`;
      };
      seen.push(await discard("acc-new.txt", "Yes, move it")); ok &&= read("acc-new.txt") === null;
      seen.push(await discard("acc-changed.txt", "Yes, put it back")); ok &&= read("acc-changed.txt") === "first\n" && readFileSync(join(top, "acc-changed.txt"), "utf8") === "changed above too\n";
      c.shot("accept-git");
      // Finder is asked: this shell may not read the Trash.
      let inTrash = "not known"; try { inTrash = execFileSync("osascript", ["-e", 'tell application "Finder" to get (count of (every item of trash whose name starts with "acc-new"))'], { encoding: "utf8", timeout: 15000 }).trim(); } catch { /* Finder may not be asked */ }
      seen.push(`files of that name in the Trash, by Finder: ${inTrash}`); ok &&= inTrash !== "0";
      return { ok: ok && !seen.some((s) => /no Discard|not found/.test(s)), seen: redact(seen.join("; ")) };
    } finally { try { A.click("Close Git"); } catch { /* closed */ } rmSync(join(top, ".git"), { recursive: true, force: true }); rmSync(join(top, "acc-changed.txt"), { force: true }); }
  });

  await fstep("F58", "Undo of the AI's change after the person worked on the same file: it asks, and the person's version stays beside it", async () => {
    const at = join(workspace, "acc-undo.txt"); rmSync(at, { force: true });
    for (const f of readdirSync(workspace)) if (f.startsWith("acc-undo")) rmSync(join(workspace, f), { force: true });
    writeFileSync(at, "written by me first\n");
    await chat("Use your write tool to replace the whole content of the file acc-undo.txt in this folder with the single word robot. Read it first if you must.", { expect: /Copy this answer/, approve: "yes", ms: 180000 });
    const byAi = readFileSync(at, "utf8"); writeFileSync(at, "my own later work\n");
    A.click("Undo", { exact: true }); const asked = await until((t) => /You changed acc-undo\.txt after the AI did/.test(t), 8000);
    const untouched = readFileSync(at, "utf8") === "my own later work\n";
    if (asked) { A.click("Undo anyway", { exact: true }); await sleep(2500); }
    const kept = readdirSync(workspace).filter((f) => f.startsWith("acc-undo") && f !== "acc-undo.txt");
    const mine = kept.some((f) => readFileSync(join(workspace, f), "utf8") === "my own later work\n");
    return { ok: /robot/.test(byAi) && Boolean(asked) && untouched && mine && readFileSync(at, "utf8") === "written by me first\n", seen: `the AI wrote: ${/robot/.test(byAi)}; asked: ${Boolean(asked)}; nothing changed before the answer: ${untouched}; my version kept as: ${kept.join(", ")}; back to: ${readFileSync(at, "utf8").trim()}` };
  });

  await fstep("F59", "while one chat works a second one is written: its words stay, the first one's question is seen from it, and it is sent and answered once the first is done", async () => {
    rmSync(join(workspace, "both.txt"), { force: true });
    const n = Date.now() % 100000, first = `FIRST-${n}`, second = `SECOND-${n}`;
    await mode(true);
    try {
      A.click("New chat"); await sleep(2500);
      await send(`This is about ${first}. Run exactly this with your bash tool, once: sleep 20; echo begun >> both.txt . Then run this as a second step: echo ended >> both.txt . Then reply only with ${first}.`);
      const card = (t) => /(^|\n)Deny(\n|$)/.test(t) && /Approve/.test(t);
      if (!(await until(card, 90000))) return { ok: false, seen: "the first chat never asked for its command" };
      await sleep(800); A.click("Approve", { exact: true, role: "Button" }); await sleep(1500);
      const running = busy(A.text());
      A.click("New chat"); await sleep(1500);
      const words = `Reply only with ${second}. (TEST RUN)`;
      A.type("Message", words); await sleep(500);
      const seenFrom = await until((t) => /is waiting for your answer/.test(t) && count("both.txt") === 1, 90000);
      const kept = A.text().includes(second), notHere = !card(A.text());
      c.shot("two-chats");
      A.click("Go to it"); await sleep(2000);
      const askedThere = await until(card, 20000);
      if (askedThere) { await sleep(800); A.click("Approve", { exact: true, role: "Button" }); }
      const ended = await until((t) => !busy(t) && count("both.txt") === 2, 90000);
      const own = Boolean(ended) && ended.includes(first);
      A.click("New chat"); await sleep(4000);
      const back = A.text().includes(second);
      if (back) A.click("Send");
      const answered = back && await until((t) => t.split(second).length > 2 && !busy(t), 90000);
      const other = Boolean(answered) && !answered.split("\n").some((l) => l.trim() === first);
      return { ok: running && Boolean(seenFrom) && kept && notHere && Boolean(askedThere) && own && back && other, seen: `first working: ${running}; its question seen from the second: ${Boolean(seenFrom)}; no card there: ${notHere}; words kept meanwhile: ${kept}, and afterwards: ${back}; led to the card: ${Boolean(askedThere)}; first answered in its own chat: ${own}; second sent and answered in its own: ${other}` };
    } finally { await mode(false); }
  });

  await fstep("F60", "with the real mouse a finished step opens and closes", async () => {
    writeFileSync(join(workspace, "mouse.txt"), "a line that only the opened step shows\n");
    await chat("Read the file mouse.txt with your read tool and then reply only with: done", { expect: /Copy this answer/, ms: 120000 });
    const shown = () => /a line that only the opened step shows/.test(A.text());
    const at = A.dump().split("\n").map((l) => l.split(" | ")).find((l) => /Button/.test(l[0]) && l.slice(1).some((w) => /^read\b.*mouse\.txt/.test(w))); // "read mouse.txt" is the step, "Read mouse.txt file" the chat's name
    if (!at) return { ok: false, seen: "the step was not found on the screen" };
    const name = at[1] || at[2]; const was = shown(), states = [];
    for (let i = 0; i < 3; i++) { A.click(name, { exact: true, mouse: true }); await sleep(1200); states.push(shown()); }
    return { ok: states[0] !== was && states[1] === was && states[2] !== was, seen: `open before: ${was}; after each press: ${states.join(", ")}` };
  });
}
