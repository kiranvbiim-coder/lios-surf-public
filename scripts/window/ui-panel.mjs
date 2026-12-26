// WAITS FOR SAVE POINT 20 (Suites): not run until it is rewritten there.
// Scenario 5.1: a Suite's own page beside the chat. Install the Notes Suite that brings a page (scripts/window/ui-make-panel-suite.sh), open
// its "Notes" tab in the right pane and use it the way a person would:
//   1. the tab sits beside the chat, the page lists the notes (none yet) and says it is sealed in; nothing reached the counting server
//      the page tried to talk to; the whole host window and the page's own words pass the strict developer-words scan;
//   2. "Add a note" in the page raises the SAME card the AI's change raises (same markup as a card the AI raised first); Deny changes
//      nothing and the page says so in words; Approve adds the note, the page lists it, and the Suite's data file has it;
//   3. Pause AI: the page still lists notes, "Add a note" is refused in plain words, no card, no note;
//   4. the page is given the app's look (light or dark) and is still scanned clean.
// The page's own document is behind a sandbox the window cannot read, so the words of the page and its buttons are reached through the
// host's test-only hook inside the page's script (a test build only): it reports the page's visible text and presses a button by its words.
// usage: THEME=light SHOTS=docs/design scripts/window/run-locked.sh ui-panel.mjs
//   (the scenario builds its own Suite zip and a counting server for the page to try)
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import http from "node:http";
import { connect } from "./client.mjs";
import { developerMode, resetDeveloperMode } from "./directory-kit.mjs";

const [home] = process.argv.slice(2);
const theme = process.env.THEME || "light", out = process.env.SHOTS || "/tmp/ui-shots";
mkdirSync(out, { recursive: true });
const zip = `/tmp/ui-panel-suite-${process.pid}.zip`;

// What the page tries to reach: a server on this computer that counts every visit.
let visits = 0;
const probe = http.createServer((req, res) => { visits++; res.writeHead(200, { "Access-Control-Allow-Origin": "*" }); res.end("hello"); });
await new Promise((r) => probe.listen(0, "127.0.0.1", r));
const probeUrl = `http://127.0.0.1:${probe.address().port}/x`;
execSync(`PROBE_URL=${probeUrl} sh scripts/window/ui-make-panel-suite.sh ${zip}`, { stdio: "ignore" });

const w = await connect(home);
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
// A picture is kept when the screen can be captured. A locked screen gives a blank one (checked by size), which is thrown away: every check below
// reads the page, none depends on a picture.
const shot = async (n) => { const f = `${out}/real-18-panel-${n}-${theme}.png`; try { await w.screenshot(f); console.log("shot", f); } catch (e) { w.discard(f); console.log(`no picture of "${n}" (${String(e.message).split(".")[0]})`); } };
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const invoke = (cmd, args = {}) => w.debugEval(`return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`);
const notesFile = () => { const f = execSync(`find "${home}" -name notes.txt 2>/dev/null | head -1`).toString().trim(); return f && existsSync(f) ? readFileSync(f, "utf8") : ""; };

