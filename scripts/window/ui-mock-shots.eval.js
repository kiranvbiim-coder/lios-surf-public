// Runs inside the eval tool (it needs the `browser` global), against the Vite dev server with the mock backend:
//   cd ~/Desktop/lios-surf && npx vite --port 1420 --host 127.0.0.1 &
//   then in eval (js):  const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","THEME","OUT", await Bun.file("scripts/window/ui-mock-shots.eval.js").text()); await f(browser, "light", "docs/design");
// Mock-backed (not the real app): it is the only way to show states the scripted test model cannot produce on demand
// (streaming, a long answer with a table and a code block, banners, the hover row, Jump to latest). Every picture says "mock".
const { mkdirSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "ui-mock-" + THEME, url: "http://127.0.0.1:1420/?mock", app: "chromium", viewport: { width: 1280, height: 800, deviceScaleFactor: 2 } });
const shot = (name) => tab.screenshot({ path: `${OUT}/real-06-${name}-${THEME}-mock.png` });
const emit = (m) => tab.evaluate(`window.__mock.emit(${JSON.stringify(m)})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:260,right:340,leftOpen:true,rightOpen:false})); document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); ${typeof ACCENT === "string" && ACCENT ? `document.documentElement.setAttribute("data-accent", ${JSON.stringify(ACCENT)});` : ""} 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("text/New chat");
await sleep(600);
await shot("empty");

// A question, then streaming.
await tab.fill("textarea[aria-label=Message]", "What is a 5% 10-year bond worth at a 6% yield?");
await tab.press("Enter", { selector: "textarea[aria-label=Message]" });
await sleep(300);
await emit({ kind: "agentStart" });
await emit({ kind: "toolStart", id: "t1", name: "mcp__finance_calc_bond_price", intent: null, view: { args: {"faceValue":100,"couponRatePct":5,"yearsToMaturity":10,"yieldPct":6} } });
await sleep(500);
await shot("streaming-step");
await emit({ kind: "toolEnd", id: "t1", name: "mcp__finance_calc_bond_price", isError: false, view: { result: { content: [{ type: "text", text: '{"cleanPricePct":92.64,"modifiedDuration":7.72,"macaulayDuration":7.95}' }], isError: false } } });
const first = "**A 5% ten-year bond is worth about 92.64% of its face value at a 6% yield.** ";
await emit({ kind: "assistantDelta", messageId: "m1", text: first });
await sleep(300);
await shot("streaming");
const rest = `That is a discount of about 7.4%, because the bond pays less than the market now asks.

| Yield | Price (% of face value) | Change from 6% |
|---|---:|---:|
| 5% | 100.00 | +7.36 |
| 6% | 92.64 | 0.00 |
| 7% | 85.95 | -6.69 |
| 8% | 79.80 | -12.84 |

If rates rise by one point, the price falls by roughly 7.2% (the bond's *sensitivity to rates* is 7.72 years). To check the figure yourself:

\`\`\`python
price = sum(5 / 1.06**t for t in range(1, 11)) + 100 / 1.06**10
print(round(price, 2))  # 92.64
\`\`\`

**Source:** the calculation uses the figures you gave; no market data was fetched. Prices are for illustration, not advice.`;
await emit({ kind: "assistantDelta", messageId: "m1", text: rest });
await sleep(1700);
await emit({ kind: "agentEnd" });
await emit({ kind: "promptResult", id: null, status: "completed", settled: true, error: null });
await sleep(500);
await tab.evaluate(`document.querySelector('.scroll').scrollTop = 0; 1`);
await sleep(300);
await tab.hover(".assistant");
await sleep(400);
await shot("long");
// Jump to latest: scroll up inside a taller transcript.
await tab.evaluate(`const s=document.querySelector('.scroll'); s.scrollTop = 0; s.dispatchEvent(new Event('scroll')); 1`);
await tab.evaluate(`document.body.style.minHeight='0'; 1`);
await tab.run(async ({ page }) => { await page.setViewport({ width: 1280, height: 520, deviceScaleFactor: 2 }); });
await sleep(300);
await tab.evaluate(`document.querySelector('.scroll').dispatchEvent(new Event('scroll')); 1`);
await sleep(300);
await shot("jump-to-latest");

// Banners.
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); window.__mock.handlers.modules_waiting = () => ["LiOS Finance"]; 1`);
await tab.click("text/New chat");
await sleep(900);
await shot("banner-getting-ready");
await tab.evaluate(`window.__mock.handlers.modules_waiting = () => []; window.__mock.handlers.needs_model = () => true; 1`);
await tab.click("text/New chat");
await sleep(900);
await shot("banner-choose-model");
await tab.fill("textarea[aria-label=Message]", "Hello");
await tab.press("Enter", { selector: "textarea[aria-label=Message]" });
await sleep(300);
await emit({ kind: "promptResult", id: null, status: "error", settled: true, error: "The AI service did not answer." });
await sleep(400);
await shot("error");

// The card in the flow.
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });
await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(THEME)}); 1`);
await tab.click("text/New chat");
await sleep(500);
await tab.fill("textarea[aria-label=Message]", "Add a note: buy milk");
await tab.press("Enter", { selector: "textarea[aria-label=Message]" });
await sleep(300);
await emit({ kind: "agentStart" });
await emit({ kind: "dialog", id: "d1", dialog: { type: "approval", tool: "write", detail: "Allow tool: write\nPath: notes.txt\nContent:\nbuy milk", options: ["Approve", "Approve write for this session", "Deny"], toolCallId: null, card: { undoable: true } } });
await sleep(700);
await shot("card-in-flow");
await tab.close();
return "done";
