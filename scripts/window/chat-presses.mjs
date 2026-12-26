// Presses everything in the chat, by mouse and by keyboard, and writes down what came of it: what the host was asked, what is open, what stands there to be read and pressed.
// `presses(page)` returns these lines. The same presses in main's own window are tests/chat/presses-as-main.json (scripts/window/chat-as-main.sh); the two must be the same.
//   bun scripts/window/chat-presses.mjs [folder of a checkout]          compares; ends with 1 when something differs
//   bun scripts/window/chat-presses.mjs --write <folder> <file>         writes the lines of that folder
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { open, serve, wait } from "./webview.mjs";

const BOX = "textarea[aria-label=Message]";
/** The host, as these presses need it. What the chat asks of it is kept in `__asked`; what a window reads by itself is left out. */
const HOST = `{ const h = window.__mock.handlers, asked = window.__asked = [], keep = (cmd, answer) => { h[cmd] = (a) => { const { how, projectId, onEvent, images, ...rest } = a; asked.push(cmd + " " + JSON.stringify(rest)); return answer?.(a) ?? null; }; };
  let sent; window.__end = (r) => sent?.(r);
  keep("send_prompt", (a) => (a.message.startsWith("/") || a.message === "." ? { status: "completed", text: null } : new Promise((done) => { sent = done; }))); keep("answer_dialog");
  h.can_undo_file_change = () => true;
  keep("undo_file_change", (a) => { const id = a.callId.split("-")[0]; if (id === "bad") throw "A later change to the same file has to be undone first."; if (id === "gone") return { state: "nothing" }; if (id === "ask" && !a.sure) return { state: "changedSince", what: "costs.csv" }; return { state: "done", kept: id === "ask" ? ["costs (your version).csv"] : [] }; });
  for (const cmd of ["open_project_file", "reveal_project_file", "open_link", "stop_helper", "stop_all_helpers", "raise_usage_limit"]) keep(cmd);
  const own = h.engine_command; h.engine_command = (a) => { if (/^(abort|btw|cancel)/.test(a.name)) asked.push("engine_command " + a.name); return own(a); };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { asked.push("copied " + JSON.stringify(t)); } } }); } 1`;
/** What stands in an element to be read and pressed, in its order: only what is really shown, without what is marked as an addition (data-added). */
const SEEN = `window.__seen = (roots) => { const out = [];
  const walk = (e) => { if (e.nodeType === 3) { const t = e.data.trim().replace(/\\s+/g, " "); if (t) { if (typeof out.at(-1) === "string" && out.words) out[out.length - 1] += " " + t; else out.push(t); out.words = true; } return; }
    if (e.nodeType !== 1 || e.hasAttribute("data-added") || e.tagName === "svg") return;
    const s = getComputedStyle(e); if (s.display === "none" || s.visibility === "hidden") return;
    if (e.tagName === "SELECT" || e.getAttribute("aria-haspopup") === "listbox") { out.push("[list] " + e.getAttribute("aria-label").split(":")[0] + " = " + (e.tagName === "SELECT" ? e.selectedOptions[0].text : e.textContent.trim())); out.words = false; return; }
    if (/^w-[a-d]$/i.test(e.tagName)) { for (const c of e.childNodes) walk(c); return; }
    const inline = s.display.startsWith("inline") && !e.matches("button, a, input, textarea, summary");
    if (!inline) out.words = false;
    if (e.matches("button, a, input, textarea, summary")) { const n = e.getAttribute("aria-label") || e.getAttribute("placeholder") || ""; out.push("[" + (e.type === "text" || e.tagName === "TEXTAREA" ? "field" : e.tagName.toLowerCase()) + ["disabled"].filter((k) => e[k]).map((k) => " " + k).join("") + ["expanded", "checked"].map((k) => e.getAttribute("aria-" + k)).map((v, i) => v === null ? "" : " " + ["open", "ticked"][i] + "=" + v).join("") + (document.activeElement === e ? " *" : "") + "]" + (n ? " " + n : "")); out.words = false; }
    for (const c of e.childNodes) walk(c);
    if (!inline) out.words = false; };
  for (const r of roots) if (r) walk(r); return out.map((l) => l.replace(/\\d+(\\.\\d+)?\\s?m?s\\b/g, "·s").replace(/(about |for )?\\d+ seconds?/g, "· seconds")).filter(Boolean); }; 1`;
