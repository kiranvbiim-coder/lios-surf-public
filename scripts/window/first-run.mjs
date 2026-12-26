// Scenario 2.3 (fixture model, repeatable): from a FRESH profile with NO Suite, open Suites, add LiOS Finance from the test
// registry (no zip, no folder), start a chat, ask for a bond price, and read the number off the screen.
// usage: scripts/registry/prove-directory.sh first-run   (starts the registry, runs this under the build lock)
//   or:  node first-run.mjs <HOME of the running test app> <registry folder> <port>   (app started with LIOS_REGISTRY_URL / LIOS_REGISTRY_TRUST)
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { connect } from "./client.mjs";

const [home, registryFolder, port = "8765"] = process.argv.slice(2);
const server = spawn("node", [new URL("../registry/serve.mjs", import.meta.url).pathname, registryFolder, "--port", port], { stdio: "ignore" });
const w = await connect(home);
const t0 = Date.now(), marks = [], mark = (what) => { marks.push([what, ((Date.now() - t0) / 1000).toFixed(1)]); console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${what}`); };
let clicks = 0, typed = 0, windowLeak = false;
const click = async (label) => { clicks++; return w.click(label); };
mkdirSync(`${home}/project`, { recursive: true });
try {
  await w.started();
  await w.waitText("My workspace", 10000); mark("workspace ready without a folder step");
  await click("New chat"); await w.sleep(800); mark("chat opened");
  clicks += 2; await w.settings("skills"); // the profile, then "Skills and tools"; typing /modules and pressing Send did nothing on a fresh profile with no chat started yet
  await w.waitText("LiOS Finance", 20000); mark("Suites screen shows the finance card (nothing installed yet)");
  const screen = await w.text();
  if (/zip file|from a folder/.test(screen)) throw new Error("the zip/folder buttons are visible outside Developer mode");
  await click("Add LiOS Finance"); await w.waitText("Yes, add it", 10000);
  const consent = await w.text(); console.log("--- what the person reads before adding ---\n" + consent.split("\n").filter((l) => /needs about|can work|talks to|checked/i.test(l)).join("\n"));
  await click("Yes, add it"); mark("Add pressed");
  await w.waitText("Turn off", 600000); mark("Finance added and on");
  clicks++; await w.closeSettings();
  await click("New chat"); await w.sleep(1500); mark("new chat (Suites reach it from here)");
  await w.type("Message", "What is the price of a 10-year bond with a 5% coupon at a 5% yield?"); typed++;
  await click("Send");
  await w.waitText("Worked out the bond price", 180000); await w.waitText("is worth 100.00", 30000); mark("answer on screen");
  if ((await w.text()).includes("not found")) throw new Error("a red tool-not-found error is on screen");
  await w.assertClean(); mark("no developer words in the answer");
  try { await w.assertWindowClean(); mark("no developer words anywhere in the window"); } catch (e) { console.log("WHOLE-WINDOW LEAK:", e.message); windowLeak = true; }
  clicks++; await w.openStep("Worked out the bond price"); await w.sleep(300); await w.assertClean(); mark("no developer words with the step opened");
  const opened = await w.text();
  const priced = /Price\s*100\.00 % of face value/.test(opened);
  if (!priced) console.log("--- the opened step shows ---\n" + opened.split("\n").slice(0, 40).join("\n"));
  console.log(priced && !windowLeak ? "PASS: from a fresh profile, Finance was added from the directory and a par bond shows a price of 100, with no developer words anywhere in the window" : `FAIL: ${priced ? "" : "no par price on the screen; "}${windowLeak ? "developer words in the window" : ""}`);
  console.log(JSON.stringify({ clicks, typed, seconds: marks.at(-1)[1], marks }));
  process.exitCode = priced && !windowLeak ? 0 : 1;
} catch (e) {
  console.log("FAIL:", e.message);
  try { await w.screenshot("/tmp/lios-first-run-fail.png"); console.log("kept /tmp/lios-first-run-fail.png"); } catch {}
  process.exitCode = 1;
}
server.kill(); w.close();
