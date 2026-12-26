// Light/dark screenshots of the Suites directory: cards, consent, progress, failure sentence, remove dialog (docs/design/real-10-*).
// usage: THEME=light SHOTS=docs/design scripts/registry/prove-directory.sh shots
import { start } from "./directory-kit.mjs";
const k = await start(process.argv.slice(2), { serve: ["--rate", "20000000"] });
const { w } = k;
try {
  await k.openSuites();
  await w.waitText("LiOS Finance", 20000); await w.waitText("Notes", 5000);
  await w.sleep(400); await k.shot("cards"); k.ok("cards");
  await w.click("Add LiOS Finance"); await w.waitText("Yes, add it", 10000); await w.sleep(300); await k.shot("consent"); k.ok("consent sentence");
  await w.click("Yes, add it"); await w.waitText("Downloading", 20000); await w.sleep(2500); await k.shot("progress"); k.ok("progress");
  await w.click("Cancel"); await w.waitText("Cancelled. Nothing was added.", 15000); await w.sleep(400); await k.shot("failure"); k.ok("failure sentence");
  await w.click("Add Notes"); await w.waitText("Yes, add it", 10000); await w.click("Yes, add it"); await w.waitText("Turn off", 120000);
  await w.click("Remove…"); await w.waitText("Remove, keep my data", 5000).catch(async () => { await w.waitText("Remove Notes?", 5000); });
  await w.sleep(300); await k.shot("remove"); k.ok("remove dialog");
  await w.assertWindowClean(); k.ok("window clean");
  console.log("PASS: directory screenshots taken in " + k.theme);
} catch (e) { await k.fail(e, "dir-shots"); }
await k.close();
