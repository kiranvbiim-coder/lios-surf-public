// Settings > Help, where the app says what it is, in the real window (scripted model; no model call is needed). Opens it, checks the product
// name and version and the line "Built on open-source software. See the notices.", and runs the standard strict whole-window scan
// on the page itself with the notices CLOSED (the scan is NOT relaxed there). Then opens "Legal notices", checks the shipped
// notice text is present and scrollable, and takes no scan of that text: the scan is relaxed for the notice text ONLY, because the
// legal notice is the one place allowed to name the upstream engine. Closing the notices makes the page clean again.
// usage: THEME=light SHOTS=docs/design scripts/window/run-locked.sh ui-about.mjs   (screenshots real-12-about-<theme>.png)
import { mkdirSync } from "node:fs";
import { connect } from "./client.mjs";

const [home] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const shot = async (name) => { if (process.env.SHOTS) await w.screenshot(`${process.env.SHOTS}/real-12-${name}-${theme}.png`); };
try {
  await w.started();
  await w.answerDialogs([project]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(2000);
  await w.settings("help", true); await w.waitText("Built on open-source software. See the notices.", 10000);
  const page = await w.text();
  expect(/LiOS-Surf/.test(page) && /Version \d+\.\d+\.\d+/.test(page), "the page Help shows no product name and version:\n" + page.slice(-300));
  await w.assertWindowStrict(); console.log("Help, notices closed: strict whole-window scan clean");
  await shot("about");
  await w.click("Legal notices"); await w.sleep(800);
  const notice = await w.debugEval("const n=document.querySelector('[data-testid=legal-notices]');return n?{text:n.innerText,scrolls:getComputedStyle(n).overflowY}:null");
  expect(notice && notice.text.length > 200, "the legal notice text is not shown");
  expect(/licen[cs]e/i.test(notice.text), "the shown text is not the licence notice");
  expect(["auto", "scroll"].includes(notice.scrolls), "the notice view does not scroll");
  expect(!/could not be shown/.test(notice.text), "the notice reading failed");
  console.log("legal notices open: " + notice.text.length + " characters shown (scan relaxed for this text only)");
  await shot("about-notices");
  await w.click("Hide legal notices"); await w.sleep(400);
  await w.assertWindowStrict(); console.log("notices closed again: strict scan clean");
  console.log("PASS: Settings > Help shows the product, version and legal notices");
} catch (e) { console.log("FAIL:", e.message); try { await w.screenshot("/tmp/lios-about-fail.png"); } catch {} process.exitCode = 1; }
w.close();
