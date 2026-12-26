// Runs inside the eval tool (needs `browser`), mock backend on port 1421. Mock-backed: every kind of question, the Stats panel and the footer
// following the engine's change events.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "ui-dlg-" + THEME, url: "http://127.0.0.1:1421/?mock", app: "chromium", viewport: { width: 1100, height: 760, deviceScaleFactor: 2 } });
const shot = (name) => tab.screenshot({ path: `${OUT}/${name}-${THEME}-mock.png` });
const emit = (m) => tab.evaluate(`window.__mock.emit(${JSON.stringify(m)})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:240,right:340,leftOpen:true,rightOpen:false})); document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("text/New chat");
await sleep(500);
await emit({ kind: "agentStart" });
const ask = async (id, dialog, name) => { await emit({ kind: "dialog", id, dialog }); await sleep(350); await shot(name); await emit({ kind: "dialogClosed", id }); await sleep(150); };
await ask("k1", { type: "select", title: "Which files should I include?", options: ["notes/a.txt", "notes/b.txt", "~/Documents/c.txt", "Done selecting"], details: ["the first notes", null, "outside the workspace"], marker: "checkbox", checked: [0, 2], markable: 3 }, "01-checkbox");
await ask("r1", { type: "select", title: "Which model should I use?", options: ["GPT-5", "GPT-5 mini"], details: ["best answers", "faster and cheaper"], marker: "radio", initialIndex: 1, markable: 2 }, "02-radio");
await ask("c1", { type: "confirm", title: "Delete notes/old.txt?", message: "This cannot be undone." }, "03-confirm");
await ask("i1", { type: "input", title: "What should the file be called?", placeholder: "notes.txt", secret: false }, "04-input");
await ask("e1", { type: "editor", title: "Edit the message", prefill: "Hello,\n\nHere is the summary." }, "05-editor");
// The footer follows the engine's own change events.
await emit({ kind: "sessionChanged", model: { provider: "openai-codex", id: "gpt-5", name: "GPT-5", contextWindow: 272000, reasoning: true }, thinkingLevel: "high", title: "Bond pricing", refresh: false });
await sleep(400);
await shot("06-footer");
// The Stats panel.
await tab.click("[data-testid=more-button]");
await sleep(300);
await tab.click("text/Stats");
await sleep(500);
await shot("07-stats");
