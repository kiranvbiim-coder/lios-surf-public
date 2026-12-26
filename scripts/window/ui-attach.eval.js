// Runs inside the eval tool (needs `browser`), mock backend on port 1421. The "+" menu beside the message box.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "ui-attach-" + THEME, url: "http://127.0.0.1:1421/?mock", app: "chromium", viewport: { width: 1000, height: 640, deviceScaleFactor: 2 } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:260,right:340,leftOpen:true,rightOpen:false})); document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("text/New chat");
await sleep(600);
await tab.click('button[aria-label="Add an image or a file"]');
await sleep(300);
await tab.screenshot({ path: `${OUT}/attach-${THEME}-mock.png` });
