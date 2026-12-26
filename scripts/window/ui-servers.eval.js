// Runs inside the eval tool (needs `browser`), mock backend on port 1421. The Tool servers sheet, opened with /mcp.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "ui-servers-" + THEME, url: "http://127.0.0.1:1421/?mock", app: "chromium", viewport: { width: 1100, height: 760, deviceScaleFactor: 2 } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:260,right:340,leftOpen:true,rightOpen:false})); document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("text/New chat");
await sleep(600);
await tab.fill('textarea[aria-label="Message"]', "/mcp");
await sleep(300);
await tab.press("Escape", { selector: 'textarea[aria-label="Message"]' });
await tab.press("Enter", { selector: 'textarea[aria-label="Message"]' });
await tab.waitForText("Your own tool servers", { timeout: 8000 });
await tab.click('button[aria-label="notes is on"]').catch(() => {});
await sleep(500);
await tab.screenshot({ path: `${OUT}/servers-${THEME}-mock.png` });
