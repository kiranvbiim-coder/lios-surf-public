// Directory scenario: fresh profile, NO Suite. The registry is DOWN at first: Suites shows one plain sentence and "Try again".
// The registry then comes up; Try again shows the finance card; Remove asks in words (and Cancel changes nothing).
// usage: scripts/registry/prove-directory.sh directory     (or node ui-directory.mjs <HOME> <registry folder> <port>)
import { spawn } from "node:child_process";
import { connect } from "./client.mjs";

const [home, registryFolder, port = "8765"] = process.argv.slice(2);
const w = await connect(home);
let server = null;
const ok = (m) => console.log("ok   " + m);
try {
  await w.waitText("My workspace", 30000);
  await w.click("New chat"); await w.sleep(800);
  await w.type("Message", "/modules"); await w.click("Send");
  await w.waitText("Couldn't reach the Suite directory", 20000); await w.waitText("Try again", 2000);
  ok("registry down: one plain sentence and Try again");
  const down = await w.windowText();
  if (/ECONN|refused|os error|127\.0\.0\.1|ureq|NotBuilt/i.test(down)) throw new Error("the failure shows technical words:\n" + down.slice(0, 400));
  await w.assertWindowClean(); ok("window clean while the registry is down");
  server = spawn("node", [new URL("../registry/serve.mjs", import.meta.url).pathname, registryFolder, "--port", port], { stdio: "ignore" });
  await w.sleep(800);
  await w.click("Try again"); await w.waitText("LiOS Finance", 20000);
  const card = await w.text();
  if (!/MB|GB/.test(card) || !/Included/.test(card)) throw new Error("the card lacks a size or licence word:\n" + card.slice(0, 600));
  ok("registry up: Try again shows the finance card with size and licence");
  if (/zip file|from a folder/.test(card)) throw new Error("zip/folder buttons visible outside Developer mode");
  ok("no zip or folder buttons outside Developer mode");
  await w.click("Add LiOS Finance"); await w.waitText("This needs about", 10000); await w.waitText("talks to", 2000);
  ok("disk sentence and consent sentence shown before anything is downloaded");
  await w.click("No, cancel"); await w.sleep(300);
  if ((await w.text()).includes("Turn off")) throw new Error("No, cancel still added the Suite");
  ok("No, cancel adds nothing");
  await w.assertWindowClean(); ok("window clean with the directory open");
  console.log("PASS: directory failure and recovery, card contents, consent before add, no technical words");
  process.exitCode = 0;
} catch (e) {
  console.log("FAIL:", e.message);
  try { await w.screenshot("/tmp/lios-directory-fail.png"); console.log("kept /tmp/lios-directory-fail.png"); } catch {}
  process.exitCode = 1;
}
server?.kill(); w.close();