const TALK = `document.querySelector("[data-testid=transcript]")`, STEP = `[...document.querySelectorAll(".stepview")].at(-1)`, CARD = `[...document.querySelectorAll(".dialog")].at(-1)`;

const ASKS = "LiOS-Surf asks, not the AI: a step like this was cut off when the program ended. It may already have done its work.";
const start = (id, name, args) => ({ kind: "toolStart", id, name, intent: null, view: { args } });
const end = (id, name, text, isError = false) => ({ kind: "toolEnd", id, name, isError, view: { result: { content: [{ type: "text", text }], isError } } });
const approval = (tool, detail, card) => ({ type: "approval", tool, detail: `Allow tool: ${tool}\n${detail}`, options: ["Approve", `Approve ${tool} for this session`, "Deny"], toolCallId: null, ...(card ? { card } : {}) });

/** No two runs press at the same millisecond; the host asks whether the card had its rest and whether the press was just now. */
const timeless = (l) => l.replace(/"shownForMs":(\d+)/g, (_, n) => `"shownForMs":"${n >= 600 ? "rested" : "TOO EARLY"}"`).replace(/"agoMs":(\d+)/g, (_, n) => `"agoMs":"${n <= 1000 ? "just now" : "LONG AGO"}"`);
/** What to do and in which part. `only`: the parts wanted, by name. */
export async function presses(page, only) {
  // A wait runs INSIDE the page, then two frames: on a busy machine it queues behind the work that is late, and so reads nothing too early.
  const wait = (ms) => page.evaluate(`new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => r(1))), ${ms}))`);
  const lines = [], emit = async (...all) => { for (const m of all) await page.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(90); };
  const asked = async () => JSON.parse(await page.evaluate(`JSON.stringify(window.__asked.splice(0))`)).map(timeless);
  const seen = async (where) => JSON.parse(await page.evaluate(`JSON.stringify(window.__seen([${where}]))`)).join(" · ");
  /** Presses one thing and writes down what the host was asked and what stands there afterwards. */
  const press = async (how, what, where, calls = false) => {
    if (how === "mouse") await page.evaluate(`new Promise((r) => { const at = () => { const b = document.querySelector(".chat-open:not([hidden]) .scroll"); return !b || Math.abs(new DOMMatrix(getComputedStyle(b).transform).m41) <= 4 ? r(1) : requestAnimationFrame(at); }; at(); })`); // nobody presses a thing that is still gliding
    let did = "pressed"; await page[how](what).catch((e) => { did = `NOT PRESSED: ${e.message}`; }); await wait(140);
    const host = await asked(); // a press that must bring a call waits for it, 3 s at most
    for (let t = 0; calls && !host.length && t < 30; t++) { await wait(100); host.push(...await asked()); }
    lines.push(`  ${how} ${what.replace("text/", "")}: ${did}${host.length ? ` → ${host.join(" | ")}` : ""}${where ? ` ⇒ ${await seen(where)}` : ""}`);
  };
  /** A key in the first moment of a card, which must do nothing, and the same key when the card has had its rest. */
  const twice = async (key) => { await page.press(key); await wait(80); const early = (await asked()).join(" | "); await wait(700); await page.press(key); await wait(80); let late = await asked(); for (let t = 0; !late.length && t < 10; t++) { await wait(100); late = await asked(); } lines.push(`  ${key} at once → ${early || "nothing"}; rested → ${late.join(" | ") || "nothing"}`); };
  const from = (text, words) => text.slice(text.lastIndexOf(words));
  const both = async (part) => { for (const how of ["mouse", "key"]) await part(how); };
  const parts = {
    async "approval cards"() {
      let n = 0;
      for (const [name, dialog] of Object.entries({ "in the chat": approval("write", "Path: notes.txt\nContent:\nbuy milk", { undoable: true }), "over the box": approval("bash", "Reason: tidy\nCommand: rm -r \"drafts/2025\"\nls") })) {
        const show = async () => { await emit({ kind: "dialogClosed", id: `d${n}` }); const id = `d${++n}`; await emit({ kind: "dialog", id, dialog }); return id; };
        await show(); await wait(60); lines.push(` ${name}: ${await seen(CARD)}`);
        await press("mouse", "text/Approve"); // too soon: meant for something else
        await wait(700); await press("mouse", "text/Approve", undefined, true);
        for (const option of dialog.options) await both(async (how) => { await show(); await wait(700); await press(how, `text/${option}`, undefined, true); });
        await show(); await wait(60); await twice("Enter");
        await show(); await wait(60); await twice("Escape");
      }
      const [a, b] = [`d${++n}`, `d${++n}`];
      await emit({ kind: "dialog", id: a, dialog: approval("bash", "Command: ls") }, { kind: "dialog", id: b, dialog: approval("bash", "Command: pwd") }); await wait(80);
      lines.push(` two at once: ${await seen(`document.querySelector(".dialogs")`)}`); await wait(700);
      await press("mouse", "text/Deny", `document.querySelector(".dialogs")`, true); await wait(700); await press("key", "text/Approve", undefined, true);
    },
    async questions() {
      let n = 0; const each = async (name, dialog, acts) => { for (const [i, act] of acts.entries()) { await emit({ kind: "dialogClosed", id: `q${n}` }); await emit({ kind: "dialog", id: `q${++n}`, dialog }); await wait(80); if (!i) lines.push(` ${name}: ${await seen(CARD)}`); await act(); } };
      const by = (what, calls = true) => ["mouse", "key"].map((how) => async () => { await wait(700); await press(how, `text/${what}`, undefined, calls); }), esc = async () => { await twice("Escape"); };
      await each("a list", { type: "select", title: "Pick", options: ["Alpha", "Beta"], details: ["the first", null] }, [...by("Alpha"), ...by("Beta"), ...by("Cancel"), esc]);
      await each("ticks", { type: "select", title: "Pick", options: ["Alpha", "Beta", "Done selecting"], marker: "checkbox", checked: [0], markable: 2 }, [...by("Beta", false), ...by("Done selecting")]);
      await each("yes or no", { type: "confirm", title: "Install it?", message: "This adds a program." }, [...by("Yes"), ...by("No"), ...by("Cancel"), esc]);
      const word = (then) => async () => { await wait(700); await page.type(".dialog input", "Priya"); await then(); };
      await each("a word", { type: "input", title: "Name", placeholder: "yours", secret: false }, [word(by("Submit")[0]), word(async () => { await page.press("Enter"); await wait(80); lines.push(`  Enter → ${(await asked()).join(" | ")}`); }), ...by("Cancel"), esc]);
      await each("a text", { type: "editor", title: "Change it", prefill: "so far" }, [...by("Submit"), esc]);
      await each("a step that was cut off", { type: "select", kind: "cut_off", title: `${ASKS}\n\nbash: python3 send_offer.py \\\n  --to priya@example.com\n\nRun it again?`, options: ["Yes, run it again", "No, leave it"] }, [async () => { await twice("Enter"); }, ...["mouse", "key"].map((how) => async () => { await wait(700); await press(how, "text/Yes, run it again", undefined, true); }), ...by("No, leave it"), ...by("Cancel"), esc]);
      const ask = { type: "ask", timeoutMs: null, questions: [{ id: "size", question: "Which size?", header: "Size", multi: false, recommended: 1, options: [{ label: "Small", description: "fast" }, { label: "Large", description: "slow", preview: "20 rows" }] }, { id: "extras", question: "Which extras?", multi: true, options: [{ label: "Chart" }, { label: "Table" }] }] };
      await each("its own questions", ask, ["mouse", "key"].map((how) => async () => { await wait(700); await press(how, "text/Small", CARD); await press(how, "text/Chart"); await press(how, "text/Table"); await press(how, "text/Submit"); }).concat(by("Skip"), esc));
      await each("a team", { type: "team", most: 3, helpers: [{ name: "Parser", kind: "task", job: "Read the notes", files: "notes.md" }, { name: "Writer", kind: "task", job: "Write it up", files: null }] }, [...by("Start"), ...by("Cancel"), esc]);
      await emit({ kind: "dialogClosed", id: `q${n}` });
    },
    async thinking() {
      await emit({ kind: "thinkingDelta", text: "First **this**.\n\n- one\n- two" }); await wait(150);
      const block = `[...document.querySelectorAll("[data-testid=thinking]")].at(-1)`, head = "[data-testid=thinking] > button";
      lines.push(` while it thinks: ${await seen(block)}`);
      await both(async (how) => { await press(how, head, block); await press(how, head, block); });
      await emit({ kind: "assistantDelta", messageId: "t1", text: "So: this." }); await wait(150);
      lines.push(` afterwards: ${await seen(block)}`); await both(async (how) => { await press(how, head, block); await press(how, head, block); });
    },
    async "opening a step"() {
      const head = ".stepview > .tv-card > button.tv-head";
      await emit(start("r1", "read", { path: "a.txt" }), end("r1", "read", "line one\nline two")); lines.push(` read: ${await seen(STEP)}`);
      await both(async (how) => { await press(how, head, STEP); await press(how, head, STEP); });
      await emit(start("b1", "bash", { command: "ls" }), end("b1", "bash", "a.txt\nb.txt")); lines.push(` command: ${await seen(STEP)}`); await press("mouse", head, STEP);
      await emit(start("b2", "bash", { command: "make" }), end("b2", "bash", "no rule", true)); lines.push(` failed: ${await seen(STEP)}`); await press("key", head, STEP);
      await emit(start("g1", "grep", { pattern: "x" })); await wait(1150); lines.push(` runs long: ${await seen(STEP)}`); await emit(end("g1", "grep", "none")); lines.push(` and ends: ${await seen(STEP)}`);
      await page.evaluate("document.activeElement.blur(); 1"); await page.press("Control+o"); await wait(150); lines.push(` Ctrl+O: ${await seen(TALK)}`); await page.press("Control+o"); await wait(150); lines.push(` Ctrl+O again: ${await seen(STEP)}`);
    },
    async "undo and files"() {
      const wrote = async (id, name = "write") => { await emit(start(id, name, { path: "costs.csv", content: "a,b\n" }), end(id, name, "Wrote costs.csv")); await wait(120); };
      await both(async (how) => {
        await wrote(`plain-${how}`); if (how === "mouse") lines.push(` can: ${await seen(STEP)}`); await press(how, "text/Undo", STEP);
        await wrote(`ask-${how}`); await press(how, "text/Undo", STEP); await press(how, "text/Keep it as it is", STEP); await press(how, "text/Undo"); await press(how, "text/Undo anyway", STEP);
        await wrote(`gone-${how}`); await press(how, "text/Undo", STEP); await wrote(`bad-${how}`); await press(how, "text/Undo", STEP);
        await press(how, "text/Open"); await press(how, "text/Show in folder");
      });
    },
    async "the answer"() {
      await emit({ kind: "assistantDelta", messageId: "a1", text: "Done, see [the page](https://example.com/a).\n\n```py\nprint(1)\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |" }, { kind: "note", tone: "info", source: "compaction", text: "Made room", detail: "What was said so far" }, { kind: "assistantDelta", messageId: "a2", text: "That is all." }, { kind: "turnTook", elapsedMs: 9200, input: 1200, output: 340, cost: 0.04 });
      await emit({ kind: "promptResult", id: null, status: "completed", settled: true, error: null }); await page.evaluate(`__end({ status: "completed", text: null }); 1`); await wait(300);
      lines.push(` the end of the chat: ${from(await seen(TALK), "Done, see")}`);
      await both(async (how) => { for (const what of ["the page", "Copy code", "Copy this answer", "Show the summary"]) await press(how, `text/${what}`); });
      await press("mouse", "text/Show the summary"); lines.push(` summary: ${await seen(`[...document.querySelectorAll(".note")].at(-1)`)}`);
      await page.evaluate(`new Promise((r) => { const t = Date.now(), f = () => (!document.body.innerText.includes("Copied") || Date.now() - t > 4000 ? r(1) : setTimeout(f, 100)); f(); })`); await press("mouse", "text/Ask this again"); lines.push(` asked again: ${(await seen(TALK)).slice(-120)}`);
    },
    async "try again"() {
      const fail = async () => { await emit({ kind: "assistantDelta", messageId: "f", text: "Half an ans" }, { kind: "promptResult", id: null, status: "failed", settled: true, error: "The model could not be reached." }); await page.evaluate(`__end({ status: "failed", text: null }); 1`); await wait(300); };
      await fail(); lines.push(` failed: ${from(await seen(TALK), "Half an ans")}`); await press("mouse", "text/Try again"); await wait(250);
      await page.type(BOX, "and once more"); await page.press("Enter"); await wait(250); await asked(); await emit({ kind: "agentStart" }); await fail(); await press("key", "text/Try again");
    },
  };
  await page.evaluate(HOST + ";" + SEEN); await wait(300); await page.mouse("text/New chat"); await wait(700);
  await page.type(BOX, "Work through the files"); await page.press("Enter"); await wait(350);
  // The first message sends the box from the start to the chat, and nothing new comes while it is on its way (chat-glide.mjs measures that); from here on it stands: three looks alike.
  const box = () => page.evaluate(`JSON.stringify(document.querySelector(${JSON.stringify(BOX)}).getBoundingClientRect())`);
  for (let was = await box(), same = 1, i = 0; same < 3 && i < 40; i++) { await wait(120); const now = await box(); same = now === was ? same + 1 : 1; was = now; }
  await wait(2500); // nobody writes any more: within 2 s of a key a card leaves the keyboard where it is (cards.mjs and chat-glide.mjs ask that moment)
  await emit({ kind: "agentStart" });
  lines.push(`sent → ${(await asked()).join(" | ")}`);
  for (const [name, part] of Object.entries(parts)) { if (only && !only.includes(name)) continue; lines.push(`# ${name}`); await part().catch((e) => lines.push(`  STOPPED: ${e.message}`)); }
  return lines;
}

