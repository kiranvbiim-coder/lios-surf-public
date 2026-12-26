// Runs inside the eval tool (needs `browser`), mock backend on port 1421. Mock-backed: the engine's own question dialog.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "ui-ask-" + THEME, url: "http://127.0.0.1:1421/?mock", app: "chromium", viewport: { width: 1100, height: 760, deviceScaleFactor: 2 } });
const emit = (m) => tab.evaluate(`window.__mock.emit(${JSON.stringify(m)})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:240,right:340,leftOpen:true,rightOpen:false})); document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("text/New chat");
await sleep(500);
await emit({ kind: "agentStart" });
await emit({ kind: "dialog", id: "q1", dialog: { type: "ask", timeoutMs: 60000, questions: [
  { id: "size", header: "Report", question: "Which size should the report be?", multi: false, recommended: 1, options: [{ label: "Short", description: "one page" }, { label: "Full", description: "with the tables", preview: "Summary\nTables 1-4\nAppendix" }] },
  { id: "extras", question: "Which extras?", multi: true, options: [{ label: "Chart" }, { label: "Sources" }] } ] } });
await sleep(900);
await tab.screenshot({ path: `${OUT}/ask-${THEME}-mock.png` });
