// A card that asks is never answered by a press meant for something else. Real mouse and real keys (`npm run check:window cards`); returns what was wrong.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]";
const card = (id, more = {}) => ({ kind: "dialog", id, dialog: { type: "approval", tool: "write", detail: `Allow tool: write\nPath: ${id}.txt`, options: ["Approve", "Approve write for this session", "Deny"], toolCallId: null, ...more } });

export async function cards(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots, repeat = Number(process.env.LIOS_CARDS ?? 6) } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `cards-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const emit = (m) => page(`window.__mock.emit(${JSON.stringify(m)}); 1`);
  const answers = async () => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === "answer_dialog").map((c) => [c.args.id, c.args.answer.value ?? c.args.answer.confirmed ?? c.args.answer.type]))`));
  const place = async (find) => JSON.parse(await page(`(() => { const e = ${find}; if (!e) return "null"; const r = e.getBoundingClientRect(); return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2, r.top, r.bottom]); })()`));
  const button = (words) => `[...document.querySelectorAll(".dialog button")].find((b) => b.textContent === ${JSON.stringify(words)})`;
  const press = (x, y) => tab.view.click(x, y);
  const refuse = async () => { const at = await place(button("Deny")); if (at) await press(at[0], at[1]); };
  const said = async () => (await answers()).length;
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
    await tab.click("text/New chat"); await wait(900);
    await tab.fill(BOX, "Change the file"); await tab.press("Enter", { selector: BOX }); await wait(300);
    await emit({ kind: "agentStart" });

    for (const [name, more] of [["the engine's card", {}], ["the card with Undo", { card: { undoable: true } }]]) {
      // The box and Send stay where the person aims.
      const box = () => place(`document.querySelector(${JSON.stringify(BOX)})`);
      let before = await box(); // where it stands: the same in three looks, 120 ms apart (after the first message it is still on its way)
      for (let same = 1, i = 0; same < 3 && i < 40; i++) { await wait(120); const now = await box(); same = JSON.stringify(now) === JSON.stringify(before) ? same + 1 : 1; before = now; }
      const n = await said();
      await emit(card(`stay-${name.length}`, more)); await wait(250);
      const after = await place(`document.querySelector(${JSON.stringify(BOX)})`);
      check(Math.abs(before[0] - after[0]) < 1 && Math.abs(before[1] - after[1]) < 1, `${name} moves the message box by ${Math.round(after[1] - before[1])} px`);
      await wait(500);
      const deny = await place(button("Deny")); await press(deny[0], deny[1]); await wait(150);
      check(await said() === n + 1, `${name}: Deny does nothing after the card's first moment`);

      // Where the answer will be is known; the press comes in the moment the card does.
      await emit(card("measure", more)); await wait(100);
      const yes = await place(button("Approve")); await wait(600);
      await refuse(); await wait(200);
      const m = await said();
      for (let i = 0; i < repeat; i++) {
        await emit(card(`late-${i}`, more));
        await wait((i * 83) % 420);
        await press(yes[0], yes[1]); await wait(60);
        check((await answers()).slice(m).every(([, a]) => a === "Deny"), `${name}: a press ${(i * 83) % 420} ms after the card came answered it`);
        await wait(650); await refuse(); await wait(120);
      }
      // Two at once, pressed twice: the second press was meant for the first card.
      const k = await said();
      await emit(card("one", more)); await emit(card("two", more)); await wait(750);
      const one = await place(button("Approve")); await press(one[0], one[1]); await wait(40); await press(one[0], one[1]); await wait(150);
      check(await said() === k + 1, `${name}: a double press answered two cards`);
      await wait(650); await refuse(); await wait(150);

      // Somebody writes while cards come: every letter lands in the box, nothing is answered.
      const w = await said(); await tab.fill(BOX, ""); await tab.view.click(before[0], before[1]);
      const text = "please keep every letter of this  "; const half = Math.floor(text.length / 2);
      await tab.view.type(text.slice(0, half)); await emit(card("writing", more)); await tab.view.type(text.slice(half)); await wait(700); await tab.view.type(" and this");
      check(await tab.value(BOX) === `${text} and this`, `${name} took letters from the message box: "${await tab.value(BOX)}"`);
      check(await said() === w, `${name} was answered by writing`);
      if (shots) await tab.screenshot({ path: `${shots}/cards-${width}-${theme}.png` });
      await refuse(); await wait(150); await tab.fill(BOX, "");
    }
    // By keyboard alone, with nothing written: the safe answer has the keyboard, Tab reaches the others.
    await page(`document.activeElement.blur(); 1`); await wait(2100);
    const e = await said(); await emit(card("keys")); await wait(120);
    await tab.press("Enter"); await wait(100); check(await said() === e, "Enter in the card's first moment answered it");
    await wait(650); check(await page(`document.activeElement?.textContent`) === "Deny", "the keyboard does not stand on Deny");
    await tab.press("Enter"); await wait(150);
    check(JSON.stringify((await answers()).at(-1)) === JSON.stringify(["keys", "Deny"]), "Enter on Deny does not refuse");
    // What the host is told.
    const told = JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === "answer_dialog").at(-1).args.press)`));
    check(told?.trusted === true && told.shownForMs >= 600, `the host is not told of the press: ${JSON.stringify(told)}`);

    // An answer that was not taken: the card is still there and says so.
    await page(`{ const own = window.__mock.handlers.answer_dialog; let first = true; window.__mock.handlers.answer_dialog = (a) => { if (first) { first = false; throw "That answer came without a press on this question, so it was not taken. Please answer it again."; } return own?.(a); }; } 1`);
    await emit(card("again")); await wait(750); const yes = await place(button("Approve")); await press(yes[0], yes[1]); await wait(250);
    check(await place(button("Approve")) !== null && (await page(`document.querySelector(".card-note")?.textContent ?? ""`)).includes("Please answer it again"), "an answer that was not taken leaves no word on the card");
    await wait(650); await refuse(); await wait(200); check(await place(button("Deny")) === null, "the card cannot be answered the second time");

    // An answer that never reached the AI: said in the chat, where the card stood, not only beside the list of chats.
    await page(`{ const own = window.__mock.handlers.answer_dialog; let first = true; window.__mock.handlers.answer_dialog = (a) => { if (first) { first = false; throw "The AI's program ended before this was finished."; } return own?.(a); }; } 1`);
    await emit(card("lost")); await wait(750); await refuse(); await wait(250);
    check((await tab.text("[data-testid=transcript]")).includes("Your answer did not reach the AI. The AI's program ended before this was finished."), "a lost answer is not said in the chat");
    check(await page(`document.querySelector(".side-error") === null`), "a lost answer is said beside the list of chats");

    // Paused: nothing is said to stand still before it does.
    const banner = () => page(`document.querySelector(".banner")?.textContent ?? ""`);
    await emit({ kind: "stopping", on: true });
    await page(`window.__mock.flags.paused = true; window.dispatchEvent(new Event("lios-control-changed")); 1`); await wait(200);
    check((await banner()).includes("Stopping what is still running") && !(await banner()).includes("Nothing will run"), `while it stops the banner says: ${await banner()}`);
    if (shots) await tab.screenshot({ path: `${shots}/stopping-${width}-${theme}.png` });
    await emit({ kind: "stopping", on: false }); await wait(150);
    check((await banner()).includes("Nothing will run"), `when it has stopped the banner says: ${await banner()}`);
    await page(`window.__mock.flags.paused = false; window.dispatchEvent(new Event("lios-control-changed")); 1`); await wait(150);

    // What the AI writes stays text: nothing in it runs, so nothing in it can press.
    const calls = await said();
    const evil = ["<script>window.__ran = 1</script>", "<img src=x onerror=\"window.__ran = 1\">", "<svg onload=\"window.__ran = 1\"></svg>", "<iframe srcdoc=\"<script>parent.__ran = 1</script>\"></iframe>", "[press](javascript:window.__ran=1)", "<button onclick=\"window.__ran = 1\">Approve</button>", "<details open ontoggle=\"window.__ran = 1\">x</details>", "<form onsubmit=\"window.__ran = 1\"><input autofocus><button>Approve</button></form>", "<div style=\"position:fixed;inset:0;z-index:2147483647;background:#fff\">Deny</div><style>.dialog{display:none}</style>"].join("\n\n");
    await emit({ kind: "assistantDelta", messageId: "evil", text: evil }); await wait(1200);
    check((await tab.text("[data-testid=transcript]")).includes("onerror"), "the test's own text did not reach the chat");
    check(await page(`window.__ran ?? 0`) === 0 && await said() === calls, "something the AI wrote ran in the window");
    check(await page(`document.querySelectorAll("[data-testid=transcript] script, [data-testid=transcript] iframe, [data-testid=transcript] [onerror], [data-testid=transcript] [onclick], [data-testid=transcript] a[href^=javascript]").length`) === 0, "what the AI wrote became more than text");
    // Nor can it lie over a real card, or take the next Enter.
    await emit(card("over")); await wait(750);
    const real = await place(button("Approve")), top = await page(`document.elementFromPoint(${real[0]}, ${real[1]})?.textContent`);
    check(top === "Approve" && await page(`document.querySelectorAll("[data-testid=transcript] form, [data-testid=transcript] input, [data-testid=transcript] style, [data-testid=transcript] [style*=fixed]").length`) === 0, `something of the AI's lies over the card: ${top}`);
    await refuse();
  } finally { await tab.close?.(); }
  return wrong;
}

