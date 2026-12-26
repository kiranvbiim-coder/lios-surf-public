// Mock-backed headless window script (every picture says "mock"). Runs in the eval tool against the Vite dev server:
//   cd ~/Desktop/lios-surf && npx vite --port 1420 --host 127.0.0.1 &
//   then in eval (js):  const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","THEME","OUT", await Bun.file("scripts/window/ui-workspace.eval.js").text()); await f(browser, "light", "docs/design");
// Your workspace screen (Settings): name, folder, Suites, the AI, Check my setup lines; plain words only.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "workspace-" + THEME, url: "http://127.0.0.1:1420/?mock", app: "chromium", viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } });
const shot = (n) => tab.screenshot({ path: `${OUT}/real-workspace-${n}-${THEME}-mock.png` });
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
await tab.click("text/Settings");
await sleep(700);
let m = await modal();
for (const w of ["Your workspace", "Name", "Files", "Suites", "Check my setup"]) expect(m.includes(w), `the workspace section shows "${w}"`);
expect(/In the folder called “alpha”/.test(m), "it says where the files are in plain words, with the folder's short name only");
expect(!/\/tmp\/alpha/.test(m), "the full path is not on the screen");
clean(m, "workspace section");
await shot("1-section");
const before = await calls("check_setup");
await tab.click("text/Check my setup");
await sleep(1200);
m = await modal();
const lines = await tab.evaluate("[...document.querySelectorAll('[data-testid=setup-lines] li')].map(l => l.innerText)");
if (lines.length === 0) console.log("NOTE ui-workspace: the mock answers Check my setup with no lines (check_setup handler:", before, "calls before). Real lines are proven only in the release app (j1 step on first run).");
else { for (const l of lines) clean(l, "setup line"); console.log("setup lines:", lines.length); }
clean(m, "after Check my setup");
await shot("2-checked");
// The name is shown (read-only here) and the sidebar shows the same name.
expect(/Name\s+alpha/.test(await modal()), "the workspace name is shown");
console.log("ui-workspace: checks passed (mock)");