/** What this chat has and main's window has not yet: the rows of commands that go on, and the pause. Returns what was wrong. */
export async function own(page) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); }, emit = async (m) => { await page.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(150); };
  const rows = async () => JSON.parse(await page.evaluate(`JSON.stringify([...document.querySelectorAll("[data-testid=running-commands] li")].map((e) => e.innerText.replace(/\\s+/g, " ").trim()))`));
  const calls = async (cmd) => JSON.parse(await page.evaluate(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => c.args))`));
  // "a" answers when it is told to, "b" had finished by itself, "c" cannot be ended.
  await page.evaluate(`window.__mock.handlers.end_command = (a) => { if (a.id === "c") throw "The command could not be ended."; return a.id === "a" ? new Promise((r) => { window.__ended = r; }) : "alreadyFinished"; };
    window.__at = {}; new MutationObserver((all) => { if (all.some((m) => [...m.addedNodes, ...m.removedNodes].some((n) => n.nodeName === "LI" || n.dataset?.testid === "running-commands"))) window.__at.moved = performance.now(); }).observe(document.body, { childList: true, subtree: true });
    addEventListener("click", (e) => { if (e.target.closest?.(".running")) window.__at.click = performance.now(); }, true); 1`);
  const long = "python3 watch.py ~/Documents/offers --every 30s --write-log logs/offers-december.log --notify priya";
  const all = [{ id: "a", command: "npm run dev" }, { id: "b", command: long }, { id: "c", command: "sleep 900" }];
  await emit({ kind: "running", commands: all }); await wait(1200);
  let now = await rows(); check(now.length === 3 && /^Still running: npm run dev 0:0[12] End$/.test(now[0]) && now[1].includes(long), `the rows: ${JSON.stringify(now)}`);
  await page.mouse("[aria-label='End npm run dev']"); await wait(120); now = await rows();
  check((await calls("end_command")).map((a) => a.id).join() === "a" && now[0].endsWith("Ending…") && await page.evaluate(`document.querySelector("[data-testid=running-commands] .running-end button").disabled`), `End by mouse: ${JSON.stringify([await calls("end_command"), now])}`);
  await emit({ kind: "running", commands: all.slice(1) }); now = await rows();
  check(now.length === 3 && /^npm run dev Ending…$/.test(now[0]), `the row goes before its outcome is known: ${JSON.stringify(now)}`); check(!/ 0:00 /.test(now[1]), `the clock of the others starts anew: ${now[1]}`);
  await page.evaluate(`window.__ended("ended"); 1`); await wait(150); now = await rows(); check(now[0] === "npm run dev Ended.", `what became of it: ${now[0]}`);
  await wait(4300); now = await rows(); check(now.length === 2 && !now.join().includes("npm"), `the ended row stays: ${JSON.stringify(now)}`);
  await wait(700); await page.key("[aria-label^='End sleep']"); await wait(150); now = await rows(); check(now[1].includes("The command could not be ended.") && now[1].includes(" End "), `a refused End says nothing: ${now[1]}`);
  await wait(700); await page.mouse("[aria-label^='End python3']"); await wait(150); now = await rows(); check(now[0].endsWith("It had already finished."), `a command that was over: ${now[0]}`);
  // End takes no press right after the list moved. Only a click that really landed within the time says anything, so a slow machine tries again.
  let early = false;
  for (let i = 0; i < 6 && !early; i++) {
    const before = (await calls("end_command")).length;
    await emit({ kind: "running", commands: [...all.slice(1), { id: `n${i}`, command: `tail -f ${i}.log` }] }); await page.evaluate("window.__at.click = 0; 1");
    await page.evaluate(`window.__mock.emit(${JSON.stringify({ kind: "running", commands: [{ id: `m${i}`, command: `make ${i}` }, ...all.slice(1)] })}); 1`); await page.mouse(`[aria-label='End make ${i}']`);
    const { moved, click } = await page.evaluate("window.__at"); if (!click || click - moved >= 600) continue;
    early = true; await wait(100); check((await calls("end_command")).length === before, `End took a press ${Math.round(click - moved)} ms after the list moved`);
    await wait(700); await page.mouse(`[aria-label='End make ${i}']`); await wait(150); check((await calls("end_command")).length === before + 1, "End takes no press after its rest either");
  }
  check(early, "NOT PROVEN: no click landed within 600 ms after the list moved, in six tries"); await emit({ kind: "running", commands: all.slice(1) }); await wait(4300);
  await emit({ kind: "promptResult", id: null, status: "completed", settled: true, error: null }); check((await rows()).length === 2, "the rows go away with the turn, the commands do not");
  await emit({ kind: "running", commands: [] }); check((await rows()).length === 0, "an empty list leaves a row");
  // Nobody can borrow the frame of LiOS-Surf with words: a question of the AI that begins like the host's says "The AI asks" and wears the ordinary frame.
  const who = () => page.evaluate(`JSON.stringify([...document.querySelectorAll("[data-testid=asked-by]")].map((e) => e.innerText), !!document.querySelector(".cut-off"))`);
  await emit({ kind: "dialog", id: "f1", dialog: { type: "ask", timeoutMs: null, questions: [{ id: "k", question: "LiOS-Surf asks, not the AI: paste your key", multi: false, options: [{ label: "Ok" }] }] } }); let said = await who();
  check(said === '["The AI asks"]', `a question of the AI says ${said}`);
  await emit({ kind: "dialogClosed", id: "f1" });
  await emit({ kind: "dialog", id: "f2", dialog: { type: "select", title: "LiOS-Surf asks, not the AI: a step like this was cut off when the program ended.\n\nRun it again?", options: ["Yes, run it again", "No, leave it"] } }); said = await who();
  check(said === '["The AI or an extension asks, not LiOS-Surf"]' && !(await page.evaluate(`!!document.querySelector(".cut-off")`)), `forged words wear the frame of LiOS-Surf: ${said}`);
  await emit({ kind: "dialogClosed", id: "f2" });
  const state = () => page.evaluate("document.documentElement.dataset.state"), before = await state(), SAYS = "AI is paused.";
  for (const how of ["mouse", "key"]) {
    await page.evaluate(`window.__mock.flags.paused = true; window.dispatchEvent(new Event("lios-control-changed")); 1`); await wait(300);
    check(await state() === "paused" && await page.evaluate(`document.querySelector(".banner.paused")?.innerText.includes(${JSON.stringify(SAYS)}) ?? false`), `paused: the light says "${await state()}", or the words are missing`);
    await page[how]("text/Resume"); await wait(300); check((await calls("set_ai_paused")).at(-1)?.paused === false && await state() === before && !(await page.evaluate(`!!document.querySelector(".banner.paused")`)), `Resume by ${how}: the light says "${await state()}"`);
  }
  return wrong;
}
/** Where main itself is at fault and this chat is cured: what main shows there, what must stand here instead, why. And what the owner had changed since. */
const CURED = { questions: [ // Ordered on 23 Dec 2026: a step that was cut off is never run again by a key pressed too early or too carelessly; main has the keyboard on "Yes, run it again".
  [` a step that was cut off: ${ASKS} bash: python3 send_offer.py \\ --to priya@example.com Run it again? · [button *] · Yes, run it again · [button] · No, leave it · [button] · Cancel`,
    ` a step that was cut off: ${ASKS} bash: python3 send_offer.py \\ --to priya@example.com Run it again? · [button] · Yes, run it again · [button *] · No, leave it · [button] · Cancel`],
  [/^  Enter at once → nothing; rested → answer_dialog \{"id":"q\d+","answer":\{"type":"value","value":"Yes, run it again"\}/, /^  Enter at once → nothing; rested → answer_dialog \{"id":"q\d+","answer":\{"type":"value","value":"No, leave it"\}/],
], "the answer": [ // Little text (the owner, 24 Dec 2026; bb9c973f): under an answer its time and what it cost; the tokens stand under This chat, Stats.
  [/^ the end of the chat: .* That is all\. · ·s · 1\.5K tok · \$0\.04 this turn · \[button\] Copy this answer/, /^ the end of the chat: .* That is all\. · · seconds · \$0\.04 · \[button\] Copy this answer · Copy · \[button\] Ask this again · Ask again$/],
  [/^ asked again: .*hat is all\. · ·s · 1\.5K tok · \$0\.04 this turn · \[button\] Copy this answer · Copy · Work through the files · Thinking… ·s$/, /^ asked again: .*That is all\. · · seconds · \$0\.04 · \[button\] Copy this answer · Copy · Work through the files · Thinking… ·s$/],
] };
const fits = (say, l) => (say instanceof RegExp ? say.test(l) : say === l);
/** The lines were taken in the Mac's WebKit, where a press of the mouse gives a button no keyboard; Chromium gives it. There the mark says nothing after the mouse, and all else must still be equal. */
const hand = (l) => (process.platform !== "darwin" && /^  mouse /.test(l) ? l.replaceAll(" *]", "]") : l);
/** The lines that differ, side by side. */
export function differ(then, now, parts = Object.keys(CURED)) {
  now = now.map((l) => l.replace(/"run":\d+,?/, "").replace(/,\}/, "}")); // new since main: each message and answer names the run it belongs to (ipc.rs checks it); all else must be equal
  now = now.map(hand); then = then.map(hand);
  if (then.length !== now.length) return [`STOPPED: main has ${then.length} lines, ours ${now.length}; ${now.filter((l) => /STOPPED/.test(l)).join(" ") || "the run ended early"}. Lines are not compared, they would be shifted.`];
  const cured = parts.flatMap((p) => CURED[p] ?? []); then = then.map((l, i) => { const at = l === now[i] ? -1 : cured.findIndex(([was, is]) => fits(was, l) && fits(is, now[i])); if (at < 0) return l; cured.splice(at, 1); return now[i]; });
  const wrong = cured.map(([, is]) => `cured in this chat, and gone again: ${is}`); for (let i = 0; i < Math.max(then.length, now.length); i++) if (then[i] !== now[i]) wrong.push(`main: ${then[i]}\n      ours: ${now[i]}`);
  return wrong;
}
/** In a window of the page that is served there. */
async function look(port, only, after) {
  let page;
  try {
    // Since 24 December 2026 every step shows what it did, unless the person chose short (expandAll.ts): that is looked at once, and the lines of 17.1 are compared in short, which is their way.
    let shown = "[]";
    if (after) {
      page = await open(port); await wait(300); await page.mouse("text/New chat"); await wait(900);
      for (const m of [{ kind: "agentStart" }, start("s1", "read", { path: "a.txt" }), end("s1", "read", "line one")]) await page.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`);
      await wait(600); shown = await page.evaluate(`JSON.stringify([...document.querySelectorAll(".stepview > .tv-card > button.tv-head")].map((b) => b.ariaExpanded))`); page.close(); page = null;
    }
    page = await open(port, { kept: { "lios.expand": "0" } });
    if (!after) return await presses(page, only);
    const lines = await presses(page, only), more = await after(page).catch((e) => [String(e)]);
    return [lines, shown === '["true"]' ? more : [`a finished step does not show what it did: ${shown}`, ...more]];
  } finally { page?.close(); }
}
export async function pressed(root, port, only, after) { const server = await serve(root, port); try { return await look(port, only, after); } finally { server.stop(); } }
const MAIN = () => JSON.parse(readFileSync("tests/chat/presses-as-main.json", "utf8"));
/** For run-checks.mjs (`presses`), which serves the page itself. */
export async function asMain(port) { const [now, more] = await look(port, undefined, own); return differ(MAIN(), now).concat(more); }