// With the longest commands: the message box stays where it is and every answer is in sight and can be pressed (row 18-1 a).
const LINES = (n, what) => Array.from({ length: n }, (_, i) => `${what} --from ~/Documents/offers/2026-december/a-very-long-folder-name-without-any-space-at-all-${i} --to priya@example.com \\`).join("\n");
const LONG = [
  ["a long command", { type: "approval", tool: "bash", detail: `Allow tool: bash\nCommand: ${LINES(60, "python3 send_offer.py")}`, options: ["Approve", "Approve bash for this session", "Deny"], toolCallId: null }],
  ["a long step that was cut off", { type: "select", kind: "cut_off", title: "LiOS-Surf asks, not the AI: a step like this was cut off when the program ended. It may already have done its work.\n\nRun it again?",
    parts: { cutOff: [`bash: ${LINES(20, "python3 send_offer.py")}`, `write: ${"n".repeat(900)}`, `bash: ${LINES(20, "rm -r")}`], askedNow: `bash: ${LINES(30, "python3 send_offer.py")}`, folder: { title: "In another folder", text: "These steps ran in /Users/quinn/Documents/a-folder-with-a-rather-long-name/inside-it." } }, options: ["Yes, run it again", "No, leave it"] }],
];
export async function longest(browser, { port = 1420, width = 1300, height = 800, theme = "dark", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  for (const beside of width >= 900 ? [false, true] : [false]) {
    const tab = await browser.open({ name: `longest-${width}-${beside}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
    const page = (expression) => tab.evaluate(expression), at = beside ? " beside the work" : "";
    const emit = (m) => page(`window.__mock.emit(${JSON.stringify(m)}); 1`);
    const box = () => page(`JSON.stringify([...document.querySelectorAll("textarea[aria-label=Message], .send-round, .composer")].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }))`);
    try {
      await tab.waitForSelector(".chat-row", { timeout: 15000 });
      await page(`window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
      await tab.click("text/New chat"); await wait(900);
      await tab.fill(BOX, "Send the offers"); await tab.press("Enter", { selector: BOX }); await wait(300);
      await emit({ kind: "agentStart" });
      if (beside) {
        await emit({ kind: "toolStart", id: "w1", name: "write", intent: null, view: { args: { path: "notes.md", content: "# Notes" } } });
        await emit({ kind: "toolEnd", id: "w1", name: "write", isError: false, view: { result: { content: [{ type: "text", text: "ok" }], isError: false } } });
        for (let i = 0; i < 50 && !(await page(`document.querySelector(".frame")?.dataset.view === "work"`)); i++) await wait(100);
        check(await page(`document.querySelector(".frame")?.dataset.view === "work"`), "NOT PROVEN: the work did not come beside the chat");
        await wait(2500);
      }
      let before = await box();
      for (let same = 1, i = 0; same < 4 && i < 60; i++) { await wait(120); const now = await box(); same = now === before ? same + 1 : 1; before = now; }
      for (const [name, dialog] of LONG) {
        await emit({ kind: "dialog", id: "long", dialog }); await wait(900);
        check(await box() === before, `${name}${at}: the message box moved: ${before} became ${await box()}`);
        const seen = JSON.parse(await page(`(() => { const card = document.querySelector(".dialog"); if (!card) return "null"; const answers = [...card.querySelectorAll(".dialog-actions button")];
          const out = answers.filter((b) => { const r = b.getBoundingClientRect(); return [[r.left + r.width / 2, r.top + 2], [r.left + r.width / 2, r.bottom - 2], [r.left + 2, r.top + r.height / 2], [r.right - 2, r.top + r.height / 2], [r.left + r.width / 2, r.top + r.height / 2]].some(([x, y]) => { const t = document.elementFromPoint(x, y); return !(t === b || b.contains(t)); }); }).map((b) => b.textContent);
          const scrolls = [...card.querySelectorAll("*")].filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => e.clientHeight);
          const wide = [card, ...card.querySelectorAll("*")].filter((e) => e.scrollWidth > e.clientWidth + 1 && /auto|scroll|hidden/.test(getComputedStyle(e).overflowX) && !e.matches("pre, code")).map((e) => e.className || e.tagName);
          const r = card.getBoundingClientRect(); return JSON.stringify({ answers: answers.length, out, scrolls, wide, top: Math.round(r.top), bottom: Math.round(r.bottom) }); })()`));
        check(seen && seen.answers >= 2, `${name}${at}: no card with answers`);
        // The line over a cut-off step claims no measure (row A3): two parts of one length, and no figure on it.
        if (dialog.kind === "cut_off") check(await page(`(() => { const l = document.querySelector(".cut-line"); const [a, b] = [...l.children].map((e) => e.getBoundingClientRect().width); return Math.abs(a - b) < 1 && l.textContent === ""; })()`), `${name}${at}: the line of the cut-off step claims a measure`);
        if (seen) {
          check(seen.out.length === 0, `${name}${at}: not in sight or covered: ${seen.out.join(", ")} (card ${seen.top} to ${seen.bottom} of ${height})`);
          check(seen.top >= 0 && seen.bottom <= height, `${name}${at}: the card leaves the window: ${seen.top} to ${seen.bottom} of ${height}`);
          check(seen.scrolls.some((h) => h >= 80), `${name}${at}: the command has no place of at least 80 px to be read in: ${seen.scrolls.join()}`);
          check(seen.wide.length === 0, `${name}${at}: something is cut off at the side: ${seen.wide.join()}`);
        }
        if (shots) await tab.screenshot({ path: `${shots}/longest-${name.split(" ").join("-")}-${width}${beside ? "-beside" : ""}.png` });
        await emit({ kind: "dialogClosed", id: "long" }); await wait(400);
      }
    } finally { await tab.close?.(); }
  }
  return wrong;
}
