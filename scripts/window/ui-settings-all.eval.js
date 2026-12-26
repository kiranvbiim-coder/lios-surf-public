// Mock-backed headless window script (every picture says "mock"). Runs in the eval tool against the Vite dev server:
//   cd ~/Desktop/lios-surf && npx vite --port 1420 --host 127.0.0.1 &
//   then in eval (js):  const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","THEME","OUT", await Bun.file("scripts/window/ui-settings-all.eval.js").text()); await f(browser, "light", "docs/design");
// Settings for the person (calm) and with Developer mode (every engine setting): counts rows shown against the 713-setting catalogue, search, change and reset.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "settingsall-" + THEME, url: "http://127.0.0.1:1420/?mock", app: "chromium", viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } });
const shot = (n) => tab.screenshot({ path: `${OUT}/real-settingsall-${n}-${THEME}-mock.png` });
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

const catalog = JSON.parse(await Bun.file("engineering/settings-catalog.json").text());
const total = Object.keys(catalog.settings).length;
// For everyone: Developer mode OFF, Settings > All settings lists every setting in the catalogue.
await fresh(false);
await tab.click("text/Settings");
await sleep(600);
expect(!(await tab.evaluate("!!document.querySelector('[data-testid=all-settings]')")), "the person's own settings come first");
clean(await modal(), "your settings");
await shot("1-yours");
await tab.click("role/tab[name=\"All settings\"]");
await sleep(800);
expect(await tab.evaluate("!!document.querySelector('[data-testid=all-settings]')"), "All settings is there with Developer mode off");
expect(!(await tab.evaluate("!!document.querySelector('.all-settings .check')")), "no Developer mode switch inside the list when it is off");
const rows = async () => tab.evaluate("[...document.querySelectorAll('[data-key]')].map(r => r.dataset.key)");
const heads = await tab.evaluate("[...document.querySelectorAll('.settings-cats .cat')].map(b => b.innerText.split('\\n')[0])");
let seen = new Set();
for (const c of heads) {
  await tab.click(`.settings-cats .cat:nth-of-type(${heads.indexOf(c) + 1})`); await sleep(120);
  for (const k of await rows()) seen.add(k);
  expect(/^[A-Z][A-Za-z &-]+$/.test(c), "plain heading: " + c);
}
console.log(`${seen.size} of ${total} settings listed under ${heads.length} headings: ${heads.join(" | ")}`);
expect(seen.size === total, `every setting is listed (${seen.size} of ${total})`);
await shot("2-all-settings");
clean(await modal(), "all settings (names and descriptions)");
// Search by plain word and by name; a secret is shown as dots.
const q = ".modal input[type=search]";
await tab.click(q); await tab.type(q, "retry"); await sleep(400);
let found = await rows();
expect(found.includes("retry.enabled") && found.includes("retry.maxRetries"), "searching 'retry' finds both retry settings: " + found.join(","));
await shot("3-search");
await tab.evaluate(`(() => { const i = document.querySelector("${q}"); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, "token"); i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
await sleep(400);
found = await rows();
expect(found.includes("auth.broker.token"), "searching 'token' finds a key setting");
expect(await tab.evaluate("document.querySelector(\"[data-key='auth.broker.token'] input\").type") === "password", "a secret setting is a hidden box");
// Change and Reset through the host.
await tab.evaluate(`(() => { const i = document.querySelector("${q}"); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, "retry"); i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
await sleep(400);
const cb = "[data-key='retry.enabled'] input[type=checkbox]";
const was = await tab.evaluate(`document.querySelector("${cb}").checked`);
await tab.click(cb);
await sleep(300);
expect((await tab.evaluate("window.__mock.calls.filter(c => c.cmd === 'change_setting').length")) === 1, "changing a setting asked the host once");
expect(await tab.evaluate(`document.querySelector("${cb}").checked`) === !was, "the box shows the new value");
expect(/Saved/.test(await text()), "the screen says Saved");
await tab.click("[data-key='retry.enabled'] button.link");
await sleep(300);
expect(await tab.evaluate(`document.querySelector("${cb}").checked`) === was, "Reset puts the default back");
// Developer mode on: the same list, plus the switch.
await fresh(true);
await tab.click("text/Settings"); await sleep(500);
await tab.click("role/tab[name=\"All settings\"]"); await sleep(600);
expect(await tab.evaluate("!!document.querySelector('.all-settings .check')"), "with Developer mode on the list shows its switch");
console.log("ui-settings-all: checks passed (mock)");
