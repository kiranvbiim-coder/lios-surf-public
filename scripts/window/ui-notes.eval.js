// Runs inside the eval tool (needs `browser`), mock backend. Group 3: the engine's own notes (retry, model switch, compaction), the extension's widgets,
// status and notices, the side-question panel, and a command run from the message box (`!` and `!!`). Mock-backed: the page is the real interface,
// the host is a stand-in; the events are the shapes the real engine's logs produce (tests/replay).
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "ui-notes-" + THEME, url: "http://127.0.0.1:1421/?mock", app: "chromium", viewport: { width: 1100, height: 800, deviceScaleFactor: 2 } });
const emit = (m) => tab.evaluate(`window.__mock.emit(${JSON.stringify(m)})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:240,right:340,leftOpen:true,rightOpen:false})); document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("text/New chat");
await sleep(500);
// Notes in the chat.
await emit({ kind: "agentStart" });
await emit({ kind: "working", key: "retry", text: "Retrying (1/3)", reason: "503 overloaded, please try again", waitMs: 60000 });
await emit({ kind: "note", tone: "info", source: "model", text: "openai/gpt-a can't answer now. openai/gpt-b goes on.", detail: "rate limit" });
await emit({ kind: "note", tone: "warning", source: "rule", text: "Rule applied: no-todo-markers", detail: "Do not leave TODO markers." });
await emit({ kind: "note", tone: "warning", source: "rule", text: "2 rules applied: no-todo-markers, short-names", detail: "no-todo-markers: Do not leave TODO markers.\nshort-names: Keep names short.", replaces: true });
await emit({ kind: "note", tone: "warning", source: "todo", text: "2 incomplete todos - reminder 1/3", detail: "\u2610 write the file\n\u2610 check it" });
await emit({ kind: "note", tone: "info", source: "compaction", text: "Compacted", detail: "We looked at the bond terms and agreed to price the 10-year note first." });
await emit({ kind: "progress", message: "Cache warm", level: "info" });
await emit({ kind: "note", tone: "error", source: "extension", text: "Extension \"~/.lios-surf/extensions/a-rather-long-name-for-an-extension/index.ts\": it failed while handling a message" });
await emit({ kind: "note", tone: "error", source: "error", text: "Retry failed after 3 attempts: 503 overloaded, please try again" });
await sleep(500);
await tab.screenshot({ path: `${OUT}/notes-${THEME}-mock.png` });
// Extension widgets, status and an editor text.
await emit({ kind: "widget", key: "dash", lines: ["\u001b[1mDashboard\u001b[0m", "runs 3   \u001b[32mkept 2\u001b[0m   \u001b[31mdiscarded 1\u001b[0m"], placement: "aboveEditor" });
await emit({ kind: "widget", key: "foot", lines: ["below the message box"], placement: "belowEditor" });
await emit({ kind: "status", key: "demo", text: "Build 3 of 5" });
await emit({ kind: "status", key: "cache", text: "cache warm" });
await emit({ kind: "editorText", text: "Summarise the notes" });
await sleep(500);
await tab.screenshot({ path: `${OUT}/extension-widgets-${THEME}-mock.png` });
// The side question.
await emit({ kind: "btw", record: { id: "r1", question: "What is a bond?", answer: "", status: "running", followUps: [] } });
await emit({ kind: "btwDelta", recordId: "r1", text: "A bond is a loan you make to a company or a government, which pays you interest." });
await emit({ kind: "btw", record: { id: "r1", question: "What is a bond?", answer: "A bond is a loan you make to a company or a government, which pays you interest.", status: "complete", followUps: [] } });
await sleep(500);
await tab.screenshot({ path: `${OUT}/side-question-${THEME}-mock.png` });
// A command from the message box, kept from the AI.
await tab.click("text/Close").catch(() => {});
await tab.fill('textarea[aria-label="Message"]', "!echo first; echo second; exit 3");
await tab.press("Enter", { selector: 'textarea[aria-label="Message"]' });
await sleep(600);
await tab.fill('textarea[aria-label="Message"]', "!! cat notes.txt");
await tab.press("Enter", { selector: 'textarea[aria-label="Message"]' });
await sleep(700);
await tab.screenshot({ path: `${OUT}/shell-blocks-${THEME}-mock.png` });
