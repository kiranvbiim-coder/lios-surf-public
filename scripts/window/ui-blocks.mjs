// Scenario L4: chat blocks and live thinking in the real window (design note L). The scripted model reasons with a path, a key,
// a bearer token, the engine's name and a tool name in its reasoning (split into 5-character pieces, so each is cut mid-token),
// then runs a command and reads a file whose own words carry the same secrets. Shown: the masked reasoning streaming, collapsing
// to "Thought for N seconds" and opening; a command step open ("bash <masked command>", its masked output); a read step open (masked
// output); the running row (clock, light, tool name and command). The whole window (without the person's own messages) is scanned for
// secrets, absolute home paths and the engine's name at every point, including with both blocks OPEN. Tool names and commands are allowed. Screenshots real-11-blocks-<theme>.png and real-11-running-<theme>.png when SHOTS is set.
// usage: THEME=light SHOTS=docs/design scripts/window/run-locked.sh ui-blocks.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { connect } from "./client.mjs";

const [home] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const shots = [];
const shot = async (name) => { if (!process.env.SHOTS) return; const p = `${process.env.SHOTS}/real-11-${name}-${theme}.png`; await w.screenshot(p); shots.push(p); };
const project = `${home}/project`; mkdirSync(project, { recursive: true });
writeFileSync(`${project}/leaky.txt`, "token sk-live-abcdef1234567890\nfound in /Users/quinn/Documents/private/plan.txt\nAuthorization: Bearer abcdef123456\na plain line\n");
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const chatField = (what) => w.debugEval(`const s=document.querySelector('[data-testid=chat-settings]');${what}`);
const lastBody = () => w.debugEval("const b=[...document.querySelectorAll('.tv-body')];return b.length?b[b.length-1].innerText:''");
const send = async (text) => { await w.type("Message", text); await w.click("Send"); };
try {
  await w.started();
  await w.answerDialogs([project]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(2500);

  // Settings > This chat: no Plain/Detail choice exists; every step shows in full and the reasoning is shown.
  await w.settings("chat", true); await w.waitText("the AI's thinking as it works", 10000);
  const base = await w.text();
  expect(base.includes("What you see of the work"), "Settings > This chat does not say what is seen of the work");
  expect(await chatField("return s.querySelector('select') === null") === true, "Settings > This chat must not offer a detail level");
  expect(!/Plain: a title/.test(base), "a Plain level is still mentioned");
  expect(await chatField("return s.querySelector('input[type=checkbox]') === null") === true, "Settings > This chat must not offer a switch for the AI's thinking (always on)");
  expect(!/Your administrator limits this/.test(base), "an administrator limit is shown though none exists");
  await w.assertWindowStrict(); console.log("Settings > This chat shown: no detail level, thinking always on (no switch), no administrator limit");
  // Thoughts and steps close to one line when they are done: the person's choice, and the state in which the opened ones are looked at below.
  await w.settings("look"); await w.choose("Show the work", "Short"); await w.closeSettings();

  // The reasoning, live.
  await send("THINKLEAK please plan my day");
  await w.waitText("Thinking…", 60000);
  await w.sleep(1500);
  const live = await w.debugEval("const t=document.querySelector('[data-testid=thinking-text]');return t?t.innerText:null");
  expect(live && live.trim().length > 5, "the reasoning is not shown while it streams: " + live);
  await w.assertWindowStrict(); console.log("reasoning streaming (open, masked):", JSON.stringify(live.slice(0, 120)));
  await w.waitText("Thought for", 90000);
  const label = await w.debugEval("return document.querySelector('[data-testid=thinking] .thinktime').innerText");
  expect(/^Thought for \d+ seconds?$/.test(label.trim()) || /^Thought for \d+ min/.test(label.trim()), "the collapsed label is wrong: " + label);
  expect(await w.debugEval("return document.querySelector('[data-testid=thinking-text]')===null"), "the block did not collapse when the reasoning ended");
  await w.waitText("Synthetic reply", 30000);
  await w.assertWindowStrict(); console.log(`collapsed to "${label.trim()}", window clean`);
  await w.openThought();
  const opened = await w.debugEval("return document.querySelector('[data-testid=thinking-text]').innerText");
  expect(opened.trim().length > 20, "opening the block shows nothing");
  expect(!/\/Users|sk-live|Bearer [A-Za-z0-9]|abcdef/.test(opened), "the opened reasoning shows a secret: " + opened);
  await w.assertWindowStrict(); console.log("reasoning opened, masked:", JSON.stringify(opened.slice(0, 160)));

  // A command step: its tool name and the masked command, and the masked output.
  await send("LEAKYSTEP go"); await w.stepEnded("bash ");
  await w.sleep(1500);
  await w.openStep("bash ");
  const cmd = await lastBody();
  expect(cmd.includes("$"), "a command step does not show the command: " + cmd);
  expect(!/\/Users|sk-live|Bearer [A-Za-z0-9]|abcdef|zzz/.test(cmd), "the opened command shows a secret: " + cmd);
  await w.assertWindowStrict(); console.log("command step open, masked:", JSON.stringify(cmd.replace(/\n/g, " | ").slice(0, 200)));
  await send("LEAKYREAD now"); await w.stepEnded("read ");
  await w.sleep(1500);
  await w.openStep("read ");
  const read = await lastBody();
  expect(read.includes("a plain line"), "a read step does not show its masked output: " + read);
  expect(!/\/Users|sk-live|Bearer [A-Za-z0-9]|abcdef/.test(read), "the opened read shows a secret: " + read);
  await w.assertWindowStrict(); console.log("read step open, masked:", JSON.stringify(read.replace(/\n/g, " | ").slice(0, 220)));
  // Both kinds of block open at once, then the pictures.
  await w.debugEval("document.querySelector('[data-testid=thinking]').scrollIntoView({block:'start'});document.querySelector('.scroll').scrollTop-=90;return 1"); await w.sleep(500);
  await w.assertWindowStrict(); await shot("blocks");

  // The running row: a clock, a light, the tool name and the command while a step is under way.
  await send("SLOWSTEP wait"); 
  const t0 = Date.now();
  for (;;) {
    if (await w.asked()) { await w.waitAsked(); await w.answer(true); }
    const running = await w.debugEval("const s=document.querySelector('[data-testid=step][data-state=running]');return s?{text:s.innerText.replace(/\\s+/g,' '),light:!!s.querySelector('.k-beam')&&!!s.querySelector('.tv-spin')}:null");
    if (running) { expect(/^(?:\d+:\d\d )?bash sleep/.test(running.text.trim()) && running.light, "the running row is not 'bash <command>' with its clock and its light: " + JSON.stringify(running)); break; }
    if (Date.now() - t0 > 60000) throw new Error("no running step appeared");
    await w.sleep(300);
  }
  await w.assertWindowStrict(); await w.debugEval("document.querySelector('[data-testid=step][data-state=running]').scrollIntoView({block:'center'});return 1"); await w.sleep(400);
  await shot("running"); console.log("running step: clock, light, tool name and command, window clean");
  for (let i = 0; i < 80 && await w.debugEval("return !!document.querySelector('[data-testid=step][data-state=running]')"); i++) await w.sleep(400);
  await w.sleep(1000);
  await w.waitText("Synthetic reply", 30000);
  console.log("PASS: reasoning masked while streaming, collapsed and opened; command and read steps masked; running row live; strict window scan clean with both blocks open");
  console.log("screenshots:", shots.join(" "));
} catch (e) {
  console.error("FAIL:", e.message);
  try { console.error("steps:", await w.debugEval("return [...document.querySelectorAll('[data-testid=step]')].map(s=>s.outerHTML.slice(0,600)).join('\\n---\\n')")); console.error((await w.text()).slice(-700)); } catch {}
  try { if (process.env.SHOTS) await w.screenshot(`${process.env.SHOTS}/real-11-FAILED-${theme}.png`); } catch {}
  w.close(); process.exit(1);
}
w.close();
