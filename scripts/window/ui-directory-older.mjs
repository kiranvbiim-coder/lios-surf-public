// "Reinstall an older version": Notes 0.2.0 is added. The directory then lists 0.1.0 (a lower version than the app has seen).
// Without Developer mode that is refused in one sentence and no reinstall is offered; in Developer mode the card offers
// "Reinstall an older version…", asks first, and puts 0.1.0 back.
import { developerMode, start } from "./directory-kit.mjs";
const k = await start(process.argv.slice(2));
const { w } = k;
const reopen = async () => { await w.click("New chat"); await w.sleep(1200); await w.type("Message", "/modules"); await w.click("Send"); };
try {
  k.serveIndex("v2.json");
  await k.openSuites();
  await w.waitText("Notes", 20000);
  await w.click("Add Notes"); await w.waitText("Yes, add it", 10000); await w.click("Yes, add it");
  await w.waitText("Turn off", 120000); await w.closeSettings();
  k.ok("Notes 0.2.0 added");

  k.serveIndex("lower-version.json");
  await reopen();
  await w.waitText("That would put an older version over the one you have, so it was not done.", 20000);
  if (/Reinstall an older version/.test(await w.text())) throw new Error("outside Developer mode an older version is offered");
  k.ok("outside Developer mode: refused in one sentence, no reinstall offered");
  await w.assertWindowClean();

  await developerMode(w, true);
  await reopen();
  await w.waitText("Reinstall an older version…", 20000);
  k.ok("Developer mode: the card offers Reinstall an older version…");
  await w.click("Reinstall an older version"); await w.waitText("Yes, reinstall the older version", 5000);
  await k.shot("older-consent");
  await w.click("No, cancel"); await w.sleep(300);
  if (!/you have 0\.2\.0/.test(await w.text())) throw new Error("No, cancel changed the installed version");
  k.ok("No, cancel changes nothing");
  await w.click("Reinstall an older version"); await w.waitText("Yes, reinstall the older version", 5000);
  await w.click("Yes, reinstall the older version");
  await w.waitText("you have 0.1.0", 120000);
  await w.assertWindowClean(); k.ok("0.1.0 reinstalled after the question was answered Yes");
  console.log("PASS: an older version is refused in plain words normally, and reinstalled only in Developer mode after a confirmation");
} catch (e) { await k.fail(e, "dir-older"); }
await k.close();
