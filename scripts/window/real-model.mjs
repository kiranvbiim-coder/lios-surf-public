// J1 on a REAL model (plan 2.2, C.17): clean profile, install the finance zip, ask the bond question and a 10-year DCF in plain English,
// capture redacted transcript + screenshots, run the whole-window forbidden-text scan.
// usage (via scripts/window/real-model.sh): node real-model.mjs <HOME> <zip> <outdir> [--fixture]
import { mkdirSync, writeFileSync } from "node:fs";
import { connect } from "./client.mjs";
import { endpointFromEnv, configureEndpoint, redact, saveText, waitAnswer, hasSourceLine } from "./real-setup.mjs";

const [home, zip, out] = process.argv.slice(2);
const fixture = process.argv.includes("--fixture");
const signin = process.argv.includes("--signin");
const ep = fixture || signin ? null : endpointFromEnv();
const secrets = [ep?.key, home];
const raw = `${out}/raw`; mkdirSync(raw, { recursive: true });
const w = await connect(home);
const t0 = Date.now(), checks = [], note = (name, ok, detail = "") => { checks.push({ name, ok, detail: redact(detail, secrets).slice(0, 400) }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : " :: " + redact(detail, secrets).slice(0, 200)}`); };
const transcript = [];
const shot = async (name) => { try { await w.screenshot(`${raw}/${name}.png`); } catch (e) { note("screenshot " + name, false, e.message); } };
try {
  if (ep) await configureEndpoint(w, ep);
  if (signin) {
    // The person signs in themselves in the window that opens (the harness never sees or types any credential).
    await w.started();
    console.log("\n=== LOGIN NEEDED ===\nIn the LiOS-Surf window: click \"Choose which AI answers\", press \"Sign in\" next to your provider, finish in the browser that opens, then pick a model. Waiting up to 15 minutes...\n");
    const until = Date.now() + 15 * 60 * 1000;
    for (;;) {
      const text = await w.text();
      if (!/Choose a model|Choose which AI answers|sign in and choose a model/i.test(text)) break;
      if (Date.now() > until) throw new Error("no model was chosen within 15 minutes");
      await w.sleep(3000);
    }
    console.log("model chosen; continuing\n");
  }
  await w.started();
  await w.answerDialogs([zip]);
  await w.waitText("My workspace", 10000); await w.click("New chat"); await w.sleep(800);
  await w.type("Message", "/modules"); await w.click("Send");
  await w.waitText("Add a Suite from a zip file", 15000); await w.click("Add a Suite from a zip file");
  await w.waitText("Yes, install", 120000); await w.click("Yes, install");
  await w.waitText("Switch off", 120000); await w.closeSettings();
  note("Finance Suite installed from the zip", true);
  await w.click("New chat"); await w.sleep(1500);
  await w.waitText("Getting LiOS Finance ready", 3000).catch(() => {});

  const ask = async (label, prompt, check) => {
    await w.type("Message", prompt); await w.click("Send");
    const t = await waitAnswer(w); transcript.push(`### ${label}\nYou: ${prompt}\n\n${t}\n`);
    await shot(label);
    await check(t);
    return t;
  };
  await ask("j1-bond", "What is the price of a 10-year bond with a 5% coupon at a 5% yield?", (t) => {
    note("bond answer shows 100", /\b100(\.0+)?\b/.test(t), t);
    note("bond answer has a source and date line", hasSourceLine(t), t);
  });
  await ask("j1-dcf", "Value a company with a 10-year DCF: free cash flow of 100 growing 5% a year, 9% discount rate, 2% terminal growth. Tell me where the numbers come from.", (t) => {
    note("DCF answer has a number with thousands-scale value", /\b\d{1,3}(,\d{3})+(\.\d+)?\b|\b\d{4,}(\.\d+)?\b/.test(t), t);
    note("DCF answer has a source and date line", hasSourceLine(t), t);
  });
  try { await w.assertClean(await w.chatText()); note("conversation has no developer words", true); } catch (e) { note("conversation has no developer words", false, e.message); }
  try { await w.assertWindowClean(); note("whole window has no developer words", true); } catch (e) { note("whole window has no developer words", false, e.message); }
  await w.openStep("Worked out").then(async () => { await w.sleep(300); await shot("j1-step-open"); try { await w.assertClean(); note("no developer words with a step opened", true); } catch (e) { note("no developer words with a step opened", false, e.message); } }, () => note("a plain step line ('Worked out ...') was shown (the model chose the Suite)", false, "no step line; the model answered without using the Suite"));
} catch (e) { note("run completed", false, e.message); try { await shot("fail"); } catch {} }
saveText(`${out}/transcript.txt`, transcript.join("\n"), secrets);
const failed = checks.filter((c) => !c.ok).length;
const summary = `# Real-model run (J1)\n\n- Mode: ${fixture ? "fixture model (dry run, not a real model)" : "real model, endpoint host " + new URL(ep.url).host + ", model " + ep.id}\n- Date: ${new Date().toISOString()}\n- Seconds: ${((Date.now() - t0) / 1000).toFixed(0)}\n- Result: ${failed ? failed + " check(s) failed" : "all checks passed"}\n\n${checks.map((c) => `- ${c.ok ? "PASS" : "FAIL"}: ${c.name}${c.ok ? "" : " (" + c.detail.replace(/\n/g, " ") + ")"}`).join("\n")}\n\nRaw screenshots and the redacted transcript are in the git-ignored \`raw/\` and \`transcript.txt\` beside this file; copy a screenshot to docs/design/real-02 by hand after looking at it.\n`;
writeFileSync(`${out}/summary.md`, summary);
w.close(); console.log(`\nresults: ${out}`); process.exit(failed ? 1 : 0);
