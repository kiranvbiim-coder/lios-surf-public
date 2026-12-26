// Runs inside the eval tool like ui-mock-shots.eval.js. Renders the empty screen and the card-in-flow for accent candidates
// A (blue), B (Company vermilion), C (ink) in light and dark with the real components (mock backend), then one comparison sheet
// docs/design/palette-compare.html + palette-compare.png with the contrast of the primary button and of links.
const { mkdirSync, writeFileSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return ((x + 0.05) / (y + 0.05)).toFixed(1); };
const P = {
  a: { name: "A  Blue (current)", light: { acc: "#2457d6", on: "#ffffff", ink: "#2457d6", bg: "#ffffff" }, dark: { acc: "#7ea2ff", on: "#0e1a3a", ink: "#9db7ff", bg: "#171412" } },
  b: { name: "B  Vermilion (LiOS Company)", light: { acc: "#c23a24", on: "#ffffff", ink: "#b4361f", bg: "#ffffff" }, dark: { acc: "#c23a24", on: "#fff8f2", ink: "#f2856e", bg: "#171412" } },
  c: { name: "C  Ink", light: { acc: "#16181d", on: "#ffffff", ink: "#16181d", bg: "#ffffff" }, dark: { acc: "#f3eee7", on: "#171412", ink: "#f3eee7", bg: "#171412" } },
};
const tab = await browser.open({ name: "ui-palette", url: "http://127.0.0.1:1420/?mock", app: "chromium", viewport: { width: 1280, height: 800, deviceScaleFactor: 1 } });
const emit = (m) => tab.evaluate(`window.__mock.emit(${JSON.stringify(m)})`);
await tab.evaluate(`localStorage.setItem("lios.layout.v1", JSON.stringify({left:260,right:340,leftOpen:true,rightOpen:false})); 1`);
const set = (accent, theme) => tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); ${accent === "a" ? `document.documentElement.removeAttribute("data-accent")` : `document.documentElement.setAttribute("data-accent", ${JSON.stringify(accent)})`}; 1`);
const files = {};
for (const state of ["empty", "card"]) {
  await tab.goto("http://127.0.0.1:1420/?mock");
  await tab.waitForText("New chat", { timeout: 15000 });
  await tab.click("text/New chat"); await sleep(500);
  if (state === "card") {
    await tab.fill("textarea[aria-label=Message]", "Add a note: buy milk");
    await tab.press("Enter", { selector: "textarea[aria-label=Message]" }); await sleep(300);
    await emit({ kind: "agentStart" });
    await emit({ kind: "dialog", id: "d1", dialog: { type: "approval", tool: "write", detail: "Allow tool: write\nPath: notes.txt\nContent:\nbuy milk", options: ["Approve", "Approve write for this session", "Deny"], toolCallId: null, card: { undoable: true } } });
    await sleep(700);
  }
  for (const accent of ["a", "b", "c"]) for (const theme of ["light", "dark"]) {
    await set(accent, theme); await sleep(250);
    const path = `${OUT}/palette-${accent}-${theme}-${state}.png`;
    await tab.screenshot({ path }); files[`${accent}-${theme}-${state}`] = path;
  }
}
await tab.close();
const cell = (a, t) => `<figure><img src="palette-${a}-${t}-empty.png"><img src="palette-${a}-${t}-card.png"><figcaption>${t}: button text ${ratio(P[a][t].on, P[a][t].acc)}:1 on the button, links ${ratio(P[a][t].ink, P[a][t].bg)}:1 on the page (AA needs 4.5:1)</figcaption></figure>`;
const html = `<!doctype html><meta charset="utf-8"><title>Accent candidates</title><style>body{font:14px -apple-system,system-ui,sans-serif;margin:24px;background:#fff;color:#16181d}h1{font-size:22px;margin:0 0 4px}p{margin:0 0 20px;color:#5e6470}section{margin:0 0 28px}h2{font-size:17px;margin:0 0 8px;display:flex;align-items:center;gap:10px}.sw{width:18px;height:18px;border-radius:50%;display:inline-block}.row{display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:0}figure img{width:49%;border:1px solid #e6e8ec;border-radius:8px}figcaption{font-size:12px;color:#5e6470;margin-top:4px}</style>
<h1>Choose the accent</h1><p>The same two screens (empty and a change card) with the real components, light and dark. Nothing is chosen yet.</p>
${["a", "b", "c"].map((a) => `<section><h2><span class="sw" style="background:${P[a].light.acc}"></span>${P[a].name}</h2><div class="row">${cell(a, "light")}${cell(a, "dark")}</div></section>`).join("")}`;
writeFileSync(`${OUT}/palette-compare.html`, html);
const sheet = await browser.open({ name: "ui-palette-sheet", url: "file://" + OUT + "/palette-compare.html", app: "chromium", viewport: { width: 1700, height: 1200, deviceScaleFactor: 1 } });
await sleep(800);
await sheet.screenshot({ path: `${OUT}/palette-compare.png`, fullPage: true });
await sheet.close();
return Object.keys(files).length;
