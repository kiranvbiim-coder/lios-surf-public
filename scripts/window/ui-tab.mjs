// Real Tab-key order: the OS sends Tab (System Events key code 48) to the frontmost app window and the page reports which element
// has focus after each press. Writes the lists to docs/design/tab-order-real.json and prints them.
// usage: scripts/window/run-locked.sh ui-tab.mjs /tmp/ui-notes.zip
import { mkdirSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { connect } from "./client.mjs";
const [home, zip] = process.argv.slice(2);
const w = await connect(home);
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const front = () => execSync(`osascript -e 'tell application "System Events" to set frontmost of first process whose name contains "lios" to true'`, { stdio: "ignore" });
const tabKey = (back) => execSync(`osascript -e 'tell application "System Events" to key code 48${back ? " using shift down" : ""}'`, { stdio: "ignore" });
const where = () => w.debugEval(`const e=document.activeElement;if(!e||e===document.body)return '(nothing)';return (e.getAttribute('aria-label')||e.innerText||e.placeholder||e.title||e.tagName).trim().split('\\n')[0].slice(0,50)+' ['+e.tagName.toLowerCase()+']'`);
const walk = async (n, back = false) => { const seq = []; for (let i = 0; i < n; i++) { front(); tabKey(back); await w.sleep(250); seq.push(await where()); } return seq; };
const result = {};
try {
  await w.started();
  await w.answerDialogs([project, zip]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(800);
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Add a Suite from a zip file", 10000);
  await w.click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000);
  await w.click("Yes, install"); await w.waitText("Switch off", 60000); await w.closeSettings();
  await w.click("New chat"); await w.sleep(1500);
  for (let i = 0; i < 60 && (await w.text()).includes("ready…"); i++) await w.sleep(500);
  await w.debugEval("document.activeElement && document.activeElement.blur(); window.scrollTo(0,0); return 1"); await w.sleep(300);
  result.mainScreen = await walk(16);
  await w.type("Message", "Add a note: buy milk"); await w.click("Send");
  await w.waitAsked(); await w.sleep(500);
  result.cardOpensWith = await where();
  result.cardShiftTabOnce = await walk(1, true);
  result.cardThenTabTwice = await walk(2);
  console.log(JSON.stringify(result, null, 1));
  writeFileSync("docs/design/tab-order-real.json", JSON.stringify(result, null, 1));
} catch (e) { console.log("FAIL:", e.message); process.exitCode = 1; } finally { w.close(); }
