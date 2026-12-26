// Scenario: a person picks a folder that is gone. The window must show a human sentence and no developer text.
import { connect } from "./client.mjs";
const w = await connect(process.argv[2]);
let ok = true;
try {
  await w.answerDialogs([process.argv[2] + "/no-such-folder"]);
  await w.click("Workspace"); await w.click("Choose another folder…");
  await w.waitText("isn't there any more", 8000);
  const t = await w.text();
  for (const bad of ["os error", "No such file or directory", "Error:"]) if (t.includes(bad)) { ok = false; console.log("FAIL: developer text on screen:", bad); }
  if (ok) console.log("PASS: the window says the folder isn't there any more, with no developer text");
} catch (e) { ok = false; console.log("FAIL:", e.message); try { await w.screenshot("/tmp/lios-errors-fail.png"); console.log("kept /tmp/lios-errors-fail.png"); } catch {} }
w.close(); process.exit(ok ? 0 : 1);
