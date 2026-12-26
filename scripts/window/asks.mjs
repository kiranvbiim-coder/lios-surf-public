// While a question waits the light falls on it alone: list, title bar and work go one step darker and come back under the hand. Messages that wait for their turn stand as
// a small stack over the message box, the next one in front; the box does not move for them, and a press opens the list (`npm run check:window asks`). Real mouse and keys.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]", STACK = ".waiting-stack";

export async function asks(browser, { port = 1420, width = 1300, height = 800, theme = "dark", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `asks-${width}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const emit = async (m) => { await page(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(300); };
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/asks-${name}-${width}-${theme}.png` }); };
  const light = (what) => page(`Number(getComputedStyle(document.querySelector(${JSON.stringify(what)})).opacity)`);
  const box = () => page(`(() => { const r = document.querySelector(".composer form").getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(); })()`);
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
    await tab.click("button.new-chat"); await wait(900);
    await tab.fill(BOX, "Compare the two offers"); await tab.press("Enter", { selector: BOX }); await wait(300);
    await emit({ kind: "agentStart" }); await wait(2200);
    check((await tab.count(STACK)) === 0, "a stack stands though nothing waits");
    const before = await box();
    await emit({ kind: "queue", steering: ["Look at the second page first"], followUp: ["Then write the summary", "And send me the file"] });
    await wait(500);
    const said = await tab.text(STACK);
    check(/Look at the second page first/.test(said) && /3/.test(said), `the stack says ${said}`);
    check((await box()) === before, `the waiting messages move the message box from ${before} to ${await box()}`);
    const over = await page(`(() => { const s = document.querySelector(${JSON.stringify(STACK)}).getBoundingClientRect(), f = document.querySelector(".composer form").getBoundingClientRect(); return s.bottom <= f.top && s.left >= f.left && s.right <= f.right; })()`);
    check(over, "the stack does not stand on the message box"); await shot("waiting");
    await tab.click(STACK); await wait(700);
    check(/Send next/.test(await tab.text("[data-testid=queue]") ?? ""), "a press on the stack does not open what waits"); await shot("queue");
    await tab.press("Escape"); await wait(700);
    await tab.press("Enter", { selector: STACK }); await wait(700);
    check((await tab.count("[data-testid=queue]")) === 1, "Enter on the stack does not open what waits"); await tab.press("Escape"); await wait(700);
    // Eight commands that go on in the background (row A5): a list of their own that scrolls, the message box whole and where it was, nothing of the chat under it.
    await emit({ kind: "running", commands: Array.from({ length: 8 }, (_, i) => ({ id: `job_${i}`, command: `python3 watch_prices_of_market_${i}.py --every 5m --write ~/Documents/prices/market-${i}.csv` })) }); await wait(900);
    const eight = JSON.parse(await page(`(() => { const l = document.querySelector("[data-testid=running-commands]"), r = l.getBoundingClientRect(), f = document.querySelector(".composer form").getBoundingClientRect(), s = document.querySelector(".chat-open .scroll").getBoundingClientRect(); return JSON.stringify({ says: l.innerText, high: r.height, over: r.bottom <= f.top + 1, chat: Math.round(r.top - s.bottom), inside: f.bottom <= innerHeight, wide: l.scrollWidth <= l.clientWidth + 1 }); })()`));
    check(/8 still running/.test(eight.says) && eight.high <= 220 && eight.over && eight.inside && eight.wide, `eight background commands: ${JSON.stringify({ ...eight, says: eight.says.slice(0, 40) })}`);
    check(eight.chat >= -1, `the background commands lie over the chat by ${-eight.chat} px`); check((await box()) === before, "eight background commands move the message box"); await shot("eight");
    await emit({ kind: "running", commands: [] }); await wait(600);
    // The question.
    const list = (await tab.count(".list-column")) === 1;
    check((await light(".titlebar")) === 1, "the title bar is dark though nothing asks");
    await tab.focus(BOX); await tab.view.click(width / 2, 4 + height / 2); await wait(200);
    await emit({ kind: "dialog", id: "q1", dialog: { type: "approval", tool: "bash", detail: "Allow tool: bash\nCommand: rm -r drafts", options: ["Approve", "Deny"], toolCallId: null } });
    await wait(900);
    check((await light(".titlebar")) < 0.8 && (!list || (await light(".list-column")) < 0.8), "the rest of the window does not go darker while a question waits");
    check((await light(".card")) === 1, "the question itself goes dark"); check((await box()) === before, "the question moves the message box"); await shot("question");
    if (list) { await tab.focus(".list-column .item-main"); await wait(1500); check((await light(".list-column")) === 1, "the list stays dark under the keyboard"); }
    await tab.click("js/[...document.querySelectorAll('.card button')].find((b) => b.textContent === 'Deny')"); await wait(1200);
    check((await light(".titlebar")) === 1, "the window stays dark after the answer");
    await emit({ kind: "queue", steering: [], followUp: [] }); await wait(400);
    check((await tab.count(STACK)) === 0, "the stack stays though nothing waits any more");
  } catch (e) { wrong.push(`stopped: ${String(e).slice(0, 300)}`); await shot("stopped").catch(() => {}); } finally { await tab.close(); }
  return wrong;
}
