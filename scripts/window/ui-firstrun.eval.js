// Mock-backed headless window script (every picture says "mock"). Runs in the eval tool against the Vite dev server:
//   cd ~/Desktop/lios-surf && npx vite --port 1420 --host 127.0.0.1 &
//   then in eval (js):  const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","THEME","OUT", await Bun.file("scripts/window/ui-firstrun.eval.js").text()); await f(browser, "light", "docs/design");
// NOT RUN AGAINST THE RELEASE APP (see j1.mjs for that). First run on the mock: calm empty chat, no folder step, no developer words, "Choose a model" opens the account window with a way to sign in.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "firstrun-" + THEME, url: "http://127.0.0.1:1420/?mock", app: "chromium", viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } });
const shot = (n) => tab.screenshot({ path: `${OUT}/real-firstrun-${n}-${THEME}-mock.png` });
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

await fresh();
let t = await text();
expect(/What shall we work on\?/.test(t) && /Good (morning|afternoon|evening)|Hello|Welcome/.test(t), "the greeting and the question are on the empty screen");
expect(!/Choose a folder|Open a folder|Open a project|Pick a folder/i.test(t), "no folder step on first run");
expect(await tab.evaluate("!!document.querySelector('[data-testid=empty-state]')"), "empty-state shown");
expect(await tab.evaluate("!!document.querySelector('[data-testid=calm-bar]')"), "the calm bar (no Developer mode) is what a new person sees");
expect(!/Permissions|Fast|Slow|Compact/.test(await tab.evaluate("document.querySelector('[data-testid=calm-bar]').innerText")), "no engine controls in the calm bar");
clean(t, "first run");
await shot("1-empty");
// Nothing signed in: the model chip invites a choice and opens the account window.
await tab.click("text/Choose a model");
await sleep(500);
let m = await modal();
expect(/Account and model/.test(m), "the account window opened: " + m.slice(0, 80));
clean(m, "account window");
await shot("2-account");
await tab.click("role/button[name=\"Close\"]");
await sleep(300);
expect(!(await modal()), "the account window closes");
// A first message does not ask for a folder either.
await tab.fill("textarea[aria-label=Message]", "Hello");
expect(await tab.evaluate("!document.querySelector('textarea[aria-label=Message]').disabled"), "the message box is usable on first run");
console.log("ui-firstrun: checks passed (mock)");
