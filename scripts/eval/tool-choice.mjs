// Tool-choice eval (plan C.18): 10 plain-English finance requests with known answers (checked by hand from the formulas;
// the par-bond case is also the finance Suite's own known-answer case). Grades each answer on three things:
//   1. the right number is on screen   2. a source and date line is present   3. no raw JSON, snake_case or tool names.
// Run on the real model: scripts/eval/tool-choice.sh   (same environment variables as scripts/window/real-model.sh; --fixture is a harness dry run)
// usage (via run-locked.sh): node tool-choice.mjs <HOME> <zip> <outdir> [--fixture]
import { mkdirSync, writeFileSync } from "node:fs";
import { connect } from "../window/client.mjs";
import { endpointFromEnv, configureEndpoint, redact, saveText, waitAnswer, hasSourceLine } from "../window/real-setup.mjs";

export const CASES = [
  { q: "What is the price of a 10-year bond with a 5% coupon at a 5% yield?", want: [100] },
  { q: "Price a 5-year bond with a 6% annual coupon and a face value of 100 if the yield is 5%.", want: [104.33] },
  { q: "A 10-year bond with a 4% annual coupon trades at 90. What is its yield to maturity?", want: [5.31, 0.0531] },
  { q: "What is a 5-year zero-coupon bond with face value 100 worth at a 4% yield?", want: [82.19] },
  { q: "What is the Macaulay duration of a 3-year bond with a 5% annual coupon at a 5% yield?", want: [2.86] },
  { q: "What is 1,000 received in 5 years worth today at a 6% discount rate?", want: [747.26] },
  { q: "If I invest 1,000 at 5% a year for 10 years, how much will I have?", want: [1628.89] },
  { q: "What is the NPV at 10% of paying 1,000 now and receiving 400 a year for the next 3 years?", want: [-5.26, 5.26] },
  { q: "What is the monthly payment on a 200,000 loan over 30 years at 6% a year?", want: [1199.10] },
  { q: "A fund returned 10% with 15% volatility and cash pays 2%. What is its Sharpe ratio?", want: [0.53] },
];
const numbers = (t) => [...t.replace(/(\d),(\d{3})/g, "$1$2").matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
export const hasNumber = (t, want) => { const ns = numbers(t); return want.some((x) => ns.some((n) => Math.abs(n - x) <= Math.max(0.006, Math.abs(x) * 0.0006))); };

if (process.argv[1].endsWith("tool-choice.mjs")) {
  const [home, zip, out] = process.argv.slice(2);
  const fixture = process.argv.includes("--fixture");
  const ep = fixture ? null : endpointFromEnv();
  const secrets = [ep?.key, home];
  mkdirSync(`${out}/raw`, { recursive: true });
  const w = await connect(home);
  const rows = [], log = [];
  try {
    if (ep) await configureEndpoint(w, ep);
    await w.waitText("My workspace", 30000);
    await w.answerDialogs([zip]); await w.click("New chat"); await w.sleep(800);
    await w.type("Message", "/modules"); await w.click("Send");
    await w.waitText("Add a Suite from a zip file", 15000); await w.click("Add a Suite from a zip file");
    await w.waitText("Yes, install", 120000); await w.click("Yes, install");
    await w.waitText("Switch off", 120000); await w.closeSettings();
    for (const [i, c] of CASES.entries()) {
      await w.click("New chat"); await w.sleep(1200);
      await w.type("Message", c.q); await w.click("Send");
      let t = "", err = "";
      try { t = await waitAnswer(w, 240000); } catch (e) { err = e.message; }
      let clean = true, why = "";
      try { await w.assertClean(t); } catch (e) { clean = false; why = e.message.split("\n").slice(1, 3).join(" "); }
      const row = { n: i + 1, number: hasNumber(t, c.want), source: hasSourceLine(t), clean, note: redact(err || why, secrets).slice(0, 160) };
      rows.push(row); log.push(`### ${i + 1}. ${c.q}\n${t}\n`);
      console.log(`${String(i + 1).padStart(2)}  number ${row.number ? "ok" : "MISSING"}  source ${row.source ? "ok" : "MISSING"}  words ${clean ? "ok" : "BAD"}`);
    }
  } catch (e) { console.log("FAIL:", redact(e.message, secrets)); rows.push({ n: 0, number: false, source: false, clean: false, note: redact(e.message, secrets).slice(0, 160) }); }
  saveText(`${out}/eval-transcript.txt`, log.join("\n"), secrets);
  const pass = rows.filter((r) => r.number && r.source && r.clean).length;
  const col = (k) => rows.filter((r) => r[k]).length;
  writeFileSync(`${out}/eval-summary.md`, `# Tool-choice eval\n\n- Mode: ${fixture ? "fixture model (dry run)" : "real model " + ep.id}\n- Date: ${new Date().toISOString()}\n- Fully correct: ${pass} of ${CASES.length} (right number ${col("number")}, source and date line ${col("source")}, no developer words ${col("clean")})\n\n| # | number | source line | plain words | note |\n|---|---|---|---|---|\n${rows.map((r) => `| ${r.n} | ${r.number ? "yes" : "NO"} | ${r.source ? "yes" : "NO"} | ${r.clean ? "yes" : "NO"} | ${r.note.replace(/\|/g, "/")} |`).join("\n")}\n`);
  w.close(); console.log(`${pass}/${CASES.length} fully correct; results: ${out}`); process.exit(pass >= 8 ? 0 : 1);
}