/** Asks the page (through the test hook inside it) for what it shows, or to press a button by its words. */
const inPage = (type, extra = {}) => w.debugEval(`const f=document.querySelector('iframe[data-testid=suite-panel]');if(!f)throw new Error('the page is not open');return await new Promise((ok,no)=>{const id=Math.floor(Math.random()*1e9);const on=(e)=>{if(e.source===f.contentWindow&&e.data&&e.data.type==='test-reply'&&e.data.id===id){removeEventListener('message',on);ok(e.data)}};addEventListener('message',on);f.contentWindow.postMessage(Object.assign({lios:1,type:${JSON.stringify(type)},id},${JSON.stringify(extra)}),'*');setTimeout(()=>{removeEventListener('message',on);no(new Error('the page did not answer'))},5000)})`);
const pageText = async () => (await inPage("test-text")).text;
const pagePress = async (label) => expect((await inPage("test-click", { label })).ok, `no button "${label}" in the page`);
const pageHas = async (needle, ms = 15000) => { const t0 = Date.now(); for (;;) { const t = await pageText().catch(() => ""); if (t.includes(needle)) return t; if (Date.now() - t0 > ms) throw new Error(`timed out waiting for "${needle}" in the page; it shows:\n${t.slice(0, 500)}`); await w.sleep(300); } };
/** The structure of a card (tags and classes, no words), to compare two cards. */
const cardShape = () => w.debugEval(`const c=document.querySelector('.dialog.approval.card');if(!c)return null;const walk=(n)=>n.nodeType!==1?'':'<'+n.tagName+(n.className?'.'+String(n.className).trim().split(/\\s+/).join('.'):'')+'>'+[...n.childNodes].map(walk).join('')+'</>';return walk(c)`);
const cardText = () => w.debugEval(`const c=document.querySelector('.dialog.approval.card');return c?c.innerText:null`);
const layout = () => w.debugEval(`const f=document.querySelector('iframe[data-testid=suite-panel]');const c=document.querySelector('main.center');if(!f||!c)return null;const a=f.getBoundingClientRect(),b=c.getBoundingClientRect();return {frameLeft:a.left,frameW:a.width,frameH:a.height,chatRight:b.right,chatW:b.width,sandbox:f.getAttribute('sandbox'),src:f.getAttribute('src')}`);