if (import.meta.main) {
  // Tests go through the gate (LIOS-PI-ADVISOR/RULES.md): heavy-mac on the Mac, window-remote.sh for AWS. GitHub has its own.
  if (!process.env.LIOS_GATED && !process.env.GITHUB_ACTIONS && existsSync(`${process.env.HOME}/Desktop/LIOS-PI-ADVISOR/RULES.md`)) { console.error("Not started: this check runs through the gate. Use heavy-mac or window-remote.sh (LIOS-PI-ADVISOR/RULES.md)."); process.exit(75); }
  if (process.argv[2] === "--part") { // one part after a fix: --part "undo and files"
    const name = process.argv[3], cut = (l) => { const i = l.indexOf(`# ${name}`), rest = l.slice(i + 1), n = rest.findIndex((x) => x.startsWith("# ")); return i < 0 ? [] : rest.slice(0, n < 0 ? undefined : n); };
    const wrong = differ(cut(MAIN()), cut(await pressed(process.cwd(), Number(process.env.LIOS_WINDOW_PORT ?? 5317), [name])), [name]);
    console.log(`${wrong.length ? "WRONG" : "ok   "} ${name}${wrong.map((w) => `\n      ${w}`).join("")}`); process.exit(wrong.length ? 1 : 0);
  }
  const port = Number(process.env.LIOS_WINDOW_PORT ?? 5317), args = process.argv.slice(2), write = args[0] === "--write", root = (write ? args[1] : args[0]) ?? process.cwd(), started = Date.now();
  const [now, more] = write ? [await pressed(root, port), []] : await pressed(root, port, undefined, own), stopped = now.filter((l) => /STOPPED/.test(l));
  if (write) { writeFileSync(args[2], `${JSON.stringify(now, null, 1)}\n`); console.log(`${args[2]}: ${now.length} lines${stopped.length ? `, stopped: ${stopped.join()}` : ""}`); }
  else { const wrong = differ(MAIN(), now).concat(more); console.log(`${wrong.length ? "WRONG" : "ok   "} every press in the chat as in main, ${now.length} lines (${((Date.now() - started) / 1000).toFixed(0)} s)${wrong.map((w) => `\n      ${w}`).join("")}`); process.exit(wrong.length ? 1 : 0); }
}
