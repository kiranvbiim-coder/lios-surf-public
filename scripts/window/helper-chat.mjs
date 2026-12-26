// One press on a helper's card opens its own chat beside the main one: it grows while the helper works, is asked for only while it is open, and Back leads to where one was. Run by run-checks.mjs (`helperchat`).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]", CHAT = "[data-testid=helper-chat]";
const helper = (name, status, more = {}) => ({ id: name, name, agent: "task", job: `Look up ${name}`, status, stopReason: null, tool: null, toolStartedAt: null, intent: null, tokens: 1200, cost: 0, toolCount: 1, contextTokens: null, contextWindow: null, model: null, retry: null, steps: [], elapsedMs: 9000, result: null, canStop: status === "working", ...more });
const search = (word, done = true, isError = false) => ({ role: "tool", text: "web_search", toolId: `s-${word}`, ...(isError ? { failed: true } : {}), view: { args: { query: `${word} price` }, ...(done ? { result: { content: [{ type: "text", text: isError ? "The search service refused this question." : `found ${word}` }], isError, details: { response: { provider: "x", sources: isError ? [] : [1, 2, 3].map((k) => ({ title: `${word} source ${k}`, url: `https://www.example.com/${word}/${k}`, snippet: `About ${word}.` })) } } } } : {}) } });
const asked = { role: "user", text: "Find today's price of copper, zinc and tin, and say where each one is from." };

