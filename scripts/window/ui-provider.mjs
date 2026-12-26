// Scenario 1.12: two Suites that do the same job (both provide the capability notes.store). The host will not run both: the Suites screen says so in
// plain words and offers "Use this one instead". Install Notes, then Notes Two: the screen says Notes Two cannot be on while Notes is, with the
// button; the AI is given Notes only. Press the button: Notes Two is on, Notes is off, and the screen now says the same thing the other way
// round. Press it again: back. The whole window passes the strict developer-words scan (no path, no tool name, no raw capability list) at each stage.
// usage: THEME=light SHOTS=docs/design scripts/window/run-locked.sh ui-provider.mjs /tmp/prov-a.zip /tmp/prov-b.zip
//   zips: ID=notes NAME=Notes PROVIDES=notes.store scripts/window/make-notes-suite.sh /tmp/prov-a.zip
//         ID=notes-two NAME="Notes Two" PROVIDES=notes.store scripts/window/make-notes-suite.sh /tmp/prov-b.zip
import { mkdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { connect } from "./client.mjs";
import { developerMode, resetDeveloperMode } from "./directory-kit.mjs";

const [home, zipA, zipB] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light", out = process.env.SHOTS || "/tmp/ui-shots";
mkdirSync(out, { recursive: true });
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const shot = async (n) => { await w.debugEval(`document.querySelector('[data-testid=provider-conflict]')?.scrollIntoView({block:'center'});return 1`); await w.sleep(400); return w.screenshot(`${out}/real-17-${n}-${theme}.png`); };
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const sh = (cmd) => { try { return execSync(cmd, { encoding: "utf8", maxBuffer: 1 << 26 }); } catch (e) { return e.stdout?.toString() ?? ""; } };
const SWAP = "Use this one instead";
const given = () => Object.keys(JSON.parse(sh(`find "${home}" -name .mcp.json -path '*config/agent*' -exec cat {} +`) || "{}").mcpServers ?? {}).sort();
const buttons = () => w.debugEval(`return [...document.querySelectorAll('button')].filter(b=>b.offsetParent!==null&&b.innerText.trim()===${JSON.stringify(SWAP)}).length`);
/** The notice blocks on the Suites screen, as a person reads them. */
const notices = () => w.debugEval(`return [...document.querySelectorAll('[data-testid=provider-conflict]')].map(n=>n.innerText.replace(/\\s+/g,' ').trim())`);
try {
  await w.started();
  await resetDeveloperMode(w);
  await w.answerDialogs([project, zipA, zipB]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(800);
  await developerMode(w, true);
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Add a Suite from a zip file", 10000);
  await w.click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000); await w.click("Yes, install");
  await w.waitText("Switch off", 60000); await w.sleep(500);
  expect(given().includes("notes-s"), "Notes is not given to the AI after it was added: " + given());
  await w.click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000); await w.click("Yes, install");
  await w.waitText(SWAP, 60000); await w.sleep(500);
  console.log("both added in Developer mode; the second one says it cannot be on");
  await w.closeSettings();
  await developerMode(w, false);
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText(SWAP, 20000); await w.sleep(500);

  // 1. Notes is on and given to the AI; Notes Two is installed but left out, and the screen says why.
  let text = await w.text(), said = await notices();
  expect(said.length === 1 && (await buttons()) === 1, `expected one notice and one '${SWAP}' button, got ${said.length} / ${await buttons()}:\n${text.slice(0, 900)}`);
  for (const s of ["Notes Two", "can't be switched on while Notes is on", "both do the same job", "only one Suite can", SWAP]) expect(said[0].includes(s), `the notice does not say "${s}": ${said[0]}`);
  expect(!/zip file|from a folder/.test(text), "the zip and folder buttons are shown with Developer mode off");
  expect(!/provides|module\.json|\/Users|notes-two|notes\.store/.test(said[0]), "the notice shows machinery: " + said[0]);
  await w.assertWindowStrict();
  expect(JSON.stringify(given()) === JSON.stringify(["notes-s"]), "the AI is not given exactly Notes: " + given());
  await shot("conflict");
  console.log("1. Notes Two cannot be on: plain sentence and one button; the AI has Notes only;", JSON.stringify(said[0]));

  // 2. Use Notes Two instead: Notes goes off, and the screen says the same thing the other way round.
  await w.click(SWAP); await w.waitText("Notes Two is now on and Notes off", 30000); await w.sleep(1200);
  text = await w.text(); said = await notices();
  expect(said.length === 1 && (await buttons()) === 1, `after the swap expected one notice and one button, got ${said.length} / ${await buttons()}:\n${text.slice(0, 900)}`);
  expect(said[0].includes("Notes can't be switched on while Notes Two is on"), "the sentence did not turn round: " + said[0]);
  await w.assertWindowStrict();
  expect(JSON.stringify(given()) === JSON.stringify(["notes-two-s"]), "the AI is not given exactly Notes Two after the swap: " + given());
  await shot("swapped");
  console.log("2. swapped: Notes Two on, Notes off; the AI has Notes Two only;", JSON.stringify(said[0]));

  // 3. And back.
  await w.click(SWAP); await w.waitText("Notes is now on and Notes Two off", 30000); await w.sleep(1200);
  expect(JSON.stringify(given()) === JSON.stringify(["notes-s"]), "the AI is not given exactly Notes after swapping back: " + given());
  await w.assertWindowStrict();
  console.log("3. swapped back: Notes on, Notes Two off");
  console.log("PASS: two Suites that do the same job cannot both be on; the screen says so in plain words and the button swaps them in both directions; the AI is given only the one that is on; whole window strict-clean");
} catch (e) {
  console.log("FAIL:", e.message);
  try { await w.screenshot("/tmp/lios-provider-fail.png"); console.log("kept /tmp/lios-provider-fail.png"); } catch {}
  process.exitCode = 1;
}
try { await resetDeveloperMode(w); } catch {}
w.close();
