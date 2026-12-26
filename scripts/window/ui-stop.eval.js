// Mock-backed headless window script (every picture says "mock"). Runs in the eval tool against the Vite dev server:
//   cd ~/Desktop/lios-surf && npx vite --port 1420 --host 127.0.0.1 &
//   then in eval (js):  const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","THEME","OUT", await Bun.file("scripts/window/ui-stop.eval.js").text()); await f(browser, "light", "docs/design");
// Stop in the composer: the round Stop button while a turn runs, Esc, what the chat says, the next message works.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "stop-" + THEME, url: "http://127.0.0.1:1420/?mock", app: "chromium", viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } });
const shot = (n) => tab.screenshot({ path: `${OUT}/real-stop-${n}-${THEME}-mock.png` });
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
await tab.click("text/New chat");
await sleep(600);
// A held turn, like a real one: the prompt stays busy until released. Esc and the Stop button both call abort_prompt, which ends it like the engine does.
await tab.evaluate(`window.__end = null; window.__mock.handlers.send_prompt = () => new Promise((r) => { window.__end = (s) => r({ status: s, text: null }); });
  window.__mock.handlers.abort_prompt = () => { setTimeout(() => { window.__mock.emit({ kind: "agentEnd" }); window.__mock.emit({ kind: "promptResult", status: "aborted", error: null }); window.__end && window.__end("aborted"); }, 50); return null; }; 1`);
const box = "textarea[aria-label=Message]";
expect(await tab.evaluate("!document.querySelector('button[aria-label=Stop]')"), "no Stop button while idle");
for (const how of ["button", "escape"]) {
  await tab.fill(box, "Write an essay about bonds.");
  await tab.press("Enter", { selector: box });
  await sleep(400);
  expect(await tab.evaluate("!!document.querySelector('button.send-round.stop[aria-label=Stop]')"), "the round Stop button is where Send was");
  expect(await tab.evaluate("document.querySelector('button[aria-label=Stop]').getBoundingClientRect().width >= 28"), "Stop is big enough to hit");
  const before = await calls("abort_prompt");
  if (how === "button") await tab.click("button[aria-label=Stop]");
  else { await tab.focus?.(box); await tab.press("Escape", { selector: box }); }
  await sleep(500);
  expect((await calls("abort_prompt")) === before + 1, `${how}: the host was asked to stop exactly once`);
  const t = await text();
  expect(/Stopped\./.test(t), `${how}: the chat says "Stopped."`);
  expect(await tab.evaluate("!document.querySelector('button[aria-label=Stop]')"), `${how}: Stop gives way to Send again`);
  clean(t, "after stop (" + how + ")");
  await shot("1-stopped-" + how);
  // The next message works after a stop.
  await tab.evaluate("window.__mock.handlers.send_prompt = () => ({ status: 'completed', text: null }); 1");
  await tab.fill(box, "Say hello.");
  await tab.press("Enter", { selector: box });
  await sleep(400);
  expect(await tab.evaluate("!document.querySelector('[data-testid=live-status]')"), `${how}: the next message finished normally`);
  await tab.evaluate(`window.__mock.handlers.send_prompt = () => new Promise((r) => { window.__end = (s) => r({ status: s, text: null }); }); 1`);
}
console.log("ui-stop: checks passed (mock)");
