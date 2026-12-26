// The directory address and trust path are set in the window (Developer mode), saved in the profile, and still there after the app is
// closed and opened again. The app is started with NO LIOS_REGISTRY_* variables. (That a shipping build ignores the trust path is
// proven by the lios-registry test settings.rs; a shipping build has no test bridge to drive.)
import { crash, developerMode, relaunch, start, resetDeveloperMode } from "./directory-kit.mjs";
import { join } from "node:path";
const k = await start(process.argv.slice(2));
let w = k.w;
const reopen = async () => { await w.click("New chat"); await w.sleep(1200); await w.type("Message", "/modules"); await w.click("Send"); };
try {
  await k.openSuites();
  await w.waitText("No Suite directory is set up yet.", 20000); k.ok("fresh profile, no variables: 'No Suite directory is set up yet.'");
  if (/Directory address/.test(await w.windowText())) throw new Error("the directory settings are visible outside Developer mode");
  k.ok("no directory settings outside Developer mode");
  await w.closeSettings();
  await developerMode(w, true);
  await reopen(); await w.waitText("Directory address", 20000);
  await k.shot("settings");
  await w.type("Directory address", `http://127.0.0.1:${process.argv[4] || "8765"}/`); await w.click("Save directory settings");
  await w.waitText("This Suite list isn't from Limuria, so it was not used.", 20000);
  k.ok("address alone: the list is refused as not from Limuria (no key trusted yet)");
  await w.type("Trust file", join(k.registry, "trust.txt")); await w.click("Save directory settings");
  await w.waitText("Notes", 20000); k.ok("address and trust file saved: the Notes card appears");
  if (!/keys in this file are trusted/.test(await w.text())) throw new Error("the trust sentence is missing");
  await w.type("Directory address", "http://suites.example/"); await w.click("Save directory settings");
  await w.waitText("must start with https://", 5000); k.ok("an insecure address is refused in one sentence before saving");
  await w.type("Directory address", `http://127.0.0.1:${process.argv[4] || "8765"}/`); await w.click("Save directory settings"); await w.waitText("Notes", 20000);

  crash(); w.close(); await new Promise((r) => setTimeout(r, 1500));
  w = await relaunch(k.home); await w.waitText("My workspace", 40000);
  await reopen(); await w.waitText("Notes", 30000);
  if (!(await w.windowText()).includes("Directory address")) throw new Error("developer mode was not remembered");
  k.ok("after the app was closed and opened again the directory is still set (saved in the profile)");
  await w.assertWindowClean(); k.ok("window clean");
  console.log("PASS: the directory address and trust file are set in the window, saved in the profile, and survive a restart");
} catch (e) { k.w = w; await k.fail(e, "dir-settings"); }
try { await resetDeveloperMode(w); } catch {}
k.server.kill(); w.close();
