// What cannot be taken back is asked first, in the window itself: the packaged app has no confirm() and no prompt().
// Runs in the browser copy of the window (`npm run check:window questions`); returns what was wrong.
import { dots } from "./places.mjs";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]";

export async function questions(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `questions-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const calls = async (cmd) => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => c.args))`));
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/questions-${name}-${width}-${theme}.png` }); };
  const focused = () => page(`document.activeElement?.textContent`);
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); 1`);
    await tab.click("button.new-chat"); await wait(900);

    await tab.fill(BOX, "/git"); await wait(200); await tab.press("Escape", { selector: BOX }); await tab.press("Enter", { selector: BOX }); await wait(400);
    await tab.click("text/Discard"); await wait(200); await shot("discard");
    check((await calls("git_discard")).length === 0, "Discard threw the changes away unasked");
    check((await tab.text(".git")).includes("Put report.txt back as it was in the last commit?") && (await focused()) === "Keep it", `Discard does not ask with the keyboard on the safe answer: ${await focused()}`);
    await tab.click("text/Keep it"); await wait(150);
    check((await calls("git_discard")).length === 0, "Keep it threw the changes away");
    await tab.click("text/Discard"); await wait(150); await tab.click("text/Yes, put it back"); await wait(200);
    check((await calls("git_discard")).length === 1, "Yes, put it back did nothing");
    const asks = async (n) => { await tab.click(`js/[...document.querySelectorAll(".git-row button")].filter((b) => b.textContent === "Discard")[${n}]`); await wait(150); const said = await page(`document.querySelector(".git .ask-first span").textContent`); if (n === 2) await shot("rename"); await tab.press("Escape"); await wait(100); return said; };
    check((await asks(1)) === "Move notes.md to the Trash?" && (await asks(2)) === "Move plan.md to the Trash, and put draft.md back as it was in the last commit?", "a new or a renamed file is not asked about in its own words");
    await tab.clickIfThere(".stage[data-on] .k-page > .k-head button"); await wait(500);

    await dots(tab, "More for this chat"); await wait(300);
    await tab.click(`js/[...document.querySelectorAll(".sp [role=tab]")].find((b) => b.textContent.trim() === "Chat")`); await wait(300); // ••• opens Session
    await tab.click("text/Clear the conversation"); await wait(200); await shot("clear");
    const cleared = async () => (await calls("clear_context")).length + (await calls("engine_command")).filter((a) => a.name === "clear_context").length;
    check((await cleared()) === 0 && (await focused()) === "Keep it", "Clear the conversation does not ask first");
    await tab.click("text/Yes, clear"); await wait(300);
    check((await cleared()) === 1, "Yes, clear did nothing");
    check((await tab.text("[data-testid=transcript]")).includes("starts fresh from here"), "the chat does not say that the AI starts fresh");

    // A typed delete asks as the list does, and deletes through the list.
    await page(`{ const own = window.__mock.handlers.start_conversation; window.__mock.handlers.start_conversation = (a) => ({ ...own(a), history: a.resume ? [{ role: "user", text: "said earlier" }] : [] }); } 1`);
    // As a person does: the page is closed first.
    await tab.clickIfThere(":is(.sp > header button:last-child, .stage[data-on] .k-page > .k-head button)"); await wait(300);
    await tab.click(`js/[...document.querySelectorAll(".chat-row .item-main")].find((b) => b.textContent.includes("Summarise"))`); await wait(900);
    // A question with a clock: the one behind it keeps its own time while it waits, and one whose time is over leaves nothing to press.
    const emit = (m) => page(`window.__mock.emit(${JSON.stringify(m)}); 1`), CARD = ".dialogs .card-rest", card = () => page(`document.querySelector(${JSON.stringify(CARD)})?.innerText ?? ""`);
    await emit({ kind: "dialog", id: "clock1", dialog: { type: "select", title: "Which tray?", options: ["Upper", "Lower"], timeoutMs: 8000 } });
    await emit({ kind: "dialog", id: "clock2", dialog: { type: "confirm", title: "Print now?", message: "Twelve pages.", timeoutMs: 9000 } });
    await wait(2500); check(/Closes by itself in [3-6] s\. Then nothing is chosen\./.test(await card()), `a question with a clock does not count down: ${await card()}`); await shot("clock");
    await wait(2000); await emit({ kind: "dialogClosed", id: "clock1" }); await wait(300); check(/Print now\?[^]*Closes by itself in [2-5] s\. That is not a yes\./.test(await card()), `a question that waited does not say the time that is left: ${await card()}`);
    await wait(4800); check((await card()).includes("The time for this question is over. That was not a yes.") && (await page(`[...document.querySelectorAll(${JSON.stringify(`${CARD} button`)})].map((b) => b.textContent).join()`)) === "Close", `a question whose time is over can still be pressed: ${await card()}`);
    await emit({ kind: "dialogClosed", id: "clock2" }); await wait(300); check((await tab.count(CARD)) === 0, "a question that is over stays");
    await emit({ kind: "dialog", id: "short", dialog: { type: "editor", title: "Why?", prefill: "", enterSends: true } }); await wait(1500);
    const FIELD = `${CARD} textarea`; await tab.fill(FIELD, "Because"); await tab.press("Shift+Enter", { selector: FIELD }); await wait(100); const early = (await calls("answer_dialog")).filter((c) => c.id === "short").length;
    await tab.press("Enter", { selector: FIELD }); await wait(300); const sent = (await calls("answer_dialog")).filter((c) => c.id === "short");
    check(early === 0 && sent.length === 1 && sent[0].answer.value.startsWith("Because"), `Enter does not send a short answer, or Shift+Enter does: ${early}, ${JSON.stringify(sent)}`);
    const typed = async () => { await tab.fill(BOX, "/session delete"); await wait(150); await tab.press("Escape", { selector: BOX }); await tab.press("Enter", { selector: BOX }); await wait(400); };
    await typed(); await shot("delete");
    check((await calls("send_prompt")).length === 0 && (await calls("delete_session")).length === 0, "/session delete went off without a question");
    check((await tab.text("[data-testid=transcript]")).includes("Delete this chat? It goes to the Trash.") && (await focused()) === "Keep it", "/session delete does not ask with the keyboard on the safe answer");
    await tab.press("Escape"); await wait(200);
    check(!(await tab.text("[data-testid=transcript]")).includes("Delete this chat"), "Escape does not take the question away");
    await typed(); await tab.click("text/Yes, delete"); await wait(500);
    const gone = await calls("delete_session");
    check(gone.length === 1 && gone[0].sessionId === "s1" && !(await tab.text("[data-testid=transcript]")).includes("said earlier"), `Yes, delete: ${JSON.stringify(gone)}, or the deleted chat still stands there`);
  } catch (e) { wrong.push(`the check itself failed: ${String(e).slice(0, 300)}`); } finally { await tab.close(); }
  return wrong;
}
