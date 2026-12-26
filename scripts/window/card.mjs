// Scenario: the change card. Install a throwaway Notes Suite (it changes things), ask the AI to add a note, read the card,
// say yes; ask again, say no. A person's view only: the card words, the answer, nothing leaked, the notes file unchanged on "no".
// usage: node card.mjs <HOME of the running test app> <notes zip>
import { mkdirSync, readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { connect } from "./client.mjs";

const [home, zip] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
if (theme !== "system") await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const shots = [];
const shot = async (name) => { if (!process.env.SHOTS) return; const path = `${process.env.SHOTS}/${name}-${theme}.png`; await w.screenshot(path); shots.push(path); };
const t0 = Date.now(), marks = [], mark = (what) => { marks.push([what, ((Date.now() - t0) / 1000).toFixed(1)]); console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${what}`); };
let clicks = 0;
const click = async (l) => { clicks++; return w.click(l); };
const project = `${home}/project`; mkdirSync(project, { recursive: true });
// What the Suite really ran: the app records every call it let through (a refused change leaves no entry).
const notes = () => { const f = execSync(`find "${home}" -name notes.jsonl 2>/dev/null | head -1`).toString().trim(); return f ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.tool === "add_note" && e.ok && !e.decision).map((e) => JSON.parse(e.args).text) : []; };
try {
  await w.started();
  await w.answerDialogs([project, zip]);
  await click("Workspace"); await click("Choose another folder…"); await w.sleep(1500); await click("New chat"); await w.sleep(800);
  await w.type("Message", "/modules"); await click("Send"); await w.waitText("Add a Suite from a zip file", 10000);
  await click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000); mark("install panel");
  await click("Yes, install"); await w.waitText("Switch off", 60000); clicks++; await w.closeSettings();
  await click("New chat"); await w.sleep(2500); mark("new chat"); await shot("empty");

  await w.type("Message", "Add a note: buy milk"); await click("Send");
  await w.waitAsked(); mark("card shown");
  const card = await w.text();
  console.log("--- what the person reads on the card ---\n" + card.split("\n").filter((l) => /Needs your yes|Cannot be taken back|Allow tool|note|Approve|Deny/i.test(l)).join("\n"));
  if (notes().length) throw new Error("the note was saved before the person said yes");
  await w.assertWindowClean(); mark("card: no developer words anywhere");
  await shot("card-in-flow");
  clicks++; await w.answer(true); await w.waitText("I added your note", 30000); mark("yes -> answer on screen");
  if (notes().join("|") !== "buy milk") throw new Error("expected exactly the note 'buy milk', got " + JSON.stringify(notes()));
  await w.assertWindowClean(); mark("answer: no developer words anywhere"); await shot("answer");

  await w.type("Message", "Add a note: call Priya"); await click("Send");
  await w.waitAsked(); mark("second card shown");
  const focused = await w.debugEval("return document.activeElement ? (document.activeElement.innerText || '') : ''");
  if (!focused.includes("Deny")) throw new Error("the card must open with focus on the safe choice, got: " + JSON.stringify(focused));
  mark("focus starts on 'Deny'");
  await w.press("Escape"); await w.waitText("That change was not made", 30000); mark("Escape -> cancelled, answer on screen");
  if (notes().join("|") !== "buy milk") throw new Error("a declined change was saved: " + JSON.stringify(notes()));
  await w.assertWindowClean(); mark("declined: no developer words anywhere");
  // Close and reopen: leave this chat, come back, and the past steps must still read as done.
  await click("New chat"); await w.sleep(1500);
  await click("Add a note: buy milk"); await w.waitText("I added your note", 20000); await w.sleep(500);
  const reopened = await w.text();
  // The chat holds two turns: the approved change (a step that worked) and the declined one (the only step that may read as failed).
  const failedSteps = (reopened.match(/Couldn't use/g) || []).length, okSteps = (reopened.match(/Used Notes|Added a note/g) || []).length;
  if (failedSteps !== 1 || okSteps !== 1) throw new Error(`a reopened chat must show one step that worked and one that was declined, saw ${okSteps} and ${failedSteps}`);
  mark("reopened chat: past steps still read as done");
  console.log("PASS: card shown before anything was saved, yes saved exactly one note, no saved nothing, whole window clean");
  console.log(JSON.stringify({ clicks, seconds: marks.at(-1)[1], marks }));
  console.log("screenshots:", shots.join(" "));
} catch (e) {
  console.log("FAIL:", e.message);
  try { await w.screenshot("/tmp/lios-card-fail.png"); console.log("kept /tmp/lios-card-fail.png"); } catch {}
  process.exitCode = 1;
}
w.close();
