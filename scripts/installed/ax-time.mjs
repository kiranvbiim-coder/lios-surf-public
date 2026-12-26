// Times the accessibility reads on a running program: node scripts/installed/ax-time.mjs <pid>   (needs a window with a web page, i.e. LiOS-Surf)
import { connect } from "./ax.mjs";
const a = connect(Number(process.argv[2]));
for (const [n, f] of [["text (first: includes building the tool once)", () => a.text()], ["text", () => a.text()], ["dump", () => a.dump()], ["state", () => a.state()]]) {
  const t0 = Date.now(); const r = f(); console.log(`${n}: ${Date.now() - t0} ms, ${r.split("\n").length} lines`);
}