export async function helperChat(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: "helper-chat", url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  try {
    const page = (script) => tab.evaluate(script), shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/helper-chat-${name}-${width}.png` }); };
    const emit = async (...all) => { for (const m of all) await page(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(200); };
    const file = (...entries) => page(`window.__file = ${JSON.stringify(entries)}; window.__size = (window.__size ?? 0) + 100; 1`);
    const text = () => page(`document.querySelector("${CHAT}")?.innerText ?? ""`), looks = () => page("window.__looks.length");
    /** Nothing that can be read or pressed reaches out of its place; a row of light round a step may. */
    const fits = async (when, inside = CHAT) => { const out = await page(`(() => { const all = []; if (document.documentElement.scrollWidth > innerWidth) all.push("the page"); for (const place of document.querySelectorAll("${inside}")) { const r = place.getBoundingClientRect(); for (const e of place.querySelectorAll("*")) { const b = e.getBoundingClientRect(); if (b.width && (b.right > r.right + 1 || b.left < r.left - 9) && (e.matches("button, a") || [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()))) all.push(e.className + ": " + e.textContent.slice(0, 40)); } } return all.join("; "); })()`); check(!out, `${when}, wider than its place: ${out}`); };
    const others = Array.from({ length: 6 }, (_, n) => helper(`Other${n + 1}`, "done", { result: "It is done." }));

    await tab.waitForText("New chat", { timeout: 15000 }); await tab.press("Control+o"); // the short way: a step opens when somebody opens it
    await page(`{ const h = window.__mock.handlers; window.__looks = []; window.__stops = []; window.__gone = ""; window.__from = 0;
      h.send_prompt = () => new Promise(() => {}); h.stop_helper = (a) => { window.__stops.push(a.id); };
      h.helper_chat = (a) => { window.__looks.push(a.id + " " + a.seen); if (window.__gone === "long") return { from: 0, entries: [], seen: a.seen, closed: "This helper's chat is too long to be shown here." }; if (window.__gone) throw window.__gone; const from = a.seen ? window.__from : 0; return a.seen === window.__size ? null : { from, entries: window.__file.slice(from), seen: window.__size }; }; } 1`);
    await tab.click("button.new-chat"); await wait(600);
    await tab.fill(BOX, "What do the metals cost?"); await tab.press("Enter", { selector: BOX }); await wait(250);
    await file(asked, search("copper"), search("zinc", false), { role: "ended", text: "" });
    const busy = helper("Metals", "working", { tool: "web_search", toolStartedAt: Date.now(), steps: [{ text: "web_search zinc price", suite: null, failed: false }] });
    await emit({ kind: "agentStart" }, { kind: "helpers", helpers: [...others, busy] });
    await tab.click("[data-testid=helpers-strip] button"); await wait(400);
    check((await looks()) === 0, "a helper's chat was asked for before somebody opened it");
    await fits("cards", "[data-testid=helpers-pane]"); await shot("cards");
    check(await page(`[...document.querySelectorAll("[data-helper] .h-agent")].every((n) => n.getBoundingClientRect().width > 30)`), "a card has no room for its helper's name");

    // It works: what it was asked, one search finished with its result, one running, no fault, no box to write in.
    await page(`document.querySelector(".stage-body").scrollTop = 40; 1`);
    const stood = await page(`document.querySelector(".stage-body").scrollTop`);
    await page(`document.querySelector('[data-helper="Metals"] [data-read]').focus({ preventScroll: true }); 1`); await tab.press("Enter"); await wait(500);
    check(await page(`document.activeElement?.matches("${CHAT} [data-back]")`), "the keyboard is lost when a chat opens");
    let says = await text();
    check(says.includes("Metals") && says.includes("running") && says.includes(asked.text) && says.includes("Searched the web 2 times") && says.includes("copper price") && says.includes("zinc price"), `while it works: ${says}`);
    check(!/not finished|error|no longer/i.test(says) && (await tab.count(`${CHAT} textarea`)) === 0, `while it works something is said to be wrong: ${says}`);
    check((await page(`[...document.querySelectorAll("${CHAT} .stepview")].map((s) => s.dataset.state).join()`)) === "done,running", "the running search does not look as if it runs");
    check(await page(`(() => { const n = document.querySelector("${CHAT} .h-agent"); return n.scrollWidth <= n.clientWidth; })()`), "a short name is cut");
    check((await tab.count(`${CHAT} [data-stop]`)) === 1 && (await tab.text(BOX)) !== null, "no Stop for this helper, or the main chat is gone");
    await fits("working"); await shot("working");

    // It goes on: the lines grow by themselves, an opened step stays open, and nothing new is no new drawing.
    await tab.click(`${CHAT} .tv-head`); await wait(250);
    await page(`window.__step = document.querySelector("${CHAT} .stepview"); 1`);
    await page("window.__from = 2; 1");
    await file(asked, search("copper"), search("zinc"), search("tin", true, true), { role: "assistant", text: `Copper stands at 9,812 [a](https://www.example.com/copper/2), the key was [hidden]. ${"It rose for the third week. ".repeat(60)}` });
    await wait(2400);
    says = await text();
    check(says.includes("Copper stands at 9,812") && says.includes("Searched the web 3 times"), `it did not grow: ${says.slice(0, 600)}`);
    check(await page(`__step.isConnected && __step.querySelector(".tv-head").getAttribute("aria-expanded") === "true"`), "the step somebody opened was drawn anew");
    check((await page(`(window.__looks.at(-1))`)) === `Metals ${await page("window.__size")}`, "it asks for all of it again when nothing is new");

    // Stop reaches this helper alone; then the end: status, sources, and nobody asks any more.
    await tab.click(`${CHAT} [data-stop]`); await wait(150);
    check((await page("window.__stops.join()")) === "Metals", "Stop did not reach the helper");
    await emit({ kind: "helpers", helpers: [...others, helper("Metals", "done", { result: "Copper stands at 9,812." })] });
    await wait(2300);
    const after = await looks(); await wait(1500);
    says = await text();
    check((await looks()) === after, "a helper that is done is still asked");
    check(says.includes("completed") && (await tab.count(`${CHAT} [data-stop]`)) === 0 && (await tab.count(`${CHAT} [data-testid=sources] li`)) === 1, `at its end: ${says.slice(-400)}`);
    await fits("done"); await shot("done");
    await tab.click(`${CHAT} [data-testid=sources] a`); 

    // Back to where one was.
    await tab.click(`${CHAT} [data-back]`); await wait(300);
    check((await tab.count(CHAT)) === 0 && Math.abs((await page(`document.querySelector(".stage-body").scrollTop`)) - stood) < 2, "Back does not lead to where one was");
    check((await page(`document.activeElement?.closest("[data-helper]")?.dataset.helper`)) === "Metals", "the keyboard is not back on the card");

    // Stopped by hand, and gone.
    await file(asked, search("copper"), { ...search("zinc"), failed: true }, { role: "ended", text: "" });
    await emit({ kind: "helpers", helpers: [...others, helper("Metals", "stopped", { stopReason: "You stopped it" })] });
    await page(`document.querySelector('[data-helper="Metals"] [data-read]').click(); 1`); await wait(500);
    says = await text();
    check(says.includes("aborted") && says.includes("You stopped it") && says.includes("was not finished"), `stopped: ${says}`);
    await shot("stopped");
    await emit({ kind: "helpers", helpers: others });
    says = await text();
    check(says.includes("This helper is no longer there.") && says.includes("copper price"), `gone: ${says}`);
    await fits("gone"); await shot("gone");
    await tab.click(`${CHAT} [data-back]`); await wait(200);
    await page(`window.__gone = "This helper is no longer there."; 1`); await page(`document.querySelector('[data-helper="Other1"] [data-read]').click(); 1`); await wait(500);
    says = await text();
    check(says.includes("This helper is no longer there.") && !says.includes("Opening the chat"), `not to be read: ${says}`);
    await tab.click(`${CHAT} [data-back]`); await wait(200);
    await page(`window.__gone = "long"; 1`); await emit({ kind: "helpers", helpers: [...others, busy] });
    await page(`document.querySelector('[data-helper="Metals"] [data-read]').click(); 1`); await wait(400);
    const once = await looks(); await wait(1700); says = await text();
    check(says.includes("too long to be shown here") && (await looks()) === once, `too long: asked ${(await looks()) - once} times more; ${says}`);
  } catch (e) { wrong.push(String(e)); } finally { await tab.close(); }
  return wrong;
}
