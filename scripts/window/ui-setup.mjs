// Settings > This folder > Check my setup, in the real window (scripted model), THEME=light|dark.
//  1. The page shows "Your workspace" with the name, the folder (its home written ~), the Suites that are on and the AI.
//  2. "Check my setup" prints one plain line per check, each good or, read out as "Needs care", with what to do; the lines are plain words.
//  3. With LIOS_TEST_FREE_BYTES set (developer-build hook) the space line is the fix sentence; without it, a tick.
// Strict whole-window scan with the results showing. Pictures real-16-setup-<theme>.png.
// usage: THEME=light SHOTS=docs/design [LIOS_TEST_FREE_BYTES=300000000] scripts/window/run-locked.sh ui-setup.mjs
import { mkdirSync } from "node:fs";
import { connect } from "./client.mjs";

const [home] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const expect = (c, m) => { if (!c) throw new Error(m); };
const shot = async (n) => { if (process.env.SHOTS) await w.screenshot(`${process.env.SHOTS}/real-16-${n}-${theme}.png`); };
try {
  await w.started();
  await w.answerDialogs([project]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(2000);
  await w.settings("folder"); await w.waitText("Your workspace", 10000);
  await w.waitText("Suites on", 10000);
  const facts = await w.debugEval("const s=document.querySelector('[data-testid=workspace-screen]');return s?s.innerText:null");
  expect(facts, "no 'Your workspace' section in Settings");
  expect(facts.includes("project"), "the folder name 'project' is not shown:\n" + facts);
  expect(!facts.includes(home) && !/\/Users\//.test(facts), "the path of the home folder is shown:\n" + facts);
  expect(/Suites on/.test(facts) && /AI/.test(facts), "Suites or AI line missing:\n" + facts);
  console.log("workspace facts shown, the home folder written ~");
  await w.click("Check my setup");
  await w.waitText("safety layer", 60000);
  const lines = await w.debugEval("return [...document.querySelectorAll('[data-testid=setup-lines] li')].map(li=>({ok:li.dataset.ok,text:li.innerText.trim()}))");
  console.log(lines.map((l) => (l.ok === "yes" ? "[ok] " : "[fix] ") + l.text).join("\n"));
  expect(lines.length >= 5, "fewer than five lines: " + lines.length);
  for (const l of lines) expect((l.ok === "yes" ? /^[A-Z][^\n]{8,}[.)]$/ : /^Needs care:\s*[A-Z][^\n]{8,}[.)]$/).test(l.text), "line is not one plain sentence: " + l.text);
  const space = lines.find((l) => /space/.test(l.text));
  expect(space, "no space line");
  if (process.env.LIOS_TEST_FREE_BYTES && Number(process.env.LIOS_TEST_FREE_BYTES) < 1073741824) expect(space.ok === "no" && /almost out of space/.test(space.text), "low disk is not the fix sentence: " + space.text);
  else expect(space.ok === "yes", "space line is not a tick: " + space.text);
  expect(lines.some((l) => /AI/.test(l.text)), "no line about the AI");
  await w.assertWindowStrict(); console.log("strict whole-window scan clean with the results showing");
  await shot("setup");
  console.log("PASS: Your workspace and Check my setup in " + theme);
} catch (e) { console.log("FAIL:", e.message); try { await w.screenshot("/tmp/lios-setup-fail.png"); } catch {} process.exitCode = 1; }
w.close();
