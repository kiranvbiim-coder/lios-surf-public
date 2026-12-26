// Mock-backed headless window script (every picture says "mock"). Runs in the eval tool against the Vite dev server:
//   cd ~/Desktop/lios-surf && npx vite --port 1420 --host 127.0.0.1 &
//   then in eval (js):  const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","THEME","OUT", await Bun.file("scripts/window/ui-more.eval.js").text()); await f(browser, "light", "docs/design");
// The More window for everyone: no Developer mode, opened by a slash command, all 12 tabs open with their own body.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "more-" + THEME, url: "http://127.0.0.1:1420/?mock", app: "chromium", viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } });
const shot = (n) => tab.screenshot({ path: `${OUT}/real-more-${n}-${THEME}-mock.png` });
const emit = (m) => tab.evaluate(`window.__mock.emit(${JSON.stringify(m)})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const expect = (c, m) => { if (!c) throw new Error(m); };
const text = () => tab.evaluate("document.body.innerText");
const modal = () => tab.evaluate("document.querySelector('.modal')?.innerText ?? ''");
const calls = (cmd) => tab.evaluate(`window.__mock.calls.filter(c => c.cmd === ${JSON.stringify(cmd)}).length`);
// Words a person must never read on a screen (plain-words rule). The engine name and raw JSON are checked too.
const FORBIDDEN = /\b(omp|oh[- ]my[- ]pi|tool_call|toolCall|mcp__|stack trace|traceback|undefined|\[object|stdio|json-rpc)\b|\/Users\/|\bsk-[A-Za-z0-9]|\bBearer\s+[A-Za-z0-9]/i;
const clean = (t, where) => { const h = FORBIDDEN.exec(t); expect(!h, `developer word on screen (${where}): ${h && h[0]}`); };
/** Open the app fresh. dev: Developer mode on from the start. */
async function fresh(dev = false) {
  await tab.evaluate(`localStorage.clear(); localStorage.setItem("lios.layout.v1", JSON.stringify({left:260,right:340,leftOpen:true,rightOpen:false})); 1`);
  if (dev) await tab.evaluate("localStorage.setItem('lios.dev','1'); 1");
  await tab.reload();
  await tab.waitForText("What shall we work on?", { timeout: 15000 });
  await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
}

const TABS = { "Chat": /Copy last reply/, "Session": /Steering messages/, "Goal": /A goal keeps the AI working/, "Side question": /Ask something on the side/, "Queue": /Nothing is waiting/, "Run a command": /Runs on this computer/, "Browser": /Connect my Chrome|your own Chrome/, "Subagents": /No subagents running|Cancel/, "Stats": /Tokens/, "Shortcuts": /Slash commands in the message box/, "Console": /engine commands/ };
const RAW = new Set(["Goal", "Console"]); // raw JSON or a command list by design: More is the engine's full set for everyone
await fresh(false); // Developer mode OFF the whole time
await tab.click("text/New chat");
await sleep(500);
expect(await tab.evaluate("[...document.querySelectorAll('[data-testid=calm-bar] button')].some(b => b.innerText === 'More')"), "the calm bar has a More button for everyone (Developer mode is off)");
await tab.click("[data-testid=more-button]");
await sleep(400);
expect(await tab.evaluate("document.querySelectorAll('.modal [role=tab]').length") === 12, "the More button opens the More window with its 12 tabs");
await shot("0-from-button");
await tab.click("role/button[name=\"Close\"]");
await sleep(250);
for (const [cmd, tabName] of [["/queue", "Queue"], ["/goal", "Goal"], ["/hotkeys", "Shortcuts"], ["/btw", "Side question"], ["/copy", "Chat"], ["/agents", "Subagents"], ["/debug", "Stats"]]) {
  await tab.fill("textarea[aria-label=Message]", cmd);
  await tab.press("Enter", { selector: "textarea[aria-label=Message]" });
  await sleep(500);
  expect(await tab.evaluate("!!document.querySelector('.modal [role=tablist]')"), `${cmd} opened the More window`);
  expect(await tab.evaluate("document.querySelector('[role=tab][aria-selected=true]').innerText") === tabName, `${cmd} lands on ${tabName}`);
  await tab.click("role/button[name=\"Close\"]");
  await sleep(250);
}
expect((await tab.evaluate("window.__mock.calls.filter(c => c.cmd === 'send_prompt').length")) === 0, "those slash commands were not sent to the AI as messages");
await tab.fill("textarea[aria-label=Message]", "/queue");
await tab.press("Enter", { selector: "textarea[aria-label=Message]" });
await sleep(500);
const names = await tab.evaluate("[...document.querySelectorAll('[role=tab]')].map(b => b.innerText)");
expect(JSON.stringify(names) === JSON.stringify(Object.keys(TABS)), "all 12 tabs for everyone, in order: " + names.join(", "));
for (const [name, marker] of Object.entries(TABS)) {
  await tab.click(`role/tab[name="${name}"]`);
  await sleep(350);
  const body = await tab.evaluate("document.querySelector('.tab-body').innerText");
  expect(marker.test(body), `${name}: its own body is shown (${body.slice(0, 60)})`);
  if (!RAW.has(name)) clean(body, "More > " + name);
  if (name === "Console") await shot("2-console");
}
await shot("1-more");
console.log("ui-more: checks passed (mock)");
