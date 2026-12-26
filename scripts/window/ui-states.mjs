// Every empty and failure state the bridge can force, in the real window (scripted model), each read in plain words and strict-scanned
// (whole window: no path, tool name, engine name, brace, raw error). THEME=light|dark. Forced the way a person or the computer would:
//   - nothing yet: new workspace with no chats and no Suite;     - no model chosen: only when the app really shows that banner;
//   - AI paused (Pause AI, same command the button uses);        - offline (the window's own offline event);
//   - a Suite that needs a key, and the same Suite switched off (the keyed test Suite);
//   - low disk: only when the app was started with LIOS_TEST_FREE_BYTES (a developer-build hook): Settings > This folder > Check my setup.
// States the bridge cannot force are NOT claimed here: licence ended (needs a signed licence file), engine could not start, update
// or import failed (the Suite directory scenarios cover those), workspace folder removed.
// usage: THEME=dark SHOTS=docs/design LIOS_TEST_FREE_BYTES=300000000 scripts/window/run-locked.sh ui-states.mjs /tmp/ui-keyed-notes.zip   (zip: scripts/window/ui-make-keyed-suite.sh)
import { mkdirSync } from "node:fs";
import { connect } from "./client.mjs";

const [home, zip] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const expect = (c, m) => { if (!c) throw new Error(m); };
const shot = async (n) => { if (process.env.SHOTS) await w.screenshot(`${process.env.SHOTS}/real-15-${n}-${theme}.png`); };
const invoke = (cmd, args = {}) => w.debugEval(`return await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`);
const dev = (on) => w.debugEval(`localStorage.setItem(window.__liosDevStorageKey,'${on ? 1 : 0}');window.dispatchEvent(new Event('lios-dev'));return 1`);
const seen = [];
const state = async (name, words) => { for (const s of [].concat(words)) await w.waitText(s, 15000); await w.assertWindowStrict(); await shot(name); seen.push(name); console.log(`ok   ${name}: "${[].concat(words)[0]}" shown, strict scan clean`); };
try {
  await w.started();
  await w.answerDialogs([project, zip]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(1500);
  for (let i = 0; i < 60 && (await w.text()).includes("ready…"); i++) await w.sleep(500);

  // Nothing yet.
  await w.waitText("Add a Suite to get started", 20000);
  await state("nothing-yet", ["No chats yet.", "Add a Suite to get started"]);
  if ((await w.text()).includes("Choose which AI answers")) await state("no-model", ["One thing first.", "Choose which AI answers"]);
  else console.log("skip no-model: this run has a model chosen, so the app does not show that state");

  // AI paused.
  await invoke("set_ai_paused", { paused: true }); await w.debugEval("window.dispatchEvent(new Event('lios-control-changed'));return 1");
  await state("ai-paused", "AI is paused. Nothing will run until you turn it on.");
  await w.click("Resume"); await w.sleep(600);
  expect(!(await w.text()).includes("AI is paused."), "the paused sentence stays after Resume");

  // Offline.
  await w.debugEval("window.dispatchEvent(new Event('offline'));return 1");
  await state("offline", "You are offline. Anything that needs the internet cannot run right now.");
  await w.click("Try again"); await w.sleep(500);
  expect(!(await w.text()).includes("You are offline."), "the offline sentence stays after Try again");

  // A Suite that needs a key, then switched off.
  await dev(true); await w.sleep(300);
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Add a Suite from a zip file", 10000);
  await w.click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000);
  await w.click("Yes, install"); await w.waitText("Needs a key", 60000);
  await dev(false); await w.sleep(600);
  await state("suite-needs-key", ["Needs a key", "is not running yet: it needs a key."]);
  await invoke("set_module_enabled", { id: "notes", enabled: false });
  await w.closeSettings(); await w.settings("skills"); await w.sleep(800);
  await state("suite-off", "Switched off");
  await w.closeSettings();

  // Low disk, only when the app was started with the test hook.
  if (process.env.LIOS_TEST_FREE_BYTES) {
    await w.settings("folder"); await w.waitText("Your workspace", 10000); await w.click("Check my setup");
    await state("low-disk", "almost out of space");
  } else console.log("skip low-disk: start with LIOS_TEST_FREE_BYTES to force it");
  console.log("PASS: " + seen.length + " states read in plain words (" + seen.join(", ") + ") in " + theme);
} catch (e) { console.log("FAIL:", e.message); try { await w.screenshot("/tmp/lios-states-fail.png"); } catch {} process.exitCode = 1; }
try { await dev(false); } catch {}
w.close();
