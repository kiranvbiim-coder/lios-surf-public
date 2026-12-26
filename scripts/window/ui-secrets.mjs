// Scenario: a Suite that asks for a key (8.3, 1.13), in the real window with the scripted model and the in-memory key store.
// Install the keyed Notes Suite (its server says its key out loud in an error): the Suites screen says "Needs a key" and the Suite is not
// given to the AI; type a canary into the key's password field and Save: it reads Saved, the field is gone and the canary is nowhere in
// the window (nor its base64); a new chat uses the Suite, whose tool echoes the key in an error: the step and the answer never show it;
// no file under the app's data folder holds it (raw, base64, base64 inside a header); Remove brings "Needs a key" back and the Suite
// leaves the engine's tool list again. Whole-window strict scan at each point; pictures real-09-*-<theme>.png.
// usage: THEME=light SHOTS=docs/design scripts/window/run-locked.sh ui-secrets.mjs /tmp/ui-keyed-notes.zip   (zip: scripts/window/ui-make-keyed-suite.sh)
import { mkdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { connect } from "./client.mjs";
import { developerMode, resetDeveloperMode } from "./directory-kit.mjs";

const [home, zip] = process.argv.slice(2);
const CANARY = "CANARY-7f3a91c2e4b8d605";
const b64 = (t) => Buffer.from(t).toString("base64");
const needles = { raw: CANARY, base64: b64(CANARY), "base64 inside a header": b64(`Authorization: ${CANARY} end`).slice(24, 40) };
const w = await connect(home);
const theme = process.env.THEME || "light", out = process.env.SHOTS || "/tmp/ui-shots";
mkdirSync(out, { recursive: true });
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const shot = (n) => w.screenshot(`${out}/real-09-${n}-${theme}.png`);
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const sh = (cmd) => { try { return execSync(cmd, { encoding: "utf8", maxBuffer: 1 << 26 }); } catch (e) { return e.stdout?.toString() ?? ""; } };
/** Files under the whole throwaway HOME that hold any form of the key. */
const holding = () => Object.entries(needles).flatMap(([form, n]) => sh(`grep -r -l -a -F -e '${n}' "${home}" 2>/dev/null`).split("\n").filter(Boolean).map((f) => ({ form, file: f })));
/** The engine keeps a record of how it launched each Suite server (`run/daemon/daemon.db`), including its environment. In this test run (memory key
 *  store, debug build only) the key is handed to the gateway as a variable of that environment, because the gateway cannot read this app's memory:
 *  so that one record may hold it, and only inside that variable. A real run reads the key from the computer's password store and has no such variable
 *  (the host test `saving_a_key_never_makes_it_a_variable_of_the_running_program` covers that). Anything else holding the key is a leak. */
const filesHolding = () => {
  const hits = holding();
  const launchRecord = hits.filter((h) => /\/run\/daemon\/daemon\.db/.test(h.file));
  const others = hits.filter((h) => !launchRecord.includes(h));
  for (const h of launchRecord) {
    const all = Number(sh(`grep -a -o -F -e '${needles[h.form]}' "${h.file}" | wc -l`).trim());
    const inVariable = Number(sh(`grep -a -o -F -e 'LIOS_DEV_SUITE_SECRET__notes__NOTES_API_KEY":"${needles[h.form]}' "${h.file}" | wc -l`).trim());
    if (all !== inVariable) others.push({ form: h.form, file: `${h.file} (the key is in it outside the hand-over variable)` });
  }
  return others.map((h) => `${h.form}: ${h.file}`);
};
const engineConfig = () => sh(`find "${home}" -name .mcp.json -path '*config/agent*' -exec cat {} +`);
/** The key is nowhere in the window, and the window has no developer words (the whole window, strictly). `onlyKeys` judges the keys section alone. */
const noKeyOnScreen = async (where, onlyKeys = false) => {
  const text = await w.strictWindowText();
  for (const [form, n] of Object.entries(needles)) expect(!text.includes(n), `${where}: the key (${form}) is on screen`);
  if (!onlyKeys) return w.assertWindowStrict();
  const section = await w.debugEval(`const s=document.querySelector('[data-testid=suite-keys]');if(!s)return '';const out=[s.innerText];for(const el of s.querySelectorAll('[aria-label],[title],[placeholder]'))for(const a of ['aria-label','title','placeholder']){const v=el.getAttribute(a);if(v)out.push(v)}return out.join('\\n')`);
  expect(section.includes("Notes service key"), `${where}: the keys section is not on the screen`);
  await w.assertClean(section, "the keys section", true);
};
const clickIn = (selector, label) => w.debugEval(`const b=[...document.querySelectorAll(${JSON.stringify(selector)}+' button')].find(b=>b.innerText.trim()===${JSON.stringify(label)});if(!b)throw new Error('no button '+${JSON.stringify(label)});b.click();return 1`);
const lastBody = () => w.debugEval("const b=[...document.querySelectorAll('.tv-body')];return b.length?b[b.length-1].innerText:''");
try {
  await w.started();
  await resetDeveloperMode(w);
  await w.answerDialogs([project, zip]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(800);
  // Adding a Suite from a file is a Developer mode step; the rest is what a person does with Developer mode off.
  await developerMode(w, true);
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Add a Suite from a zip file", 10000);
  await w.click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000);
  await w.click("Yes, install"); await w.waitText("Keys this Suite needs", 60000); await w.sleep(500);
  console.log("installed in Developer mode");
  // The rest is shown the way a person sees it, with Developer mode off: switched off through the full settings' own switch.
  await w.closeSettings();
  await developerMode(w, false);
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Keys this Suite needs", 20000); await w.sleep(500);
  expect(!/zip file|from a folder/.test(await w.text()), "the zip and folder buttons are still shown with Developer mode off");

  // 1. Installed, but it cannot start without its key.
  let text = await w.text();
  for (const s of ["Keys this Suite needs", "Notes service key", "Copy it from your Notes account under Developer settings.", "Needs a key"]) expect(text.includes(s), `the Suites screen does not show "${s}":\n${text.slice(0, 700)}`);
  expect(!/NOTES_API_KEY/.test(await w.strictWindowText()), "the key's variable name is shown to the person");
  expect(!engineConfig().includes("notes-s"), "a Suite with no key was given to the AI:\n" + engineConfig());
  await noKeyOnScreen("before saving"); await shot("needs-a-key");
  console.log("installed: 'Needs a key', password field offered, the Suite is not in the AI's tool list");

  // 2. Type the canary and save.
  await w.type("Paste the key here", CANARY); await w.sleep(300);
  await noKeyOnScreen("while typing (the field is a password field)");
  await w.click("Save"); await w.waitText("Saved", 15000); await w.sleep(800);
  text = await w.text();
  expect(!text.includes("Needs a key"), "still says it needs a key after saving:\n" + text.slice(0, 600));
  expect(!(await w.strictWindowText()).includes("Paste the key here"), "the key field is still offered after saving");
  await noKeyOnScreen("after saving");
  for (const s of ["Replace…", "Remove"]) expect(text.includes(s), `no "${s}" after saving`);
  await shot("saved");
  expect(engineConfig().includes("notes-s"), "after saving the Suite is still not given to the AI");
  console.log("saved: 'Saved', no field, key (raw and base64) not on screen; the Suite is now in the AI's tool list");
  let held = filesHolding();
  expect(held.length === 0, "a file holds the key right after saving:\n" + held.join("\n"));

  // 3. A new chat uses it; the Suite's tool says the key out loud in an error.
  await w.closeSettings();
  await w.click("New chat"); await w.sleep(1500);
  for (let i = 0; i < 60 && (await w.text()).includes("ready…"); i++) await w.sleep(500);
  await w.type("Message", "Check my notes key"); await w.click("Send");
  await w.waitText("I tried your Notes key", 90000); await w.sleep(1200);
  await noKeyOnScreen("after the Suite's error");
  await w.openStep("Couldn't use Notes");
  const body = await lastBody();
  for (const [form, n] of Object.entries(needles)) expect(!body.includes(n), `the opened step shows the key (${form}): ${body}`);
  await w.assertClean(body, "the opened step", true);
  console.log("opened step:", JSON.stringify(body.replace(/\n/g, " | ").slice(0, 260)));
  await noKeyOnScreen("with the step open"); await shot("step-open");
  held = filesHolding();
  expect(held.length === 0, "after the Suite echoed its key, a file holds it (the chat, the audit line or a log):\n" + held.join("\n"));
  const audit = sh(`find "${home}" -name gateway-audit.jsonl -exec cat {} +`), log = sh(`find "${home}" -path '*gateway*' -name '*.log' -exec cat {} +`);
  expect(audit.includes('"tool":"check_key"'), "no audit line for the call:\n" + audit);
  expect(/hidden/.test(log), "the Suite's log is missing or was not cleaned:\n" + log);
  console.log("the Suite echoed its key in an error, a log line and base64: not in the step, the answer, the audit line, the log or any file");

  // 4. Remove the key: it needs one again and leaves the AI's tool list.
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Keys this Suite needs", 20000);
  await w.click("Recent activity"); await w.sleep(600);
  const activity = await w.debugEval("const d=[...document.querySelectorAll('.module-more')].find(x=>x.textContent.includes('Recent activity'));return d?d.querySelector('.module-activity')?.textContent??'':'no section'");
  expect(/Checking your Notes key \(it did not work; try again\)/.test(activity), "Recent activity does not read in the Suite's own words:\n" + activity);
  expect(!/check_key|NOTES_API_KEY/.test(activity), "Recent activity shows a tool name:\n" + activity);
  await clickIn("[data-testid=key-NOTES_API_KEY]", "Remove"); await w.waitText("Needs a key", 15000); await w.sleep(600);
  await noKeyOnScreen("after removing the key"); // the WHOLE Suites screen, Recent activity included await shot("removed");
  expect(!engineConfig().includes("notes-s"), "after removing the key the Suite is still given to the AI");
  console.log("PASS: 'Needs a key' before saving, Saved after, key never on screen or in any file or log, Remove brings 'Needs a key' back");
} catch (e) {
  console.log("FAIL:", e.message);
  try { await w.screenshot(`/tmp/lios-ui-secrets-fail-${theme}.png`); } catch {}
  process.exitCode = 1;
} finally { try { await resetDeveloperMode(w); } catch {} w.close(); }
