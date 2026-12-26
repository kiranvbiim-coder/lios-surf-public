// Runs inside the eval tool (needs the `browser` global) against the Vite dev server with the mock backend (mock-backed:
// no real Company exists and these failure states are hard to reach in the real app). Writes docs/design/real-08-*-mock.png.
//   const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","THEME","OUT", await Bun.file("scripts/window/ui-states-shots.eval.js").text());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tab = await browser.open({ name: "ui-states-" + THEME, url: "http://127.0.0.1:1420/?mock", app: "chromium", viewport: { width: 1280, height: 800, deviceScaleFactor: 1 } });
const shot = (n) => tab.screenshot({ path: `${OUT}/real-08-${n}-${THEME}-mock.png`, silent: true });
const ev = (js) => tab.evaluate(js);
const fresh = async (setup = "") => {
  await tab.goto("http://127.0.0.1:1420/?mock");
  await ev(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:260,right:340,leftOpen:true,rightOpen:false})); 1`);
  await tab.reload(); await tab.waitForText("New chat", { timeout: 15000 });
  await ev(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); ${setup}; 1`);
};
const finance = (licence, blocked) => `(() => { const base = window.__mock.handlers.list_modules(); base.modules[0].licensed = true; base.modules[0].licence = ${JSON.stringify(licence)}; base.modules[0].licenceBlocked = ${blocked}; window.__mock.handlers.list_modules = () => base; })()`;
// Company: paste, error, summary, list, disconnect.
await fresh(); await tab.click("text/Suites"); await sleep(500); await tab.click("text/Connect to a company…"); await sleep(400);
await shot("company-paste");
await tab.fill("input[aria-label='Connection code']", "junk-code"); await tab.click('role/button[name="Connect" exact]'); await tab.waitForText("doesn't look right", { timeout: 8000 }); await sleep(300);
await shot("company-error");
await tab.fill("input[aria-label='Connection code']", "acme-demo-code"); await tab.click('role/button[name="Connect" exact]'); await tab.waitForText("Connected to Acme Ltd", { timeout: 8000 }); await sleep(300);
await shot("company-summary");
await tab.click("text/Done"); await sleep(500);
await tab.evaluate(() => { document.querySelector(".modal-body").scrollTop = 220; });
await shot("company-in-suites");
await tab.click("text/Disconnect"); await sleep(300);
await tab.evaluate(() => { document.querySelector(".modal-body").scrollTop = 400; });
await shot("company-disconnect");
// Settings.
await fresh(); await tab.click("text/Settings"); await sleep(700); await shot("settings-safety");
// States.
await fresh(`window.__mock.handlers.list_modules = () => ({ modules: [], problems: [] })`); await tab.click("text/New chat"); await sleep(700); await shot("states-no-suite");
await fresh(`window.__mock.handlers.modules_waiting = () => ["LiOS Finance"]`); await tab.click("text/New chat"); await sleep(900); await shot("states-suite-starting");
await fresh(`window.__mock.handlers.needs_model = () => true`); await tab.click("text/New chat"); await sleep(900); await shot("states-no-model");
await fresh(); await tab.click("text/New chat"); await sleep(600); await ev(`window.dispatchEvent(new Event("offline")); 1`); await sleep(400); await shot("states-offline");
await fresh(`window.__mock.flags.paused = true`); await tab.click("text/New chat"); await sleep(800); await shot("states-paused");
await fresh(`window.__mock.handlers.start_conversation = () => { throw "x"; }`); await tab.click("text/New chat"); await sleep(900); await shot("states-engine-not-ready");
await fresh(finance({ state: "expired", daysAgo: 21 }, false)); await tab.click("text/Suites"); await sleep(600); await shot("states-licence-read-only");
await fresh(finance({ state: "grace", daysLeft: 12, licensee: "Acme Ltd" }, false)); await tab.click("text/Suites"); await sleep(600); await shot("states-licence-grace");
await fresh(finance({ state: "missing" }, true)); await tab.click("text/Suites"); await sleep(600); await shot("states-licence-needs-attention");
await fresh(`window.__mock.handlers.modules_waiting = () => ["LiOS Finance"]`); await tab.click("text/New chat"); await sleep(47000); await shot("states-suite-stopped");
await tab.close();
return "ok";
