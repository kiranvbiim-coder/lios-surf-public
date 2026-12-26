// Starting chats: "New chat" on an empty new chat starts nothing, and what an earlier chat still sends never lands in the one on screen.
// Runs in the browser copy of the window (scripts/window/replay.mjs says how); `chatStarts(browser, { port })` returns what was wrong, [] when all held.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function chatStarts(browser, { port = 1420 } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: "chat-starts", url: `http://127.0.0.1:${port}/?mock`, viewport: { width: 1100, height: 700 } });
  try {
    await tab.waitForText("New chat", { timeout: 15000 });
    await tab.evaluate(`{ const h = window.__mock.handlers; const start = h.start_conversation; window.__starts = []; h.start_conversation = async (a) => { window.__starts.push({ why: a.why, on: a.onEvent }); await new Promise((r) => setTimeout(r, 600)); return start(a); }; } 1`);
    const whys = async () => JSON.parse(await tab.evaluate(`JSON.stringify(window.__starts.map((s) => s.why))`));
    const words = () => tab.evaluate(`document.querySelector("main").innerText`);
    // Two presses before the window is drawn again, then one more on the empty chat.
    { const at = await tab.place("button.new-chat"); await tab.view.click(...at); await tab.view.click(...at); } await wait(1000);
    await tab.click("button.new-chat"); await wait(1000);
    check((await whys()).join() === "New chat", `an empty new chat was started again: ${await whys()}`);
    check(await tab.evaluate(`document.activeElement?.getAttribute("aria-label") === "Message"`), "the cursor is not in the message box");
    await tab.fill("textarea[aria-label=Message]", "!echo hello"); await tab.press("Enter", { selector: "textarea[aria-label=Message]" }); await wait(500);
    check((await words()).includes("echo hello"), "the command is not shown");
    await tab.click("button.new-chat"); await wait(1000);
    check((await whys()).join() === "New chat,New chat", `a chat with a command in it was not left: ${await whys()}`);
    await tab.evaluate(`window.__starts[0].on.onmessage({ seq: 1, kind: "assistantDelta", messageId: "late", text: "words of the earlier chat" }); 1`); await wait(300);
    check(!(await words()).includes("words of the earlier chat"), "the earlier chat's words are shown in the new one");
    // Another chat pressed while a new one is still starting: whichever way that ends, New chat works again afterwards.
    const say = async (text) => { await tab.fill("textarea[aria-label=Message]", text); await tab.press("Enter", { selector: "textarea[aria-label=Message]" }); await wait(400); };
    await say("!echo one");
    await tab.evaluate(`window.__mock.handlers.list_project_sessions = () => [{ id: "old-1", title: "An older chat", modified: 1790000000, pinned: false }]; 1`);
    { const at = await tab.place("button.new-chat"), other = await tab.place(".chat-row .item-main"); await tab.view.click(...at); await wait(100); await tab.view.click(...other); } await wait(2200);
    const settled = await whys();
    check(settled[2] === "New chat" && settled.length <= 4, `New chat, then another chat at once: ${settled}`);
    await say("!echo two");
    await tab.click("button.new-chat"); await wait(1200);
    const last = await whys();
    check(last.length === settled.length + 1 && last.at(-1) === "New chat", `New chat no longer works after that: ${last}`);
  } finally { await tab.close(); }
  return wrong;
}
