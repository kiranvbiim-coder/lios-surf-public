// A fresh install, no chat open: "Choose a model" must show the provider list with Sign in buttons (the engine is started for it).
// Regression for the real-model run where the window said "Open a project first" and offered no Sign in at all.
// usage: THEME=light scripts/window/run-locked.sh ui-signin.mjs
import { connect } from "./client.mjs";
const [home] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const expect = (c, m) => { if (!c) throw new Error(m); };
try {
  await w.started();
  expect(!(await w.text()).includes("Sign in"), "a Sign in button before anything was opened");
  await w.click("Choose a model"); await w.sleep(800);
  await w.waitText("Sign in", 90000); // the engine is started behind the button; the provider list then loads
  const t = await w.text();
  expect(!/Open a project first/.test(t), "the dead end 'Open a project first' is shown");
  expect(/AI and model/.test(t), "the page AI and model is not open");
  if (process.env.SHOTS) await w.screenshot(`${process.env.SHOTS}/real-19-signin-${theme}.png`);
  await w.assertWindowStrict();
  console.log(`PASS signin buttons appear with no chat opened (${theme})`);
} catch (e) { console.error("FAIL", e.message); process.exitCode = 1; }
