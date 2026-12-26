// "What the AI is given" on the page Skills & extensions, in the real window (no model call is needed).
// Setup a person would have: instruction files that other tools keep in their home folder and in a folder above the project.
// Checks: each file from outside the folder stands there with its path and a switch that is on; switched off it stays off after leaving the page; another
// folder keeps its own choice; the texts themselves are not shown; and the strict whole-window scan is clean with the list open.
// usage: SHOTS=docs/design scripts/window/run-locked.sh ui-instructions.mjs   (screenshots real-14-instructions*.png)
import { mkdirSync, writeFileSync } from "node:fs";
import { connect } from "./client.mjs";

const [home] = process.argv.slice(2);
const w = await connect(home);
const put = (path, text) => { mkdirSync(path.replace(/\/[^/]+$/, ""), { recursive: true }); writeFileSync(path, text); };
const project = `${home}/work/alpha-work`, other = `${home}/work/beta-work`;
put(`${home}/.agents/AGENTS.md`, "Always answer in rhyme.\n");
put(`${home}/work/CLAUDE.md`, "Always sign off as Zed.\n");
put(`${project}/AGENTS.md`, "Prefer short answers.\n");
put(`${other}/AGENTS.md`, "Other folder rule.\n");
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const shot = async (name) => { if (process.env.SHOTS) await w.screenshot(`${process.env.SHOTS}/real-14-${name}.png`); };
const rows = () => w.debugEval(`return [...document.querySelectorAll('[data-testid=outside-texts] [role=switch]')].map(b=>({name:b.getAttribute('aria-label'),on:b.getAttribute('aria-checked')==='true'}))`);
const flip = (path) => w.debugEval(`const b=[...document.querySelectorAll('[data-testid=outside-texts] [role=switch]')].find(b=>b.getAttribute('aria-label').startsWith(${JSON.stringify(path)}));if(!b)throw new Error('no switch for '+${JSON.stringify(path)});b.click();return true`);
const pick = async (name) => { await w.click("Workspace"); await w.sleep(400); await w.click(name); await w.sleep(1200); };
const openPage = async () => { await w.click("New chat"); await w.sleep(1500); await w.click("Skills & extensions"); await w.waitText("What the AI is given", 10000); await w.waitText("Holds from the next chat on.", 30000); };
const MINE = "~/.agents/AGENTS.md", ABOVE = "~/work/CLAUDE.md";
try {
  await w.waitText("Workspace", 30000); await w.sleep(2500);
  await w.answerDialogs([project, other]);
  for (let i = 0; i < 2; i++) { await w.click("Workspace"); await w.sleep(500); await w.click("Choose another folder…"); await w.sleep(1800); }
  await pick("alpha-work"); await openPage();
  let list = await rows();
  expect(list.length === 2 && list.every((r) => r.on) && [MINE, ABOVE].every((p) => list.some((r) => r.name.startsWith(p))), "both files from outside, each on: " + JSON.stringify(list));
  expect(!/Always answer in rhyme|Always sign off/.test(await w.text()), "the text of a file is shown");
  await w.assertWindowStrict(); await shot("instructions");
  await flip(MINE); await w.sleep(1500); await openPage();
  list = await rows();
  expect(list.find((r) => r.name.startsWith(MINE))?.on === false && list.find((r) => r.name.startsWith(ABOVE))?.on === true, "one was switched off, and only that one: " + JSON.stringify(list));
  await w.assertWindowStrict(); await shot("instructions-off");
  await pick("beta-work"); await openPage();
  list = await rows();
  expect(list.length === 2 && list.every((r) => r.on), "another folder keeps its own choice: " + JSON.stringify(list));
  await pick("alpha-work"); await openPage(); await flip(MINE); await w.sleep(1500);
  expect((await rows()).every((r) => r.on), "it did not switch on again");
  console.log("PASS: each instruction file from outside the folder is shown with its path and a switch, kept per folder");
} catch (e) { console.log("FAIL:", e.message); try { await w.screenshot("/tmp/lios-instructions-fail.png"); } catch {} process.exitCode = 1; }
w.close();
