// A list past its end date and a replayed older list are each refused in one plain sentence; a good list afterwards works again.
import { start } from "./directory-kit.mjs";
const k = await start(process.argv.slice(2));
const { w } = k;
try {
  await k.openSuites();
  await w.waitText("Notes", 20000); k.ok("a good list shows the Notes card (serial 1000 now remembered)");
  const tryAgain = async (sentence) => { await w.click("Try again"); await w.waitText(sentence, 15000); };
  k.serveIndex("expired.json");
  await w.closeSettings(); await w.click("New chat"); await w.sleep(1200); await w.type("Message", "/modules"); await w.click("Send");
  await w.waitText("This Suite list is out of date, so it was not used.", 20000);
  await k.shot("expired");
  k.ok("expired list: 'This Suite list is out of date, so it was not used. Check your internet connection and try again.'");
  k.serveIndex("older-serial.json");
  await tryAgain("This Suite list is older than one this app has already seen, so it was not used.");
  k.ok("older serial: 'This Suite list is older than one this app has already seen, so it was not used.'");
  const t = await w.windowText();
  if (/serial|1000|signature|json|index/i.test(t)) throw new Error("the refusal shows technical words:\n" + t.slice(0, 400));
  await w.assertWindowClean(); k.ok("window clean");
  if (k.cacheLeftovers().length || k.suiteFolders().length) throw new Error("something was downloaded or installed from a refused list");
  k.serveIndex(null);
  await tryAgain("Included"); k.ok("the good list works again");
  console.log("PASS: an expired list and an older serial are refused in plain sentences, nothing is installed, and a good list works again");
} catch (e) { await k.fail(e, "dir-refusals"); }
await k.close();
