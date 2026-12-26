// Too little room: before anything is downloaded the person reads how many GB are needed and how many are free, and cannot add.
// The app is started with LIOS_TEST_FREE_BYTES (a test hook compiled into developer builds only).
import { start } from "./directory-kit.mjs";
const k = await start(process.argv.slice(2));
const { w } = k;
try {
  await k.openSuites();
  await w.waitText("Notes", 20000);
  await w.waitText("This needs about", 10000);
  const t = await w.text();
  const m = /This needs about (\d+\.\d) GB free and you have (\d+\.\d) GB\./.exec(t);
  if (!m) throw new Error("no plain disk sentence naming GB needed and free:\n" + t.slice(0, 500));
  if (!(Number(m[1]) > Number(m[2]))) throw new Error("the sentence does not show that there is not enough: " + m[0]);
  k.ok("the sentence names the GB needed and the GB free: " + m[0]);
  const add = await w.debugEval("const b=document.querySelector('button[aria-label=\"Add Notes\"]');return b?b.disabled:null"); // read only: is the button greyed out
  if (add !== true) throw new Error("the Add button is not disabled with too little room (" + add + ")");
  k.ok("Add is greyed out, with the sentence beside it");
  await k.shot("lowdisk");
  if (k.requests().some((l) => l.includes(".zip"))) throw new Error("something was downloaded despite too little room");
  if (k.cacheLeftovers().length || k.suiteFolders().length) throw new Error("files were written despite too little room");
  k.ok("nothing downloaded, nothing written");
  await w.assertWindowClean(); k.ok("window clean");
  console.log("PASS: with too little disk the person is told the GB needed and free, and nothing is downloaded");
} catch (e) { await k.fail(e, "dir-lowdisk"); }
await k.close();