try {
  await w.started();
  await resetDeveloperMode(w);
  await w.answerDialogs([project, zip]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(800);
  await developerMode(w, true);
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Add a Suite from a zip file", 10000);
  await w.click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000); await w.click("Yes, install");
  await w.waitText("Switch off", 60000); await w.sleep(500);
  await w.closeSettings();
  await developerMode(w, false);
  await w.click("New chat").catch(() => {}); await w.sleep(1200);
  for (let i = 0; i < 80 && (await w.text()).includes("ready…"); i++) await w.sleep(500);

  // 1. The tab is there beside the chat, and opens the page.
  await w.debugEval(`const t=[...document.querySelectorAll('[role=tab]')].find(e=>e.innerText.trim()==='Notes');if(!t)throw new Error('no Notes tab; tabs: '+[...document.querySelectorAll('[role=tab]')].map(e=>e.innerText).join('|'));t.click();return 1`);
  await w.sleep(800);
  const tabs = await w.debugEval(`return [...document.querySelectorAll('[role=tab]')].map(e=>e.innerText.trim())`);
  expect(tabs.includes("Files") && tabs.includes("Notes"), "Files and Notes are not both among the tabs beside the chat: " + JSON.stringify(tabs));
  const box = await layout();
  expect(box && box.frameLeft >= box.chatRight - 1 && box.frameW > 200 && box.frameH > 200, "the page is not beside the chat: " + JSON.stringify(box));
  expect(box.sandbox === "allow-scripts", "the frame is not sandboxed to scripts only: " + box.sandbox);
  expect(/^suite:\/\/notes\/panel\/index\.html$/.test(box.src), "the page is not loaded from the Suite's own address: " + box.src);
  await pageHas("No notes yet.");
  await pageHas("This page is sealed in", 8000);
  expect(visits === 0, `the page reached the counting server ${visits} time(s)`);
  expect((await pageText()).includes(`Shown in ${theme} colours.`), `the page was not given the ${theme} look: ` + (await pageText()));
  await w.assertWindowStrict();
  await w.assertClean(await pageText(), "the page", true);
  await shot("list");
  console.log("1. the Notes tab sits beside the chat (frame left", Math.round(box.frameLeft), ">= chat right", Math.round(box.chatRight) + "), page lists no notes, says it is sealed in, nothing reached the counting server, given the", theme, "look; host window and page strict-clean");

  // 2. The AI's own change raises a card; remember what it looks like, then say no.
  await w.type("Message", "Add a note: call Priya"); await w.click("Send");
  await w.waitAsked();
  const aiShape = await cardShape(), aiText = await cardText();
  expect(aiShape, "no card for the AI's change");
  await w.answer(false); await w.sleep(800);
  expect(notesFile() === "", "declining the AI's card still wrote a note: " + JSON.stringify(notesFile()));

  // The page's change raises the same card.
  await pagePress("Add a note");
  await w.waitAsked(15000);
  const pageShape = await cardShape(), pageCard = await cardText();
  expect(pageShape === aiShape, `the page's card is not the AI's card.\nAI:   ${aiShape}\npage: ${pageShape}`);
  expect(/Add a note: Call Acme back/.test(pageCard) && /Needs your yes/.test(pageCard) && /Approve/.test(pageCard) && /Deny/.test(pageCard), "the page's card words are wrong: " + pageCard);
  expect(/Add a note: call Priya/.test(aiText), "the AI's card words are wrong: " + aiText);
  expect(notesFile() === "", "a note was written before the person said yes");
  await w.assertWindowStrict();
  await shot("card");
  console.log("2a. a change from the page raises the same card (same markup as the AI's):", JSON.stringify(pageCard.replace(/\s+/g, " ").trim()));
  await w.answer(false);
  await pageHas("You chose not to make this change, so nothing was changed.");
  expect(notesFile() === "", "declining the page's card still wrote a note");
  await w.assertWindowStrict();
  console.log("2b. Deny: the page says so in words and nothing was written");
  await pagePress("Add a note");
  await w.waitAsked(15000);
  await w.answer(true);
  await pageHas("Done: Saved note #1");
  await pageHas("Call Acme back");
  expect(notesFile().trim() === "Call Acme back", "the Suite's data file does not hold the note: " + JSON.stringify(notesFile()));
  await w.assertWindowStrict();
  await w.assertClean(await pageText(), "the page", true);
  await shot("added");
  console.log("2c. Approve: the note is in the Suite's file and in the page's list");

  // 3. Pause AI: reading goes on, a change is refused in plain words, no card, nothing written.
  await invoke("set_ai_paused", { paused: true });
  await w.debugEval("window.dispatchEvent(new Event('lios-control-changed'));return 1");
  await w.waitText("AI is paused", 10000);
  await pagePress("Add a note");
  const said = await pageHas("The AI is paused, so nothing can be changed right now.");
  expect(!(await w.asked()), "a card was raised while the AI is paused");
  expect(notesFile().trim() === "Call Acme back", "a change got through while the AI is paused: " + JSON.stringify(notesFile()));
  expect(said.includes("Call Acme back"), "reading stopped while the AI is paused");
  await w.assertWindowStrict();
  await w.assertClean(await pageText(), "the page", true);
  await shot("paused");
  console.log("3. Pause AI: the page's Add a note is refused in plain words, no card, no change; the list still reads");
  await invoke("set_ai_paused", { paused: false });
  await w.debugEval("window.dispatchEvent(new Event('lios-control-changed'));return 1");
  await w.sleep(500);

  // 4. The Suite's trail names what happened.
  const trail = await invoke("module_activity", { id: "notes", limit: 40 });
  const lines = trail.map((e) => `${e.tool}: ${e.decision}`);
  expect(lines.some((l) => /add_note: from a page: asked the person, who said yes/.test(l)), "no trail line for the approved change:\n" + lines.join("\n"));
  expect(lines.some((l) => /add_note: from a page: asked the person, who said no/.test(l)), "no trail line for the declined change:\n" + lines.join("\n"));
  expect(lines.some((l) => /add_note: from a page: refused/.test(l)), "no trail line for the refused change:\n" + lines.join("\n"));
  expect(visits === 0, `the page reached the counting server ${visits} time(s) during the run`);
  console.log("4. the Suite's trail holds the approved, the declined and the refused change, each marked as from a page");
  console.log(`PASS (${theme}): the Suite's page sits beside the chat, lists the notes, raises the same card for a change and obeys yes, no and Pause AI; sealed in (0 visits to the counting server); window and page strict-clean`);
} catch (e) {
  console.log("FAIL:", e.message);
  try { await w.screenshot(`/tmp/lios-panel-fail-${theme}.png`); console.log(`kept /tmp/lios-panel-fail-${theme}.png`); } catch { w.discard(`/tmp/lios-panel-fail-${theme}.png`); }
  process.exitCode = 1;
}
try { await resetDeveloperMode(w); } catch {}
w.close(); probe.close();
