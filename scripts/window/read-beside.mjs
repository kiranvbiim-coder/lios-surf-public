// Other chats while one works: reading one, writing a new one, the card that waits out of sight, and the way back.
// Runs in the browser copy of the window (scripts/window/replay.mjs says how); `readBeside(browser, { port, width, height, theme, shots })` returns what was
// wrong, [] when all held. `shots` is a folder for pictures.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LONG = Array.from({ length: 24 }, (_, i) => `Position ${i + 1}: priced at ${(98.4 + i / 7).toFixed(2)}, duration ${(3.1 + i / 9).toFixed(2)}.`).join("\n\n");

export async function readBeside(browser, { port = 1420, width = 1100, height = 700, theme = "light", shots, app } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `read-beside-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, ...(app ? { app } : {}), viewport: { width, height } });
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/beside-${name}-${width}-${theme}.png`, silent: true }); };
  const emit = async (...all) => { for (const m of all) await tab.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(300); };
  const page = (expression) => tab.evaluate(expression);
  const row = (words) => tab.click(`js/[...document.querySelectorAll(".chat-row .item-main")].find((b) => b.textContent.includes(${JSON.stringify(words)}))`);
  const visible = () => page(`[...document.querySelectorAll("main .scroll")].filter((e) => e.offsetParent).map((e) => e.innerText).join("|")`);
  const calls = (name) => page(`window.__told.filter((c) => c === ${JSON.stringify(name)}).length`);
  const settle = async () => { await page(`window.__end?.(); 1`); await emit({ kind: "promptResult", id: null, status: "completed", settled: true, error: null }); await wait(300); };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)});
      { const h = window.__mock.handlers; window.__told = []; h.send_prompt = () => new Promise((r) => { window.__end = () => r({ status: "completed", text: null }); });
        for (const name of ["answer_dialog", "start_conversation", "send_prompt", "rename_session"]) { const own = h[name]; h[name] = (a) => { window.__told.push(name); return own?.(a); }; }
        const read = h.read_chat; h.read_chat = (a) => { if (window.__unreadable) throw new Error("That chat could not be read."); return read(a); }; } 1`);
    await row("Summarise"); await wait(900);
    await tab.fill("textarea[aria-label=Message]", "Price the whole portfolio"); await tab.press("Enter", { selector: "textarea[aria-label=Message]" }); await wait(300);
    await emit({ kind: "agentStart" }, { kind: "assistantDelta", messageId: "a1", text: LONG }, { kind: "toolStart", id: "t1", name: "bash", intent: null, view: { args: { command: "python3 price_all.py --positions 4200" } } });
    await tab.fill("textarea[aria-label=Message]", "half a thought");
    const starts = await calls("start_conversation");

    await row("Fix the report"); await wait(500);
    check((await visible()).includes("two digits swapped") && !(await visible()).includes("Position 1:"), "the other chat is not the one on screen");
    check(await tab.count(".chat-mark[role=img]") === 1, "the working chat is not marked in the list");
    await shot("1-reading");
    await tab.press("Meta+f"); await wait(200); await tab.fill(".findbar input", "swapped"); await tab.press("Enter", { selector: ".findbar input" }); await wait(200);
    check((await tab.text(".findbar")).includes("1 found"), `find looked elsewhere: ${await tab.text(".findbar")}`);
    await tab.press("Escape", { selector: ".findbar input" });

    await emit({ kind: "dialog", id: "d1", dialog: { type: "approval", tool: "bash", detail: "Allow tool: bash\nCommand: python3 price_all.py --write results.csv", options: ["Approve", "Approve bash for this session", "Deny"], toolCallId: "t1", card: { undoable: false } } });
    check((await tab.text(".sidebar")).includes("Needs you"), "the list does not say that the chat needs an answer");
    await tab.press("Enter"); await tab.press("Escape"); await wait(200);
    check(await calls("answer_dialog") === 0, "a key answered a card that is out of sight");
    await shot("2-needs-you");
    await tab.click("text/Go to it"); await wait(500); await tab.still(".chat-open :is(.dialog, .k-question)");
    check(await page(`document.activeElement?.textContent`) === "Deny", "coming back does not put the keyboard on the card's No");
    check(await page(`(() => { const r = document.querySelector(".chat-open :is(.dialog, .k-question)").getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`), "the waiting card is outside the window");
    check(await tab.value("textarea[aria-label=Message]") === "half a thought", "what was being written is gone");
    await shot("3-back-at-the-card");
    await tab.click("text/Deny"); await wait(300);

    await tab.click("button.new-chat"); await wait(400);
    check(await calls("start_conversation") === starts, "a new chat was started while another works");
    check(await page(`document.activeElement?.getAttribute("aria-label")`) === "Message", "the cursor is not in the new chat's box");
    await tab.fill("textarea[aria-label=Message]", "Now compare it with last quarter"); await tab.press("Enter", { selector: "textarea[aria-label=Message]" }); await wait(200);
    check(await calls("send_prompt") === 1, "the new chat was sent while another works");
    await shot("4-new-chat");
    await tab.click("text/Go to it"); await wait(300); await tab.click("button.new-chat"); await wait(300);
    check(await tab.value("textarea[aria-label=Message]") === "Now compare it with last quarter", "the new chat's text was not kept");

    await page(`window.__unreadable = true; 1`); await row("Fix the report"); await wait(400);
    check((await visible()).includes("could not be read"), "a chat that cannot be read says nothing"); await shot("5-unreadable");
    await page(`window.__unreadable = false; 1`); await row("Fix the report"); await wait(400);
    await settle();
    check((await tab.text("main .read-bar")).includes("Open to continue"), "after the run the chat cannot be opened"); await shot("6-ended");
    // Two chats chosen quickly: the slow answer for the first must not be shown under the second.
    await page(`{ const h = window.__mock.handlers; const read = h.read_chat; h.read_chat = async (a) => { const all = read(a); await new Promise((r) => setTimeout(r, a.sessionId === "s2" ? 500 : 50)); return all; }; const start = h.start_conversation; h.start_conversation = async (a) => { await new Promise((r) => setTimeout(r, 400)); return start(a); }; } 1`);
    await tab.click("button.new-chat"); await wait(900);
    check(await calls("start_conversation") === starts + 1, "after the run a new chat does not start");
    // Written beside a run and sent when it is over; an old chat pressed before the new one is open is not opened, and the message reaches the new chat alone.
    // (Another start that overtakes this one is tested in src/drafts.test.ts: the list offers no way to do it.)
    await tab.fill("textarea[aria-label=Message]", "keep working"); await tab.press("Enter", { selector: "textarea[aria-label=Message]" }); await wait(200);
    await emit({ kind: "agentStart" });
    const sent = await calls("send_prompt");
    await tab.click("button.new-chat"); await wait(200);
    await tab.fill("textarea[aria-label=Message]", "only for the new chat");
    await row("Fix the report"); await row("Summarise"); await wait(800);
    check(!(await visible()).includes("two digits swapped"), "a slow answer for one chat was shown under another");
    await tab.click("button.new-chat"); await wait(200);
    await settle();
    await tab.press("Enter", { selector: "textarea[aria-label=Message]" }); await wait(100);
    await row("Fix the report"); await wait(1400);
    const last = JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => ["start_conversation", "send_prompt"].includes(c.cmd)).slice(-2).map((c) => [c.cmd, c.args.resume ?? c.args.message ?? null]))`));
    check(JSON.stringify(last) === JSON.stringify([["start_conversation", null], ["send_prompt", "only for the new chat"]]) && await calls("send_prompt") === sent + 1, `the message did not go to the new chat alone: ${JSON.stringify(last)}`);
    check((await visible()).includes("two digits swapped"), "the chat pressed meanwhile is not beside the one that answers");
    await tab.click("text/Go to it"); await wait(300);
    check((await visible()).includes("only for the new chat"), "the new chat does not show its first message");
  } catch (e) { wrong.push(`stopped: ${e}`); await shot("stopped"); }
  finally { await tab.close(); }
  return wrong;
}
