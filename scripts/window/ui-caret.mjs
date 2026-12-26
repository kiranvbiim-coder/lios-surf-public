// Zoomed real screenshots of the empty composer with the caret visible, to check it does not overlap the placeholder.
import { mkdirSync } from "node:fs";
import { connect } from "./client.mjs";
const [home, zip] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light", out = process.env.SHOTS || "/tmp/ui-shots";
const project = `${home}/project`; mkdirSync(project, { recursive: true }); mkdirSync(out, { recursive: true });
try {
  await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
  await w.started();
  await w.answerDialogs([project, zip]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(2500);
  await w.debugEval("document.querySelector('textarea[aria-label=Message]').focus(); return 1");
  await w.sleep(400);
  for (let i = 0; i < 1; i++) { try { await w.screenshot(`${out}/real-07-caret-zoom-${theme}-${i}.png`); } catch (e) { console.log(String(e).slice(0, 80)); } await w.sleep(330); }
  console.log("saved caret shots in", out);
} catch (e) { console.log("FAIL:", e.message); process.exitCode = 1; } finally { w.close(); }
