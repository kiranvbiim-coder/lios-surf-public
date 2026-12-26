// A connection cut part-way: the download carries on from where it stopped (a Range request, not a restart) and Add completes.
// The registry hash-checks the finished bytes against the signed index, so "Add completes" means the bytes are identical.
import { start } from "./directory-kit.mjs";
const k = await start(process.argv.slice(2), { serve: ["--cut-after", "1500000"] });
const { w } = k;
try {
  await k.openSuites();
  await w.waitText("Notes", 20000);
  await w.click("Add Notes"); await w.waitText("Yes, add it", 10000); await w.click("Yes, add it");
  await w.waitText("Couldn't reach the Suite directory", 60000); k.ok("the cut shows one plain sentence and Try again");
  await k.shot("cut");
  if (!k.cacheLeftovers().some((n) => n.endsWith(".part"))) throw new Error("the partial download was not kept for the resume");
  await w.click("Try again");
  await w.waitText("Turn off", 120000); k.ok("Try again completed the Add");
  const r = k.requests().filter((l) => l.includes("notes-0.1.0"));
  const ranges = r.filter((l) => /bytes=\d+-/.test(l));
  console.log(r.join("\n"));
  if (!ranges.length) throw new Error("no Range request: the download restarted instead of resuming");
  const from = Number(/bytes=(\d+)-/.exec(ranges[0])[1]);
  if (!(from > 0 && from <= 1500000)) throw new Error("resumed from an odd place: " + from);
  k.ok(`resumed from byte ${from} with a Range request (not from the start)`);
  if (k.cacheLeftovers().length) throw new Error("files left in the cache: " + JSON.stringify(k.cacheLeftovers()));
  k.ok("no partial or finished download left in the cache");
  await w.assertWindowClean(); k.ok("window clean");
  console.log("PASS: a cut connection resumed from where it stopped, the bytes matched the signed index, and Add completed");
} catch (e) { await k.fail(e, "dir-resume"); }
await k.close();
