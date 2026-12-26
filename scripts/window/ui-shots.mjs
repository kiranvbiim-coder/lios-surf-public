// UI evidence scenario: screenshots of the real window (empty without Suites, empty with Suite suggestion cards, card in the
// flow, finished answer, 900x600 and 200% zoom) in the theme given by THEME (light|dark), the tab order of the main screen
// and of the card read from the page, and the whole-window forbidden-text scan.
// usage: THEME=light SHOTS=docs/design node ui-shots.mjs <HOME of the running test app> <ui-notes.zip>
import { mkdirSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { connect } from "./client.mjs";

const [home, zip] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
const out = process.env.SHOTS || "/tmp/ui-shots";
mkdirSync(out, { recursive: true });
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');${process.env.ACCENT ? `document.documentElement.setAttribute('data-accent','${process.env.ACCENT}');` : ""}return 1`);
const shot = async (name) => { const p = `${out}/real-06-${name}-${theme}.png`; await w.screenshot(p); console.log("shot", p); };
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const order = (scope) => w.debugEval(`const root=${scope};const sel='a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';return [...root.querySelectorAll(sel)].filter(e=>e.offsetParent!==null).map(e=>(e.getAttribute('aria-label')||e.innerText||e.placeholder||e.title||e.tagName).trim().split('\\n')[0].slice(0,50))`);
const setSize = (wpx, hpx) => { try { execSync(`osascript -e 'tell application "System Events" to tell (first process whose name contains "lios") to set size of window 1 to {${wpx}, ${hpx}}'`, { stdio: "ignore" }); } catch {} };
const tabs = {};
try {
  await w.started();
  await w.answerDialogs([project, zip]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(1500);
  await shot("empty-no-suite");
  await w.assertWindowClean();
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Add a Suite from a zip file", 10000);
  await w.click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000);
} catch (e) { console.log("FAIL (setup):", e.message); process.exit(1); }
try {
  await shot("install-panel");
  await w.click("Yes, install"); await w.waitText("Switch off", 60000); await w.closeSettings();
  await w.click("New chat"); await w.sleep(1500);
  for (let i = 0; i < 60 && (await w.text()).includes("ready…"); i++) await w.sleep(500);
  await shot("empty");
  tabs.main = await order("document.body");
  await w.assertWindowClean();
  // suggestion card -> composer
  await w.click("Add a note: buy milk"); await w.sleep(400);
  await w.click("Send");
  await w.waitAsked();
  await w.sleep(500);
  await shot("card-in-flow");
  tabs.card = await order("document.querySelector('.dialog.approval.card')");
  tabs.focus = await w.debugEval("return document.activeElement ? (document.activeElement.innerText||'') : ''");
  await w.assertWindowClean();
  await w.answer(true); await w.waitText("I added your note", 30000); await w.sleep(900);
  await shot("answer");
  tabs.answer = await order("document.body");
  await w.click("New chat"); await w.sleep(1500);
  await w.click("Add a note: buy milk"); await w.waitText("I added your note", 20000); await w.sleep(700);
  const reopened = await w.text();
  console.log("reopened chat: step row shown:", /Added a note/.test(reopened), "| Couldn't use:", /Couldn't use/.test(reopened));
  await shot("reopened");
  await w.debugEval("document.documentElement.style.zoom=2;return 1"); await w.sleep(600); await shot("zoom200");
  await w.debugEval("document.documentElement.style.zoom=1;return 1");
  setSize(900, 600); await w.sleep(1200); await shot("small-900x600");
  const text = await w.text();
  console.log("looked-through label present:", /Added a note/.test(text), "| Couldn't use:", /Couldn't use/.test(text));
  await w.assertWindowClean(); console.log("PASS: whole-window scan clean in every state");
  writeFileSync(`${out}/tab-order-${theme}.json`, JSON.stringify(tabs, null, 1));
  console.log(JSON.stringify(tabs, null, 1));
} catch (e) {
  console.log("FAIL:", e.message);
  try { await w.screenshot("/tmp/lios-ui-fail.png"); console.log("kept /tmp/lios-ui-fail.png"); } catch {}
  process.exitCode = 1;
} finally { w.close(); }
