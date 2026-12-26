// Runs inside the eval tool (needs `browser`), mock backend on port 1421. The folder choice in the workspace menu.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "ui-folders-" + THEME, url: "http://127.0.0.1:1421/?mock", app: "chromium", viewport: { width: 1100, height: 760, deviceScaleFactor: 2 } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:260,right:340,leftOpen:true,rightOpen:false})); document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("button.ws-button");
await sleep(500);
await tab.screenshot({ path: `${OUT}/folders-${THEME}-mock.png` });
