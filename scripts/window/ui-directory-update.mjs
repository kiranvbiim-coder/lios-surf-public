// Update and Remove: Notes 0.1.0 is added, a note is saved, the directory then offers 0.2.0 ("Update available"), Update saves a backup of
// the data first (and names where) and updates; Remove keeps the data by default; Remove with "delete my data" saves a backup first and
// names it in words. usage: scripts/registry/prove-directory.sh update
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { start, waitReady } from "./directory-kit.mjs";
const k = await start(process.argv.slice(2));
const { w, home } = k;
const noteFile = () => { const f = execSync(`find "${home}" -name notes.txt 2>/dev/null | head -1`).toString().trim(); return f && existsSync(f) ? f : null; };
const zipHas = (zip, name) => execSync(`unzip -l ${JSON.stringify(zip)}`).toString().includes(name);
const pathIn = (text, re) => { const m = re.exec(text); if (!m) throw new Error("no backup path in: " + text.slice(0, 400)); return m[1]; };
const reopen = async () => { await w.click("New chat"); await w.sleep(1200); await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Notes", 20000); };
try {
  await k.openSuites();
  await w.waitText("Notes", 20000);
  await w.click("Add Notes"); await w.waitText("Yes, add it", 10000); await w.click("Yes, add it");
  await w.waitText("Turn off", 120000); await w.closeSettings();
  await w.click("New chat"); await w.sleep(1500); await waitReady(w);
  await w.type("Message", "Add a note: buy milk"); await w.click("Send");
  await w.waitAsked(); await w.answer(true); await w.waitText("I added your note", 30000); await w.sleep(800);
  if (!noteFile()) throw new Error("the Suite saved no data");
  k.ok("Notes 0.1.0 added from the directory and a note saved (data exists)");

  k.serveIndex("v2.json");
  await reopen();
  await w.waitText("Update available: 0.2.0 (you have 0.1.0).", 20000);
  await k.shot("update-available");
  k.ok("the card says: Update available: 0.2.0 (you have 0.1.0).");
  await w.click("Update Notes"); await w.waitText("Notes is now 0.2.0", 120000);
  const done = await w.text();
  const backup = pathIn(done, /backup of your data was saved at (.+?\.zip)\./);
  if (!existsSync(backup) || !zipHas(backup, "notes.txt")) throw new Error("the backup named on screen is missing or holds no data: " + backup);
  if (!/you have 0\.2\.0/.test(done)) throw new Error("the card does not show 0.2.0 after the update");
  if (readFileSync(noteFile(), "utf8").trim() !== "buy milk") throw new Error("the data changed in the update");
  k.ok("Update: data backed up first (" + backup.split("/").slice(-2).join("/") + " holds notes.txt), updated to 0.2.0, data untouched");
  await w.assertWindowClean();

  // Remove, keep the data.
  await w.click("Remove…"); await w.waitText("Remove, keep my data", 5000);
  await k.shot("remove");
  const ask = await w.text();
  if (!/Remove Notes\?/.test(ask) || !/can be kept \(default\) or deleted too/.test(ask)) throw new Error("the remove question is not in words:\n" + ask.slice(0, 500));
  await w.click("Remove, keep my data"); await w.waitText("Removed Notes. Your data was kept.", 15000);
  if (k.suiteFolders().length) throw new Error("the Suite programs are still there: " + k.suiteFolders());
  if (!noteFile() || readFileSync(noteFile(), "utf8").trim() !== "buy milk") throw new Error("keeping the data lost it");
  k.ok("Remove, keep my data: programs gone, data still on disk, said in one sentence");

  // Add it back, then remove and delete the data.
  await w.waitText("Notes", 10000); await w.click("Add Notes"); await w.waitText("Yes, add it", 10000); await w.click("Yes, add it");
  await w.waitText("Turn off", 120000);
  if (readFileSync(noteFile(), "utf8").trim() !== "buy milk") throw new Error("the data was not there after adding the Suite back");
  await w.click("Remove…"); await w.waitText("Remove and delete my data", 5000);
  await w.click("Remove and delete my data"); await w.waitText("A backup of your data was saved first, at", 15000);
  const gone = await w.text();
  const saved = pathIn(gone, /saved first, at (.+?\.zip)\./);
  if (!existsSync(saved) || !zipHas(saved, "notes.txt")) throw new Error("the backup named on screen is missing or empty: " + saved);
  if (noteFile()) throw new Error("the data was not deleted");
  k.ok("Remove and delete: backup saved first at " + saved.split("/").slice(-2).join("/") + " (holds notes.txt), data deleted, path said in words");
  await k.shot("removed");
  await w.assertWindowClean(); k.ok("window clean");
  console.log("PASS: update (Update available, data backed up, updated), remove keeping data, remove deleting data with a named backup");
} catch (e) { await k.fail(e, "dir-update"); }
await k.close();
