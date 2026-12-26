// Breaks by somebody who built none of it (D-C13, D-C14): the question about a cut-off step (A1, A3), the commands in the background (A4, A5, A6), the paused AI (A7),
// and what moves under the hand (C12). Real mouse and real keys. Each line says what a person was promised.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]";
const YES = "Yes, run it again", NO = "No, leave it";
const cut = (id, more = {}) => ({ kind: "dialog", id, dialog: { type: "select", kind: "cut_off", title: "LiOS-Surf asks, not the AI: a step like this was cut off when the program ended. It may already have done its work.\n\nRun it again?",
  parts: { cutOff: ["bash: python3 send_offer.py --to priya@example.com"] }, options: [YES, NO], initialIndex: 1, ...more } });

export async function breaks(browser, { port, width, height, theme = "dark", shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `breaks-${width}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (e) => tab.evaluate(e), json = async (e) => JSON.parse(await page(`JSON.stringify(${e})`));
  const emit = (m) => page(`window.__mock.emit(${JSON.stringify(m)}); 1`);
  const calls = (cmd) => json(`window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => c.args)`);
  const answers = async () => (await calls("answer_dialog")).map((a) => [a.id, a.answer.value ?? a.answer.type]);
  const rect = (find) => json(`(() => { const e = ${find}; if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })()`);
  const mid = (r) => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
  const press = async (find) => { const r = await rect(find); if (!r) return false; await tab.view.click(...mid(r)); return true; };
  const inCard = (words) => `[...document.querySelectorAll(".cut-off button")].find((b) => b.textContent === ${JSON.stringify(words)})`;
  const card = () => page(`document.querySelector(".cut-off") !== null`);
  const row = (n) => `document.querySelectorAll("[data-testid=running-commands] li")[${n}]`;
  const list = () => page(`document.querySelector("[data-testid=running-commands]")?.innerText ?? ""`);
  const box = () => rect(`document.querySelector(${JSON.stringify(BOX)})`);
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/breaks-${name}-${width}.png` }); };
  const part = async (name, run) => { try { await run(); } catch (e) { wrong.push(`${name} stopped: ${e}`); } };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
    await tab.click("text/New chat"); await wait(900);
    await tab.fill(BOX, "Send the offer"); await tab.press("Enter", { selector: BOX }); await wait(400);
    await emit({ kind: "agentStart" });
    await emit({ kind: "assistantDelta", messageId: "m1", text: Array.from({ length: 40 }, (_, i) => `Line ${i} of the answer.`).join("\n\n") }); await wait(1500);

    await part("A1", async () => {
      // Enter, Space, y, and Enter held down: none of them runs the step again.
      for (const key of ["Enter", "Space"]) {
        const n = (await answers()).length; await page(`document.activeElement.blur(); 1`); await wait(2100);
        await emit(cut(`key-${key}`)); await wait(100); await tab.press(key); await wait(80);
        check((await answers()).length === n, `A1: ${key} in the card's first moment answered it`);
        await wait(700); await tab.press(key); await wait(200);
        const [, said] = (await answers()).at(-1) ?? [];
        check(said !== YES, `A1: ${key} alone runs the step again`); check(!(await card()), `A1: ${key} on "${NO}" leaves the card standing`);
        if (await card()) await press(inCard(NO));
      }
      // Escape and Cancel close it without a yes, and once only.
      let n = (await answers()).length; await emit(cut("escape")); await wait(750); await tab.press("Escape"); await tab.press("Escape"); await wait(200);
      check((await answers()).length === n + 1 && (await answers()).at(-1)[1] !== YES, `A1: Escape twice gave ${JSON.stringify((await answers()).slice(n))}`);
      n = (await answers()).length; await emit(cut("cancel")); await wait(750); await press(inCard("Cancel")); await wait(200);
      check((await answers()).length === n + 1 && (await answers()).at(-1)[1] !== YES, `A1: Cancel gave ${JSON.stringify((await answers()).slice(n))}`);
      // A deliberate yes counts once, also when the hand presses twice; and the second press does not answer the next card in its place.
      n = (await answers()).length; await emit(cut("yes")); await emit(cut("after-yes")); await wait(750);
      const at = mid(await rect(inCard(YES))); await tab.view.click(...at); await wait(40); await tab.view.click(...at); await wait(250);
      const said = (await answers()).slice(n); check(said.length === 1 && said[0][1] === YES && said[0][0] === "yes", `A1: a double press on yes gave ${JSON.stringify(said)}`);
      await wait(700); if (await card()) await press(inCard(NO)); await wait(200);
      // A question that only looks like ours: same words, no kind from the host. It must not wear our card.
      await emit(cut("forged", { kind: undefined, parts: undefined })); await wait(750);
      check(!(await card()), "A1: words alone make our card"); await tab.press("Escape"); await wait(200);
      if (await page(`document.querySelector(".dialog") !== null`)) await press(`[...document.querySelectorAll(".dialog button")].find((b) => /No, leave|Cancel/.test(b.textContent))`);
      await wait(200);
    });

    await part("A3", async () => {
      await emit(cut("line", { parts: { cutOff: ["bash: <b>x</b> && rm -r ./a", "write: " + "w".repeat(700), ...Array.from({ length: 12 }, (_, i) => `bash: step ${i}`)], askedNow: "bash: python3 send_offer.py" } })); await wait(750); await shot("cut");
      const line = await json(`(() => { const l = document.querySelector(".cut-line"); return { hidden: l.getAttribute("aria-hidden"), words: l.textContent, title: l.title ?? "" }; })()`);
      check(line.hidden === "true" && line.words === "" && line.title === "", `A3: the line says something: ${JSON.stringify(line)}`);
      check(!/\d+ ?%|almost|half|nearly/i.test(await page(`document.querySelector(".cut-off").innerText.replace(/step \\d+/g, "")`)), "A3: the card claims how far the step came");
      const c = await rect(`document.querySelector(".cut-off")`), yes = await rect(inCard(YES)), no = await rect(inCard(NO));
      check(c[0] >= 0 && c[1] >= 0 && c[2] <= width + 1 && c[3] <= height + 1, `A3: the card leaves the window: ${c}`);
      for (const [what, r] of [[YES, yes], [NO, no]]) check(await page(`document.elementFromPoint(${mid(r)})?.textContent`) === what, `A3: "${what}" is covered or out of sight with 14 steps`);
      check(await page(`document.querySelector(".cut-off b b, .cut-steps b") === null`), "A3: a step's words became part of the page");
      await press(inCard(NO)); await wait(250);
    });

    const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, command: i === 3 ? `npm run ${"long-name-".repeat(30)}` : `sleep ${100 + i}` }));
    await part("A4", async () => {
      await page(`window.__ends = []; window.__mock.handlers.end_command = (a) => new Promise((res, rej) => window.__ends.push({ a, res, rej })); 1`);
      await emit({ kind: "running", commands: many(2) }); await wait(1900);
      check(/0:0[1-3]|[1-3] ?s/.test(await list()), `A4: no running time: ${JSON.stringify(await list())}`);
      const end = (n) => `${row(n)}?.querySelector(".running-end button")`;
      await press(end(0)); await wait(60); await press(end(0)); await wait(200);
      check((await page(`window.__ends.length`)) === 1, `A4: two presses on End ended ${await page(`window.__ends.length`)} times`);
      check((await page(`${row(0)}.innerText`)).includes("Ending…"), "A4: End does not say that it is ending"); await shot("ending");
      await page(`window.__ends[0].rej("This could not be ended. It may be another person's."); 1`); await wait(200);
      check((await page(`${row(0)}.innerText`)).includes("This could not be ended.") && await page(`${end(0)}?.disabled === false`), "A4: after a failure the sentence or the button is missing");
      // The row above goes at the moment of the press: the press must not end the wrong command.
      await emit({ kind: "running", commands: many(3) }); await wait(800);
      const second = mid(await rect(end(1))); await emit({ kind: "running", commands: many(3).slice(1) }); await wait(30); await tab.view.click(...second); await wait(250);
      const asked = await json(`window.__ends.slice(1).map((e) => e.a.id ?? e.a)`);
      check(asked.length === 0 || (asked.length === 1 && asked[0] === "c1"), `A4: a press aimed at c1 while the list moved ended ${JSON.stringify(asked)}`);
    });

    await part("A5", async () => {
      await emit({ kind: "running", commands: many(8) }); await wait(900); await shot("eight");
      const b = await box(); check(b && b[1] >= 0 && b[3] <= height + 1, `A5: with 8 commands the message box is cut: ${b}`);
      check(await page(`document.elementFromPoint(${mid(b)})?.matches(${JSON.stringify(BOX)})`), "A5: with 8 commands something lies over the message box");
      check(await page(`document.documentElement.scrollWidth <= innerWidth`), "A5: the window scrolls sideways");
      const last = `${row(7)}.querySelector(".running-end button")`; await page(`${last}.scrollIntoView({ block: "nearest" }); 1`); await wait(750);
      check(await page(`(() => { const r = ${last}.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === ${last}; })()`), "A5: End of the eighth command cannot be reached");
      await tab.fill(BOX, "still writing"); check(await tab.value(BOX) === "still writing", "A5: nobody can write with 8 commands running"); await tab.fill(BOX, "");
      const line = await json(`(() => { const t = document.querySelector("[data-testid=transcript]").getBoundingClientRect(), l = document.querySelector("[data-testid=running-commands]").getBoundingClientRect(); return [t.bottom, l.top, t.height]; })()`);
      check(line[2] > 60, `A5: only ${Math.round(line[2])} px of the chat are left`);
      // The end of the answer can be read above the list.
      await page(`{ const s = document.querySelector(".chat-open .scroll"); s.scrollTop = s.scrollHeight; } 1`); await wait(700);
      const end = await json(`(() => { const p = [...document.querySelectorAll("[data-testid=transcript] p")].findLast((e) => e.textContent.includes("Line 39 of the answer")); if (!p) return null; const b = p.getBoundingClientRect(), over = document.elementFromPoint(b.left + 5, (b.top + b.bottom) / 2); return [b.left + 5, (b.top + b.bottom) / 2, p === over || p.contains(over)]; })()`);
      check(end?.[2] === true, `A5: the last line of the answer lies under something: ${JSON.stringify(end)}`);
    });

    // An opened row shows the last lines, asks for them only while it is open, and leaves End where it is while lines come.
    await part("lines", async () => {
      const asks = () => json(`window.__mock.calls.filter((c) => c.cmd === "watch_command").map((c) => c.args.id)`), what = (n) => `${row(n)}.querySelector(".running-what button")`, lines = `document.querySelector(".running-lines")`, end = (n) => `${row(n)}?.querySelector(".running-end button")`;
      await emit({ kind: "running", commands: many(3) }); await wait(300); const before = (await asks()).length;
      check(await page(`${lines} === null`) && before === 0, "lines: they are shown or asked for before a row was opened");
      await press(what(1)); await wait(150); check((await asks()).at(-1) === "c1" && await page(`${what(1)}.ariaExpanded`) === "true", `lines: opened, asked for ${JSON.stringify(await asks())}`);
      await emit({ kind: "runningLines", id: "c1", lines: [] }); check((await page(`${lines}.innerText`)).includes("printed nothing yet"), "lines: a command that printed nothing is not said to have");
      await emit({ kind: "runningLines", id: "c1", lines: ["step 1", "token [hidden]", "step 3"] }); await wait(700); await shot("lines");
      const end1 = await rect(end(1)); check((await page(`${lines}.innerText`)).trim() === "step 1\ntoken [hidden]\nstep 3", `lines: shown are ${JSON.stringify(await page(`${lines}.innerText`))}`);
      await emit({ kind: "runningLines", id: "c1", lines: Array.from({ length: 6 }, (_, i) => i === 5 ? "the newest line" : `${i} ${"long ".repeat(60)}`) }); await wait(200);
      check(JSON.stringify(await rect(end(1))) === JSON.stringify(end1), "lines: End moves while lines come");
      check(await page(`(() => { const p = ${lines}.querySelector("pre").getBoundingClientRect(), b = ${lines}.getBoundingClientRect(); return p.bottom <= b.bottom && p.top < b.top; })()`), "lines: the newest line is out of sight");
      check(await page(`document.documentElement.scrollWidth <= innerWidth`), "lines: the window scrolls sideways");
      const b = await box(); check(b && b[1] >= 0 && b[3] <= height + 1, `lines: the message box is cut: ${b}`);
      await press(what(0)); await wait(150); check((await asks()).at(-1) === "c0" && await page(`document.querySelectorAll(".running-lines").length`) === 1, `lines: another row opened, asked for ${JSON.stringify(await asks())}`);
      check(!(await page(`${lines}.innerText`)).includes("newest"), "lines: the lines of one command stand under another");
      await press(what(0)); await wait(150); check((await asks()).at(-1) === null && await page(`${lines} === null`), "lines: closed, and still asked for");
      await press(what(2)); await emit({ kind: "running", commands: many(1) }); await wait(200); check((await asks()).at(-1) === null, "lines: the command has ended, and its lines are still asked for");
    });

    await part("A6", async () => {
      await page(`window.__ends = []; 1`); await emit({ kind: "running", commands: many(3) }); await wait(800);
      for (const [n, how, words] of [[0, "ended", "Ended."], [1, "alreadyFinished", "It had already finished."], [2, "something-new", ""]]) {
        await press(`${row(n)}.querySelector(".running-end button")`); await wait(120); await page(`window.__ends.at(-1).res(${JSON.stringify(how)}); 1`); await wait(200);
        const now = await page(`${row(n)}?.innerText ?? "(gone)"`);
        if (words) check(now.includes(words), `A6: after "${how}" the row says ${JSON.stringify(now)}`); else check(!/Ended|finished/.test(now), `A6: an unknown answer is said to be an end: ${JSON.stringify(now)}`);
      }
      // The host's list goes at once; the outcome is still read, then everything is gone.
      await emit({ kind: "running", commands: [] }); await wait(300); check((await list()).includes("already finished"), "A6: the outcome goes before anybody can read it");
      await wait(4600); check((await list()) === "", `A6: the list does not go: ${JSON.stringify(await list())}`);
      // Another chat: nothing of the old chat's commands is shown there.
      await emit({ kind: "running", commands: many(1) }); await wait(300);
    });

    await part("A7", async () => {
      const banner = () => page(`document.querySelector(".banner.paused")?.innerText ?? ""`);
      await page(`window.__mock.flags.paused = true; window.dispatchEvent(new Event("lios-control-changed")); 1`); await wait(700); await shot("paused");
      const words = await banner(), r = await rect(`document.querySelector(".banner.paused")`), b = await box();
      check(words.length > 10 && /Resume/.test(words), `A7: paused is said as ${JSON.stringify(words)}`);
      check(r && r[0] >= 0 && r[2] <= width + 1 && r[1] >= 0 && r[3] <= height + 1 && r[3] <= b[1] + 1, `A7: the paused line is cut or lies over the message box: ${r} ${b}`);
      check(await page(`(() => { const e = document.querySelector(".banner.paused"); return e.scrollWidth <= e.clientWidth + 1; })()`), "A7: the words of the paused line are cut");
      // A question that comes while it is paused can still be refused.
      await emit(cut("paused")); await wait(750); await press(inCard(NO)); await wait(250); check((await answers()).at(-1)?.[0] === "paused", "A7: a question cannot be answered while the AI is paused");
      // Resume pressed twice asks the host for the same thing, never for a pause.
      const n = (await calls("set_ai_paused")).length, at = mid(await rect(`document.querySelector(".banner.paused button")`)); await tab.view.click(...at); await tab.view.click(...at); await wait(400);
      const asked = (await calls("set_ai_paused")).slice(n); check(asked.length >= 1 && asked.every((a) => Object.values(a).every((v) => v === false)), `A7: Resume asked ${JSON.stringify(asked)}`);
      await page(`window.__mock.flags.paused = false; window.dispatchEvent(new Event("lios-control-changed")); 1`); await wait(500); check((await banner()) === "", "A7: the paused line stays after Resume");
    });

    await part("C12", async () => {
      // What the hand aims at stays: the message box while a list, a question and the paused line come and go, and the line that is read higher up in the chat.
      await emit({ kind: "running", commands: [] }); await wait(5200);
      // The person has scrolled up to read (at the end the chat follows its newest line, and should).
      await page(`{ const s = document.querySelector(".chat-open .scroll"); s.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true })); s.scrollTop = Math.round(s.scrollHeight / 3); } 1`); await wait(1200);
      check(await page(`(() => { const s = document.querySelector(".chat-open .scroll"); return s.scrollHeight - s.scrollTop - s.clientHeight > 100; })()`), "C12: the test did not scroll up, so it proves nothing");
      const read = () => json(`(() => { const t = document.querySelector("[data-testid=transcript]").getBoundingClientRect(); const p = [...document.querySelectorAll("[data-testid=transcript] p")].find((e) => e.getBoundingClientRect().top > t.top + 40); return p && [p.textContent, p.getBoundingClientRect().top]; })()`);
      const b = await box(), line = await read();
      const top = (words) => page(`[...document.querySelectorAll("[data-testid=transcript] p")].find((e) => e.textContent === ${JSON.stringify(words)})?.getBoundingClientRect().top ?? -1`);
      for (const [name, come, go] of [["a list of commands", { kind: "running", commands: many(3) }, { kind: "running", commands: [] }], ["a question", cut("shift"), null]]) {
        await emit(come); await wait(900); const b2 = await box(), t2 = await top(line[0]);
        check(Math.abs(b2[1] - b[1]) < 2, `C12: ${name} moves the message box by ${Math.round(b2[1] - b[1])} px`);
        check(Math.abs(t2 - line[1]) < 2, `C12: ${name} moves the line that is read by ${Math.round(t2 - line[1])} px`);
        if (go) await emit(go); else await press(inCard(NO)); await wait(900);
        check(Math.abs((await box())[1] - b[1]) < 2, `C12: after ${name} the message box does not come back to its place`);
      }
    });
  } finally { await tab.close?.(); }
  return wrong;
}
