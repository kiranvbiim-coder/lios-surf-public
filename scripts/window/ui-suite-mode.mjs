// WAITS FOR SAVE POINT 20 (Suites): not run until it is rewritten there.
// Row 1.4 in the real window (scripted model): what the Suites screen says about a Suite's mode and its activity.
//   normal   : a licensed Suite with a valid licence says "Working"; the AI adds a note after a yes; "Recent activity" lists the call in plain words
//   grace    : the licence ended yesterday: still Working, and the sentence counts the days left
//   read-only: the licence ended 40 days ago -> the same Suite says "Read-only: licence ended"; the AI can still read, a change raises no card and writes nothing
//   back     : a new licence file -> "Working" again, no restart
//   paused   : Pause AI -> the paused sentence on screen, and on the Suites screen nothing claims the Suite is off; Resume clears it
// Every stage is strict-scanned (no path, tool name, engine name, brace). THEME=light|dark, SHOTS=docs/design.
// usage: LIOS_DEV_TRUST_KEYS=$(scripts/window/ui-make-mode-suites.sh /tmp/modekit) THEME=dark scripts/window/run-locked.sh ui-suite-mode.mjs /tmp/modekit
import { mkdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { connect } from "./client.mjs";

const [home, kit] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const expect = (c, m) => { if (!c) throw new Error(m); };
const shot = async (n) => { if (process.env.SHOTS) await w.screenshot(`${process.env.SHOTS}/real-19-${n}-${theme}.png`); };
const invoke = (cmd, args = {}) => w.debugEval(`return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`);
const dev = (on) => w.debugEval(`localStorage.setItem(window.__liosDevStorageKey,'${on ? 1 : 0}');window.dispatchEvent(new Event('lios-dev'));return 1`);
const sh = (c) => execSync(c, { encoding: "utf8" });
const writes = () => sh(`find "${home}" -name 'notes.jsonl' -o -name 'gateway-audit.jsonl' 2>/dev/null | xargs cat 2>/dev/null | grep '"add_note"' | grep -c '"ok":true' || true`).trim();
const card = () => w.debugEval("const a=document.querySelector('[data-testid=module-notes]');return a?a.innerText:''");
const openSuites = async () => { await w.settings("skills"); await w.waitText("Notes", 10000); await w.sleep(500); };
const closeSuites = async () => { await w.closeSettings(); };
try {
  await w.started();
  await w.answerDialogs([project, `${kit}/licensed.zip`]);
  await invoke("import_licence", { path: `${kit}/valid.lic` });
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(1500);
  await dev(true); await w.sleep(300);
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Add a Suite from a zip file", 10000);
  await w.click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000); await w.click("Yes, install");
  await w.waitText("Switch off", 60000); await dev(false); await w.sleep(500);
  expect((await card()).includes("Working"), "a licensed Suite with a valid licence does not say Working:\n" + await card());
  await w.assertWindowStrict(); await shot("mode-normal"); console.log("normal: the Suite says Working");
  await closeSuites(); await w.click("New chat"); await w.sleep(2500);

  // normal: the AI changes something after a yes, and the call shows under Recent activity in plain words.
  await w.type("Message", "Add a note: buy milk"); await w.click("Send");
  await w.waitAsked(); await w.answer(true); await w.waitText("I added your note", 30000); await w.sleep(500);
  await openSuites();
  await w.click("Recent activity"); await w.sleep(600);
  const act = await w.debugEval("const d=[...document.querySelectorAll('.module-more')].find(x=>x.textContent.includes('Recent activity'));return d?d.textContent:'no section'");
  expect(act !== "no section" && !act.includes("has not used it yet") && !act.includes("Loading"), "Recent activity shows no call after the AI added a note:\n" + act);
  expect(!/list_notes|add_note|notes_server|mcp__|\{/.test(act), "Recent activity shows a tool name or machinery:\n" + act);
  await w.assertWindowStrict(); await shot("activity"); console.log("activity: " + act.replace(/\s+/g, " ").slice(0, 120));
  await closeSuites();

  // grace: ended yesterday; still works, and says how long in numbers.
  await invoke("import_licence", { path: `${kit}/grace.lic` });
  await openSuites();
  const g = await card();
  expect(/keeps working for \d+ more days/.test(g) && !/undefined|NaN/.test(g), "the grace sentence is not in plain numbers:\n" + g);
  expect(g.includes("Working"), "a Suite in its month of grace does not say Working:\n" + g);
  await w.assertWindowStrict(); await shot("mode-grace"); console.log("grace: " + g.match(/Your Notes licence ended[^\n]*/)?.[0]);
  await closeSuites();

  // read-only: the licence ended more than a month ago.
  await invoke("import_licence", { path: `${kit}/ended.lic` });
  await openSuites();
  expect((await card()).includes("Read-only: licence ended"), "an ended licence does not read 'Read-only: licence ended':\n" + await card());
  await w.assertWindowStrict(); await shot("mode-read-only"); console.log("read-only: the Suite says 'Read-only: licence ended'");
  await closeSuites(); await w.click("New chat"); await w.sleep(2500);
  const before = writes();
  await w.type("Message", "Add a note: buy milk"); await w.click("Send"); await w.sleep(12000);
  expect(!(await w.asked()), "a card was raised for a Suite whose licence has ended");
  expect(writes() === before, "a change went through for a Suite whose licence has ended");
  await w.assertWindowStrict(); await shot("read-only-refused"); console.log("read-only: no card, nothing written");

  // back: a new licence, no restart.
  await invoke("import_licence", { path: `${kit}/valid.lic` });
  await openSuites();
  expect((await card()).includes("Working"), "a new licence does not bring Working back:\n" + await card());
  await w.assertWindowStrict(); await shot("mode-restored"); console.log("restored: Working again without a restart");

  // paused
  await invoke("set_ai_paused", { paused: true }); await w.debugEval("window.dispatchEvent(new Event('lios-control-changed'));return 1");
  await w.sleep(800);
  const paused = await w.text();
  expect(paused.includes("AI is paused"), "Pause AI is not said anywhere while the Suites screen is open:\n" + paused.slice(0, 500));
  expect(!(await card()).includes("Switched off"), "a paused AI makes the Suite look switched off");
  await w.assertWindowStrict(); await shot("mode-paused"); console.log("paused: said in words; the Suite is not shown as off");
  await invoke("set_ai_paused", { paused: false }); await w.debugEval("window.dispatchEvent(new Event('lios-control-changed'));return 1"); await w.sleep(600);
  expect(!(await w.text()).includes("AI is paused."), "the paused sentence stays after Resume");
  console.log(`PASS (${theme}): mode (Working / Read-only: licence ended / Working again / paused) and Recent activity read in plain words on the Suites screen`);
} catch (e) { console.log("FAIL:", e.message); try { await w.screenshot("/tmp/lios-suite-mode-fail.png"); } catch {} process.exitCode = 1; }
try { await dev(false); } catch {}
w.close();
