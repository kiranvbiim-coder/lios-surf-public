// NOT RUN YET (written without a window). Runs inside the eval tool against the Vite dev server with the mock backend:
//   cd ~/Desktop/lios-surf && npx vite --port 1420 --host 127.0.0.1 &
//   then in eval (js):  const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","THEME","OUT", await Bun.file("scripts/window/ui-plan.eval.js").text()); await f(browser, "light", "docs/design");
// Mock-backed (every picture says "mock"): the Tasks tab and goal in each state, the line in the chat, Jump to latest and Stop.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "ui-plan-" + THEME, url: "http://127.0.0.1:1420/?mock", app: "chromium", viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } });
const shot = (name) => tab.screenshot({ path: `${OUT}/real-20-plan-${name}-${THEME}-mock.png` });
const emit = (m) => tab.evaluate(`window.__mock.emit(${JSON.stringify(m)})`);
const plan = (name) => tab.evaluate(`window.__mock.samplePlans[${JSON.stringify(name)}]`).then((p) => emit({ kind: "plan", plan: p }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const expect = (c, m) => { if (!c) throw new Error(m); };
const text = () => tab.evaluate("document.body.innerText");
const calls = () => tab.evaluate("window.__mock.calls.map((c) => c.cmd)");
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:260,right:340,leftOpen:true,rightOpen:false})); 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("text/New chat");
await sleep(600);

// 1. The AI's tasks appear: the pane opens by itself on Tasks; the goal shows with Pause and Drop; the line in the chat names the task.
await emit({ kind: "agentStart" });
await plan("running");
await sleep(400);
let t = await text();
expect(await tab.evaluate("!!document.querySelector('[data-testid=plan-pane]')"), "the Tasks tab opened by itself");
for (const want of ["Get the notes folder in order", "Working on it", "Pause", "Drop the goal", "Finance Suite: Price the bond with Finance", "Asks you first", "1 of 4 done", "Task 2 of 4: Finance Suite: Price the bond with Finance", "Tasks that change something always ask you first"]) expect(t.includes(want), "missing: " + want);
for (const no of ["Approve", "Plan first", "Do this later", "Repeat"]) expect(!t.includes(no), "must not show: " + no);
expect(!/\/(plan|loop|schedule)\b/.test(t), "no slash text on screen");
await shot("running");
await tab.click("text/Pause");
await sleep(300);
expect((await calls()).includes("goal_op"), "Pause reached the host");

// 2. Paused goal offers Resume; finished tasks show failed and skipped in words and the strip is gone.
await plan("paused");
await sleep(300);
expect((await text()).includes("Resume"), "Resume shows while paused");
await shot("paused");
await plan("done");
await sleep(300);
t = await text();
expect(t.includes("Didn't finish") && t.includes("Skipped") && t.includes("Reached") && !t.includes("Task 2 of"), "end state in words, no strip");
await shot("done");
await emit({ kind: "agentEnd" });

// 5. Streaming feel: scrolled up is not dragged down; Jump to latest brings back; Stop shows while busy.
await emit({ kind: "agentStart" });
for (let i = 0; i < 40; i++) await emit({ kind: "assistantDelta", messageId: "m1", text: `Line ${i} of a long answer.\n\n` });
await tab.evaluate("document.querySelector('.scroll').scrollTop = 0; 1");
await sleep(200);
expect(await tab.evaluate("!!document.querySelector('.jump')"), "Jump to latest shows when scrolled up");
for (let i = 40; i < 50; i++) await emit({ kind: "assistantDelta", messageId: "m1", text: `Line ${i}.\n\n` });
expect(await tab.evaluate("document.querySelector('.scroll').scrollTop < 100"), "not dragged down");
// The Stop button in the message box needs a turn that stays busy; the mock's prompt completes at once, so that is proven by `scrollLogic.test.ts` (roundButton) and left to the real-engine window run.
await shot("away");
await tab.click("text/Jump to latest");
await sleep(600);
expect(await tab.evaluate("!document.querySelector('.jump')"), "the button goes away after jumping");
await tab.close?.();
console.log("ui-plan: all checks passed (mock)");
