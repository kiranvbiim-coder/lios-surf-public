// Cancel in the middle of a download: the window says so in one sentence, and NOTHING is left (no partial download, no Suite folder).
// usage: scripts/registry/prove-directory.sh cancel
import { start } from "./directory-kit.mjs";
const k = await start(process.argv.slice(2), { serve: ["--rate", "1000000"] });
const { w } = k;
try {
  await k.openSuites();
  await w.waitText("Notes", 20000);
  await w.click("Add Notes"); await w.waitText("Yes, add it", 10000);
  await k.shot("consent");
  await w.click("Yes, add it"); await w.waitText("Downloading", 20000);
  await w.sleep(1200);
  await k.shot("progress");
  const before = k.cacheLeftovers();
  if (!before.some((n) => n.endsWith(".part"))) throw new Error("expected a partial download while downloading, found " + JSON.stringify(before));
  k.ok("downloading: a partial file exists while it runs, with a progress line on screen");
  await w.click("Cancel"); await w.waitText("Cancelled. Nothing was added.", 15000);
  await w.sleep(500);
  if (k.cacheLeftovers().length) throw new Error("cancel left files behind: " + JSON.stringify(k.cacheLeftovers()));
  if (k.suiteFolders().length || k.workFolders().length) throw new Error("cancel left a Suite or work folder: " + JSON.stringify([k.suiteFolders(), k.workFolders()]));
  k.ok("Cancel: one plain sentence, no partial download, no Suite folder");
  await k.shot("failure");
  await w.waitText("Notes", 5000); k.ok("the card offers Add again");
  await w.assertWindowClean(); k.ok("window clean");
  console.log("PASS: cancel mid-download leaves nothing in the cache or the Suites folder and says so in one sentence");
} catch (e) { await k.fail(e, "dir-cancel"); }
await k.close();
