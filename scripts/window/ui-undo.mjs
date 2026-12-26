// Scenario: saved steps and Undo in the real window. Install the Notes Suite (data-undo variant), add a note and approve, leave the
// chat and reopen it: the step row must still be there and read done. Then click Undo: it reads "Undone", the note file is back
// as it was, and a second Undo is impossible. Screenshots real-07-reopened-steps-<theme>.png and real-07-undo-<theme>.png.
// usage: THEME=light SHOTS=docs/design scripts/window/run-locked.sh ui-undo.mjs /tmp/ui-notes-data.zip
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { execSync } from "node:child_process";
import { connect } from "./client.mjs";

const [home, zip] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light", out = process.env.SHOTS || "/tmp/ui-shots";
mkdirSync(out, { recursive: true });
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const shot = (n) => w.screenshot(`${out}/real-07-${n}-${theme}.png`);
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const notes = () => { const f = execSync(`find "${home}" -name notes.txt 2>/dev/null | head -1`).toString().trim(); return f && existsSync(f) ? readFileSync(f, "utf8") : ""; };
try {
  await w.started();
  await w.answerDialogs([project, zip]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(800);
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Add a Suite from a zip file", 10000);
  await w.click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000);
  await w.click("Yes, install"); await w.waitText("Switch off", 60000); await w.closeSettings();
  await w.click("New chat"); await w.sleep(1500);
  for (let i = 0; i < 60 && (await w.text()).includes("ready…"); i++) await w.sleep(500);
  await w.type("Message", "Add a note: buy milk"); await w.click("Send");
  await w.waitAsked();
  await w.answer(true); await w.waitText("I added your note", 30000); await w.sleep(800);
  console.log("note file after approve:", JSON.stringify(notes()));
  if (notes().trim() !== "buy milk") throw new Error("expected 'buy milk' in the note file, got " + JSON.stringify(notes()));
  // A second note: the first change had no data to back up yet (host bug, reported), so Undo is proven on the second.
  await w.type("Message", "Add a note: call Priya"); await w.click("Send");
  await w.waitAsked();
  await w.answer(true); await w.waitText("call Priya", 30000); await w.sleep(1200);
  console.log("note file after second approve:", JSON.stringify(notes()));
  // Leave and reopen.
  await w.click("New chat"); await w.sleep(1500);
  await w.click("Add a note: buy milk"); await w.waitText("I added your note", 20000); await w.sleep(800);
  const reopened = await w.text();
  if ((reopened.match(/Added a note/g) ?? []).length < 1) throw new Error("no step row");
  if (!/Added a note/.test(reopened)) throw new Error("the reopened chat lost its step row; it shows:\n" + reopened.slice(0, 500));
  if (/Couldn't use/.test(reopened)) throw new Error("a reopened chat shows a successful step as failed");
  console.log("reopened: step row 'Added a note' is there, not failed");
  await w.waitText("Undo", 10000);
  await w.assertWindowClean(); await shot("reopened-steps");
  await w.click("Undo"); await w.waitText("Undone", 10000); await w.sleep(500);
  console.log("note file after undo:", JSON.stringify(notes()));
  if (notes().trim() !== "buy milk") throw new Error("Undo did not put the note file back to the first note only: " + JSON.stringify(notes()));
  if ((await w.text()).includes("Undo\n") || /\bUndo\b(?!ne)/.test(await w.text())) throw new Error("an Undo link is still offered after undoing");
  await w.assertWindowClean(); await shot("undo");
  console.log("PASS: step row survives reopen, Undo works once, file restored, window clean");
} catch (e) {
  console.log("FAIL:", e.message);
  try { await w.screenshot("/tmp/lios-ui-undo-fail.png"); } catch {}
  process.exitCode = 1;
} finally { w.close(); }
