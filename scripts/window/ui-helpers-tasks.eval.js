// Runs inside the eval tool (needs the `browser` global), mock backend on port 1421 (see ui-steps-live.eval.js for how to run).
// Mock-backed: the Helpers and Tasks panels with the engine's own wording (no host sentences).
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "ui-ht-" + THEME, url: "http://127.0.0.1:1421/?mock", app: "chromium", viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } });
const shot = (name) => tab.screenshot({ path: `${OUT}/${name}-${THEME}-mock.png` });
const emit = (m) => tab.evaluate(`window.__mock.emit(${JSON.stringify(m)})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:240,right:380,leftOpen:true,rightOpen:false})); document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("text/New chat");
await sleep(500);
await emit({ kind: "agentStart" });
const helper = (id, agent, job, status, more = {}) => ({ id, agent, job, status, stopReason: null, thought: null, steps: [], elapsedMs: 12000, result: null, canStop: status === "working", ...more });
await emit({ kind: "helpers", helpers: [
  helper("h1", "explore", "Count the lines in notes.txt", "working", { thought: "I will open the file and count.", steps: [
    { text: "read notes.txt", suite: null, failed: false },
    { text: "grep TODO src", suite: null, failed: false },
    { text: "bash wc -l notes.txt", suite: null, failed: true } ] }),
  helper("h2", "task", "Price the bond", "done", { result: "The price is 100.00.", elapsedMs: 8000, steps: [{ text: "mcp__finance_calc_bond_price faceValue 100", suite: "Finance", failed: false }] }),
] });
await sleep(600);
await shot("helpers");
await tab.evaluate(`window.__mock.emit({ kind: "plan", plan: window.__mock.samplePlans["running"] })`);
await sleep(300);
await tab.click("text/Tasks").catch(() => {});
await sleep(500);
await shot("tasks");
