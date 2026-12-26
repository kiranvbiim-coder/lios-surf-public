// The app is killed in the middle of an install (no chance to tidy up) and started again on the same profile: nothing half-done is
// left (no partial download, no staging or prepared folder, no Suite folder), and adding the Suite afterwards works.
// The partial download is from the real kill; the staging/prepared folders are planted (what a kill during unpacking leaves), because
// unpacking is too short to hit reliably.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crash, developerMode, relaunch, start, resetDeveloperMode } from "./directory-kit.mjs";
const k = await start(process.argv.slice(2), { serve: ["--rate", "1000000"] });
let w = k.w;
try {
  await k.openSuites();
  await w.waitText("Notes", 20000);
  await w.click("Add Notes"); await w.waitText("Yes, add it", 10000); await w.click("Yes, add it");
  await w.waitText("Downloading", 20000); await w.sleep(1200);
  if (!k.cacheLeftovers().some((n) => n.endsWith(".part"))) throw new Error("no partial download to be left by the kill");
  const modules = join(k.appData, "modules");
  mkdirSync(join(modules, ".staging", "half"), { recursive: true }); writeFileSync(join(modules, ".staging", "half", "x"), "x");
  mkdirSync(join(modules, ".prepared", "abc"), { recursive: true }); writeFileSync(join(modules, ".prepared", "abc", "x"), "x");
  writeFileSync(join(k.appData, "registry-cache", "stray.zip"), "x");
  crash(); w.close(); await new Promise((r) => setTimeout(r, 1500));
  const left = [...k.cacheLeftovers(), ...k.workFolders()];
  if (left.length < 4) throw new Error("the kill left less than expected: " + JSON.stringify(left));
  k.ok("killed mid-download; left behind: " + JSON.stringify(left));

  w = await relaunch(k.home);
  await w.waitText("My workspace", 40000); await w.sleep(1500);
  const after = [...k.cacheLeftovers(), ...k.workFolders(), ...k.suiteFolders()];
  if (after.length) throw new Error("relaunch left half-done files: " + JSON.stringify(after));
  k.ok("relaunched: no partial download, no staging or prepared folder, no Suite folder");

  await w.click("New chat"); await w.sleep(800); await w.type("Message", "/modules"); await w.click("Send");
  await w.waitText("Notes", 20000); await w.click("Add Notes"); await w.waitText("Yes, add it", 10000); await w.click("Yes, add it");
  await w.waitText("Turn off", 120000); k.ok("adding the Suite after the crash works");
  await w.assertWindowClean();
  console.log("PASS: after a kill mid-install, relaunch leaves no .part, staging or prepared folder, and Add then works");
} catch (e) { k.w = w; await k.fail(e, "dir-restart"); }
try { await resetDeveloperMode(w); } catch {}
k.server.kill(); w.close();
