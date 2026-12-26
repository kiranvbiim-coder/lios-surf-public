// Scenario 1.11: LiOS Finance, built on contract v2, installed from its compiled zip and used behind the gateway, in the real window
// with the scripted model. A person adds the Suite (a Developer mode step), turns Developer mode off, opens a new chat and asks the bond
// question. What is proven:
//   - the engine's tool list for Finance goes through the gateway (the written tool configuration names it, with the declared reads);
//   - the answer on screen carries the Suite's own words ("Worked out the bond price", "Price 100.00 % of face value"), not tool names;
//   - the gateway recorded exactly one read for the question (bond_price, ok, no change decision);
//   - the whole window passes the strict developer-words scan at every stage, including with the step opened.
// usage: scripts/window/run-locked.sh contract-v2.mjs <finance zip>      (zip: ~/Desktop/lios-finance/dist/lios-finance-<version>-<platform>.zip)
import { mkdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { connect } from "./client.mjs";
import { developerMode, resetDeveloperMode } from "./directory-kit.mjs";

const [home, zip] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const t0 = Date.now(), marks = [], mark = (what) => { marks.push([what, ((Date.now() - t0) / 1000).toFixed(1)]); console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${what}`); };
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const sh = (cmd) => { try { return execSync(cmd, { encoding: "utf8", maxBuffer: 1 << 26 }); } catch (e) { return e.stdout?.toString() ?? ""; } };
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const engineConfig = () => JSON.parse(sh(`find "${home}" -name .mcp.json -path '*config/agent*' -exec cat {} +`) || "{}");
const audit = () => sh(`find "${home}" -name gateway-audit.jsonl -path '*finance*' -exec cat {} +`).split("\n").filter(Boolean).map((l) => JSON.parse(l));
try {
  await w.started();
  await resetDeveloperMode(w);
  await w.answerDialogs([project, zip]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(800);
  await developerMode(w, true);
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Add a Suite from a zip file", 10000);
  await w.click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000); mark("install panel");
  await w.click("Yes, install");
  for (const t1 = Date.now(); ; await w.sleep(1000)) {
    const text = await w.text();
    if (/Switch off|Turn off/.test(text)) break;
    if (Date.now() - t1 > 600000) throw new Error("the Suite was not added within 10 minutes:\n" + text.slice(0, 500));
  }
  mark("Finance added and on");
  await w.closeSettings();
  await developerMode(w, false);
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("LiOS Finance", 20000); await w.sleep(500);
  const suites = await w.text();
  expect(!/zip file|from a folder/.test(suites), "the zip and folder buttons are shown with Developer mode off");
  await w.assertWindowStrict(); mark("Suites screen: whole window clean (strict)");
  await w.closeSettings();

  // The engine is given Finance only through the gateway, with the declared reads (every Finance tool reads).
  const servers = engineConfig().mcpServers ?? {};
  for (const [name, reads] of [["finance-calc", "bond_price"], ["finance-data", "sec_company"]]) {
    const entry = servers[name];
    expect(entry, `the engine has no server ${name}: ${JSON.stringify(Object.keys(servers))}`);
    const args = entry.args ?? [];
    expect(/gateway/.test(entry.command) && args.includes("--server"), `${name} is not started through the gateway: ${entry.command}`);
    const declared = (args[args.indexOf("--reads") + 1] ?? "").split(",");
    expect(declared.includes(reads), `${name}: '${reads}' is not among the declared reads: ${declared.join(",")}`);
    expect(declared.length === 21, `expected all 21 Finance tools declared as reads, got ${declared.length}`);
  }
  mark("engine config: both Finance servers sit behind the gateway with 21 declared reads");

  await w.click("New chat"); await w.sleep(1500);
  for (let i = 0; i < 120 && (await w.text()).includes("ready…"); i++) await w.sleep(500);
  await w.type("Message", "What is the price of a 10-year bond with a 5% coupon at a 5% yield?"); await w.click("Send");
  await w.waitText("Worked out the bond price", 240000); await w.waitText("is worth 100.00", 30000); await w.waitText("7.72 years", 30000); await w.waitText("Ask again", 30000); mark("answer on screen");
  expect(!(await w.text()).includes("not found"), "a red tool-not-found error is on screen");
  await w.assertWindowStrict(); mark("answer: whole window clean (strict)");
  expect(/Price\s*100\.00/.test(await w.text()) && /7\.72 years/.test(await w.text()), "the answer does not show the price 100.00 and the sensitivity 7.72 years");
  await w.openStep("Worked out the bond price");
  const opened = await w.text();
  expect(/Coupon rate pct\s*5/.test(opened) && /Years to maturity\s*10/.test(opened), "the opened step does not show what it was given:\n" + opened.slice(0, 900));
  expect(/Price\s*100\.00 % of face value/.test(opened), "the opened step does not show the Suite's headline row 'Price 100.00 % of face value' (the Suite's own tool declaration):\n" + opened.slice(0, 900));
  await w.assertWindowStrict(); mark("step opened: whole window clean (strict)");

  // What the gateway really let through: one read, nothing that needed a decision.
  const seen = audit().filter((e) => e.tool === "bond_price");
  expect(seen.length === 1 && seen[0].outcome === "ok" && !seen[0].decision, "the gateway audit for bond_price: " + JSON.stringify(seen));
  mark("gateway audit: bond_price ran once, ok, as a read");
  console.log("PASS: Finance on contract v2 installed from its compiled zip; both servers behind the gateway; the bond question answered with a price of 100.00 in the Suite's own words; whole window clean (strict) at every stage");
  console.log(JSON.stringify({ seconds: marks.at(-1)[1], marks }));
} catch (e) {
  console.log("FAIL:", e.message);
  try { await w.screenshot("/tmp/lios-contract-v2-fail.png"); console.log("kept /tmp/lios-contract-v2-fail.png"); } catch {}
  process.exitCode = 1;
}
try { await resetDeveloperMode(w); } catch {}
w.close();
