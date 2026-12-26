// NOT RUN YET (written without a window; the screenshot run is still to do). Runs inside the eval tool against the Vite dev server with the mock backend:
//   cd ~/Desktop/lios-surf && npx vite --port 1420 --host 127.0.0.1 &
//   then in eval (js):  const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","THEME","OUT", await Bun.file("scripts/window/ui-helpers.eval.js").text()); await f(browser, "light", "docs/design");
// Mock-backed (every picture says "mock"): shows the Helpers tab and the line in the chat in each state, and checks what a person can read and reach.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "ui-helpers-" + THEME, url: "http://127.0.0.1:1420/?mock", app: "chromium", viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } });
const shot = (name) => tab.screenshot({ path: `${OUT}/real-19-helpers-${name}-${THEME}-mock.png` });
const emit = (m) => tab.evaluate(`window.__mock.emit(${JSON.stringify(m)})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const expect = (c, m) => { if (!c) throw new Error(m); };
const text = () => tab.evaluate("document.body.innerText");
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:260,right:340,leftOpen:true,rightOpen:false})); 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("text/New chat");
await sleep(600);
const helper = (id, agent, job, status, more = {}) => ({ id, agent, job, status, stopReason: null, thought: null, steps: [], elapsedMs: 12000, result: null, canStop: status === "working" || status === "waiting", ...more });
const snap = (helpers) => emit({ kind: "helpers", helpers });

// 1. The first helper starts: the right pane opens by itself on the Helpers tab; the line appears in the chat.
await emit({ kind: "agentStart" });
await snap([helper("h1", "explore", "Counting the lines in notes.txt", "working", { thought: "Looking at the second file now.", steps: [{ text: "Reading notes.txt", suite: null, failed: false }] })]);
await sleep(400);
let t = await text();
expect(t.includes("1 helper working"), "the strip says 1 helper working");
expect(await tab.evaluate("!!document.querySelector('[data-testid=helpers-pane]')"), "the Helpers tab opened by itself");
await shot("one");

// 2. Two working, many steps, a Suite named in a step, one waiting.
const steps = ["Reading a.txt", "Reading b.txt", "Reading c.txt", "Reading d.txt", "Reading e.txt"].map((x) => ({ text: x, suite: null, failed: false }));
await snap([
  helper("h1", "explore", "Counting the lines in notes.txt", "working", { steps: [{ text: "bond price", suite: "Finance", failed: false }, ...steps] }),
  helper("h2", "task", "Check the invoices", "working", { thought: "Adding up the totals.", steps: [{ text: "Reading invoices.csv", suite: null, failed: true }] }),
  helper("h3", "reviewer", "Read the report", "waiting"),
]);
await sleep(300);
t = await text();
expect(t.includes("3 helpers working") && t.includes("Finance Suite: bond price") && t.includes("+3 earlier"), "count, Suite step and '+3 earlier' are on screen");
await shot("many");

// 3. Keyboard: Tab reaches Stop; the focus ring is visible (outline set); Enter presses it (the mock answers).
await tab.evaluate("document.activeElement && document.activeElement.blur(); 1");
for (let i = 0; i < 40 && !(await tab.evaluate("!!document.activeElement && !!document.activeElement.closest('[data-testid=helper-card]')")); i++) await tab.press("Tab");
expect(await tab.evaluate("getComputedStyle(document.activeElement).outlineStyle !== 'none'"), "focus is visible on Stop");
await tab.press("Enter");
await sleep(200);
expect(await tab.evaluate("window.__mock.calls.some(c => c.cmd === 'stop_helper')"), "Enter on Stop asked the host to stop that helper");

// 4. Done with a long result, then stopped by Pause AI, then all over.
await snap([
  helper("h1", "explore", "Counting the lines in notes.txt", "done", { result: "The file has 40 lines. ".repeat(12) }),
  helper("h2", "task", "Check the invoices", "stopped", { stopReason: "AI is paused" }),
  helper("h3", "reviewer", "Read the report", "failed", { stopReason: "The file could not be read. Nothing was changed." }),
]);
await sleep(300);
t = await text();
expect(t.includes("Show more") && t.includes("AI is paused") && t.includes("Helpers: all done"), "result, reason and the all-done line");
await shot("over");
const bad = /\b(commands?|tools?|scripts?|process(?:es)?|shell|terminal|json|omp|engine|subagents?)\b/i;
const pane = await tab.evaluate("document.querySelector('[data-testid=helpers-pane]').innerText + ' ' + document.querySelector('[data-testid=helpers-strip]').innerText");
expect(!bad.test(pane), "no developer words in the Helpers tab or the strip: " + pane);
console.log("helpers screens: ok (mock)");
