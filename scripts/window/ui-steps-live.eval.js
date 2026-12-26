// Runs inside the eval tool (needs the `browser` global), against the Vite dev server with the mock backend (port 1421):
//   const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","THEME","OUT", await Bun.file("scripts/window/ui-steps-live.eval.js").text()); await f(browser, "light", "docs/design/steps-live");
// Mock-backed: a tool call being written (live preview) and a file change with its diff, in the step block.
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "ui-steps-" + THEME, url: "http://127.0.0.1:1421/?mock", app: "chromium", viewport: { width: 1100, height: 760, deviceScaleFactor: 2 } });
const shot = (name) => tab.screenshot({ path: `${OUT}/${name}-${THEME}-mock.png` });
const emit = (m) => tab.evaluate(`window.__mock.emit(${JSON.stringify(m)})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:240,right:340,leftOpen:true,rightOpen:false})); document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("text/New chat");
await sleep(500);
await tab.fill("textarea[aria-label=Message]", "Write the deploy notes and fix the typo in them.");
await tab.press("Enter", { selector: "textarea[aria-label=Message]" });
await sleep(300);
await emit({ kind: "agentStart" });
await emit({ kind: "toolDraft", id: "c1", name: "write", args: "path: notes/deploy.md\ncontent:\n# Deploy notes\n\nRun the release script, then check", done: false });
await sleep(400);
await shot("01-writing");
await emit({ kind: "toolDraft", id: "c1", name: "write", args: "path: notes/deploy.md\ncontent:\n# Deploy notes\n\nRun the release script, then check the health page.\nToken: [hidden]", done: true });
await emit({ kind: "toolStart", id: "c1", name: "write", intent: "Write the deploy notes", view: { args: { path: "notes/deploy.md" } } });
await emit({ kind: "toolEnd", id: "c1", name: "write", isError: false, view: { result: { content: [{ type: "text", text: "Wrote notes/deploy.md" }], details: { diff: "@@ new file notes/deploy.md @@\n+# Deploy notes\n+\n+Run the release script, then check the health page.\n+Token: [hidden]" }, isError: false } } });
await emit({ kind: "toolStart", id: "c2", name: "edit", intent: "Fix the typo", view: { args: { path: "notes/deploy.md" } } });
await emit({ kind: "toolEnd", id: "c2", name: "edit", isError: false, view: { result: { content: [{ type: "text", text: "Updated notes/deploy.md" }], details: { diff: "@@ -3,1 +3,1 @@\n-Run the release script, then check the health page.\n+Run the release script, then check the health page twice." }, isError: false } } });
await sleep(500);
await shot("02-diffs");
