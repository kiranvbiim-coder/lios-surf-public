// NOT RUN YET (written without a window). Mock-backed headless run of the live chat view (Q.24): every step shows in full, with its real tool name and command. Runs in the eval tool:
//   vite on port 1420 (supervised service named vite), then in eval (js):
//   const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","THEME","OUT", await Bun.file("scripts/window/ui-detailed.eval.js").text()); await f(browser, "light", "docs/design");
// Checks: the "Thinking…" line is on screen within 300 ms of Send (measured in the page with performance.now, before any engine
// event), reasoning streams into a block, running commentary shows small, a running step shows its elapsed time, the whole-turn
// timer moves. Every picture says "mock".
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "ui-detailed-" + THEME, url: "http://127.0.0.1:1420/?mock", app: "chromium", viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } });
const shot = (name) => tab.screenshot({ path: `${OUT}/real-24-detailed-${name}-${THEME}-mock.png` });
const emit = (m) => tab.evaluate(`window.__mock.emit(${JSON.stringify(m)})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const expect = (c, m) => { if (!c) throw new Error(m); };
const text = () => tab.evaluate("document.body.innerText");
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:260,right:340,leftOpen:true,rightOpen:false})); 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("text/New chat");
await sleep(800);

// The mock's prompt must stay busy (like a real turn), so it is held until released. There is no detail level to choose.
await tab.evaluate(`window.__release = null; window.__mock.handlers.send_prompt = () => new Promise((r) => { window.__release = () => r({ status: "completed", text: null }); }); 1`);
await tab.evaluate(`window.__firstFrame = null; window.__pressed = null;
  new MutationObserver(() => { if (window.__pressed !== null && window.__firstFrame === null && document.querySelector('[data-testid=live-status]')) window.__firstFrame = performance.now() - window.__pressed; }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && e.target && e.target.tagName === "TEXTAREA") window.__pressed = performance.now(); }, true); 1`);
await tab.fill("textarea[aria-label=Message]", "What is a 5% 10-year bond worth at a 6% yield?");
await tab.press("Enter", { selector: "textarea[aria-label=Message]" });
await sleep(120);

// 1. First frame: no engine event has been sent yet, and the Thinking line with a timer is already there, within 300 ms.
const ff = await tab.evaluate("window.__firstFrame");
expect(ff !== null && ff < 300, `Thinking line must appear within 300 ms of Send, took ${ff}`);
let t = await text();
expect(/Thinking… \d+ s/.test(t), "Thinking… with a live timer");
expect(await tab.evaluate("document.querySelector('[data-testid=live-status]').dataset.first") === "1", "big first-frame line");
await shot("1-first-frame");
await sleep(1300);
const a = (await text()).match(/Thinking… (\d+) s/);
expect(a && Number(a[1]) >= 1, "the timer moves with no engine event");

// 2. Reasoning streams into the live block; it gives way to the first-frame line.
await emit({ kind: "agentStart" });
const words = "I need the price of a ten year bond with a five percent coupon at a six percent yield. ";
for (let i = 0; i < 12; i++) { await emit({ kind: "thinkingDelta", text: words }); await sleep(40); }
await sleep(250);
expect(await tab.evaluate("!!document.querySelector('[data-testid=thinking][data-state=live]')"), "the thinking block streams");
expect(await tab.evaluate("document.querySelector('[data-testid=live-status]').dataset.first") === "0", "the big line gave way to the block");
expect(await tab.evaluate("document.querySelector('[data-testid=thinking-text]').getBoundingClientRect().height <= 221"), "thinking block capped at 220 px");
await shot("2-thinking");

// 3. Commentary between steps, then a running step with its own elapsed time, and the whole-turn timer.
await emit({ kind: "assistantDelta", messageId: "m1", text: "I'll work out the price with the finance tool." });
await emit({ kind: "toolStart", id: "c1", name: "bash", intent: null, view: { args: { command: "echo working" } } });
await sleep(1400);
expect(await tab.evaluate("!!document.querySelector('[data-testid=commentary]')"), "commentary shows as it arrives, once a step follows it");
expect(await tab.evaluate("!!document.querySelector('[data-testid=step][data-state=running]')"), "a running step");
expect(/bash echo working/.test(await text()), "the running step names its tool and the real command");
const clk = await tab.evaluate("document.querySelector('[data-testid=live-status]')?.textContent ?? ''");
expect(/^\d+ s$/.test(clk) && Number(clk.split(" ")[0]) >= 1, "the running step shows elapsed time: " + clk);
expect(await tab.evaluate("!!document.querySelector('[data-testid=live-status]')"), "the whole turn keeps a moving line");
await shot("3-running-step");

// 4. The step ends, the answer arrives; the line goes away and the answer is not commentary.
await emit({ kind: "toolEnd", id: "c1", name: "bash", isError: false, view: { result: { content: [{ type: "text", text: "working" }], isError: false } } });
await emit({ kind: "assistantDelta", messageId: "m2", text: "The bond is worth about 92.64." });
expect(/bash echo working/.test(await text()), "the finished step keeps its tool name and command");
await emit({ kind: "agentEnd" });
await emit({ kind: "promptResult", status: "completed", error: null });
await tab.evaluate("window.__release && window.__release(); 1");
await sleep(500);
expect(await tab.evaluate("!document.querySelector('[data-testid=live-status]')"), "no live line after the turn");
expect(await tab.evaluate("document.querySelectorAll('[data-testid=commentary]').length") === 1, "only the first message is commentary");
await shot("4-answer");
await tab.close?.();
console.log("ui-detailed: all checks passed (mock)");
