// Words and pictures that did not reach the AI come back into the message box: after the usage limit, Stop, a refusal, with a full storage; and pictures stay
// with the chat they were added to. Runs in the browser copy of the window (`npm run check:window lost`); returns what was wrong.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]";
const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

export async function nothingLost(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `lost-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const calls = async (cmd) => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => c.args))`));
  const emit = async (...all) => { for (const m of all) await page(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(200); };
  const handler = (name, body) => page(`window.__mock.handlers[${JSON.stringify(name)}] = ${body}; 1`);
  const enter = async (text) => { await tab.fill(BOX, text); await wait(150); await tab.press("Enter", { selector: BOX }); await wait(350); };
  const picture = async () => { await page(`(() => { const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(${JSON.stringify(DOT)}), (c) => c.charCodeAt(0))], "dot.png", { type: "image/png" })); const e = new ClipboardEvent("paste", { bubbles: true, cancelable: true }); Object.defineProperty(e, "clipboardData", { value: dt }); document.querySelector(${JSON.stringify(BOX)}).dispatchEvent(e); })(); 1`); await wait(300); };
  const pictures = () => tab.count(".composer .thumb");
  const value = () => tab.value(BOX);
  const empty = async () => { await tab.fill(BOX, ""); for (let n = await pictures(); n > 0; n--) { await tab.click(".composer .thumb button"); await wait(80); } };
  const said = () => tab.text("[data-testid=transcript]");
  const row = (words) => tab.click(`js/[...document.querySelectorAll(".chat-row .item-main")].find((b) => b.textContent.includes(${JSON.stringify(words)}))`);
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/lost-${name}-${width}-${theme}.png` }); };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); localStorage.removeItem("lios.history"); 1`);
    // A chat opened again has something said in it; the mock's has nothing.
    await page(`{ const own = window.__mock.handlers.start_conversation; window.__mock.handlers.start_conversation = (a) => ({ ...own(a), history: a.resume ? [{ role: "user", text: "said earlier" }] : [] }); } 1`);
    await row("Summarise"); await wait(900);

    // The limit is reached before anything is sent.
    await handler("send_prompt", `() => { window.__mock.emit({ kind: "promptResult", id: null, status: "limit", settled: true, error: null }); return { status: "limit", text: null }; }`);
    await picture(); await enter("price the whole book");
    check((await value()) === "price the whole book" && (await pictures()) === 1, `limit: the message did not come back: "${await value()}", ${await pictures()} pictures`);
    await shot("limit");
    // A limit reached in the middle of an answer: the message was used, it does not come back.
    await empty();
    await handler("send_prompt", `() => { for (const e of [{ kind: "agentStart" }, { kind: "assistantDelta", messageId: "m1", text: "Half an answer" }, { kind: "promptResult", id: null, status: "limit", settled: true, error: null }]) window.__mock.emit(e); return new Promise((r) => setTimeout(() => r({ status: "limit", text: null }), 150)); }`);
    await enter("a message that was answered in part");
    check((await value()) === "", `limit in an answer: the message came back though it was used: "${await value()}"`);

    // A refusal.
    await handler("send_prompt", `() => Promise.reject("Sign in first.")`);
    await picture(); await enter("refused words");
    check((await value()) === "refused words" && (await pictures()) === 1, `refusal: "${await value()}", ${await pictures()} pictures`);
    await empty();

    // Stop with messages waiting.
    await handler("send_prompt", `() => new Promise((r) => { window.__end = r; })`);
    await handler("engine_command", `(a) => a.name === "abort_and_restore_queue" ? { steering: [{ text: "waiting one" }], followUp: [{ text: "waiting two", images: [{ type: "image", mimeType: "image/png", data: ${JSON.stringify(DOT)} }] }] } : null`);
    await handler("abort_prompt", `() => { window.__mock.emit({ kind: "queue", steering: [], followUp: [] }); window.__mock.emit({ kind: "promptResult", id: null, status: "aborted", settled: true, error: null }); window.__end?.({ status: "aborted", text: null }); return null; }`);
    await enter("the first task"); await emit({ kind: "agentStart" });
    await enter("waiting one"); await tab.fill(BOX, "waiting two"); await tab.press("Control+Enter", { selector: BOX }); await wait(200);
    await emit({ kind: "queue", steering: ["waiting one"], followUp: ["waiting two"] });
    await tab.fill(BOX, "half typed"); await wait(150);
    await tab.clickIfThere(".composer .send-round.stop");
    await tab.press("Escape", { selector: BOX }); await wait(600);
    const back = await value();
    check(["half typed", "waiting one", "waiting two"].every((w) => back.includes(w)) && back.split("waiting one").length === 2, `Stop: the waiting messages did not come back once each: ${JSON.stringify(back)}`);
    check((await pictures()) === 1, `Stop: the picture of a waiting message is gone: ${await pictures()}`);
    check(!(await said()).includes("waiting one"), "Stop: a message that was taken back still stands in the chat");
    check((await calls("abort_prompt")).length >= 1, "Stop did not stop the AI");
    await shot("stop"); await empty();

    // Pictures and chats.
    await handler("send_prompt", `() => ({ status: "completed", text: null })`);
    await picture(); await row("Fix the report"); await wait(900);
    check((await pictures()) === 0, "a picture went along to another chat");
    await row("Summarise"); await wait(900);
    check((await pictures()) === 1, "a picture did not wait in its own chat");
    await enter("/settings"); await tab.click(".sp > header button:last-child"); await wait(200);
    check((await pictures()) === 1, "a command took the picture away");
    await empty();

    // A full storage.
    await page(`Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); }; window.__mock.calls.length = 0; 1`);
    await enter("sent with a full storage");
    check((await calls("send_prompt")).length === 1, "a full storage stopped the message");
  } catch (e) { wrong.push(`the check itself failed: ${String(e).slice(0, 300)}`); } finally { await tab.close(); }
  return wrong;
}
