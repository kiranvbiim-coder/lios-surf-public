// One-click sign-in, end to end, in the real window with the REAL engine against a stand-in for the ChatGPT service.
// Run it through scripts/window/ui-signin-flow.sh (it starts the stand-in and wraps the engine).
// A person's whole part in the normal path is ONE click on "Sign in"; the approval in the browser is played by a plain
// HTTP GET to the address the browser would return to. Nothing is typed or pasted except in the paste-fallback part (F).
//   A one click, approve, connected, model chosen, window updates by itself, zero input    B a model the person chose stays
//   C a refused code shows plain words and Try again works    D double click opens one listener; Cancel leaves none
//   E a busy port falls back to the device sign-in    F the paste link works and is the only place anything is typed
import http from "node:http";
import net from "node:net";
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { connect } from "./client.mjs";

const [home] = process.argv.slice(2);
const theme = process.env.THEME || "light";
const shots = process.env.SHOTS;
const EMAIL = "test.person@example.test";
const data = join(home, "Library/Application Support/com.examplecompany.lios-surf");
const w = await connect(home);
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const expect = (c, m) => { if (!c) throw new Error(m); };
const typed = []; // everything the scenario types: only part F may add to it
const SIGNIN_WORDS = "Finish signing in in your browser. This window will update by itself.";

const clickCard = (id) => w.debugEval(`const b=[...document.querySelectorAll('[data-testid="card-${id}"] button')].at(-1);if(!b)throw new Error('no card ${id}');b.click();return b.innerText`);
const listeners = () => { try { return [...new Set(execSync("lsof -nP -iTCP:1455 -sTCP:LISTEN -t", { encoding: "utf8" }).split(/\s+/).filter(Boolean))]; } catch { return []; } };
const urlFile = join(data, "signin-url.txt");
const pathFile = join(data, "signin-path.txt");
const outcome = () => Object.fromEntries(readFileSync(pathFile, "utf8").trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)));
async function browserUrl(after) {
  for (let i = 0; i < 100; i++) { if (existsSync(urlFile) && statSync(urlFile).mtimeMs >= after) return readFileSync(urlFile, "utf8"); await w.sleep(200); }
  throw new Error("the browser was never asked to open the sign-in page");
}
/** What the browser does after the person approves: it goes to the address the page named, with the code. */
function approve(authUrl, code = "fakegood") {
  const state = new URL(authUrl).searchParams.get("state");
  return new Promise((res, rej) => http.get(`http://localhost:1455/auth/callback?code=${code}&state=${state}`, (r) => { r.resume(); r.on("end", () => res(r.statusCode)); }).on("error", rej));
}
async function begin() {
  // The line saying who is connected stays until dismissed: clear it so the next wait sees only the new one.
  await w.debugEval(`const b=document.querySelector('[data-testid=connected-note] button');if(b)b.click();return 1`);
  const t0 = Date.now() - 50; rmSync(urlFile, { force: true }); return t0;
}
async function connected(expectModel) {
  await w.waitText(`Connected as ${EMAIL}`, 40000);
  const t = await w.text();
  expect(!t.includes("AI and model"), "the page of the accounts did not close by itself");
  expect(!t.includes("No model chosen yet"), "'No model chosen yet' is still shown");
  expect(!t.includes("Choose which AI answers"), "a choice of the AI is still asked for");
  expect(!t.includes("A browser window should open"), "the old waiting line is shown");
  expect(!/Paste the authorization code/.test(t), "the engine's paste box is shown");
  if (expectModel) { const [model] = await w.chatMenu(); expect(model.includes(expectModel), `the chosen model is not ${expectModel}: ${model}`); }
  const composer = await w.debugEval(`const el=[...document.querySelectorAll('textarea,[contenteditable=true]')].find(e=>e.offsetParent!==null);return !!el&&!el.disabled`);
  expect(composer, "the message box is not ready");
}

try {
  await w.started();
  expect(!(await w.text()).includes("Sign in"), "a Sign in button before anything was opened");
  await w.click("Choose a model"); await w.sleep(800);
  await w.waitText("Sign in with ChatGPT", 90000);
  expect(await w.debugEval(`return !!document.querySelector('[data-testid="card-anthropic"]')`), "no Claude card");
  const first = await w.text();
  expect(!/headless|device\)|1-year/i.test(first), "a duplicate (headless / device / long-lived) provider is listed outside Developer mode");
  expect(!/A browser window should open|Paste the authorization code/.test(first), "old sign-in words are shown");

  // ---------------------------------------------------------------- A: one click
  let t0 = await begin();
  await clickCard("openai-codex");
  await w.waitText(SIGNIN_WORDS, 20000);
  await w.waitText("Trouble? Paste the code instead", 10000);
  let t = await w.text();
  expect(!/Paste the authorization code|Paste the code or the whole address|No model chosen yet/.test(t), `a paste box or stale words show first: ${t.slice(-300)}`);
  expect(!(await w.windowText()).includes("A browser window should open"), "the old waiting line is shown");
  await w.assertWindowStrict();
  if (shots) await w.screenshot(`${shots}/real-20-signin-waiting-${theme}.png`);
  const url = await browserUrl(t0);
  expect(new URL(url).hostname === "auth.openai.com", `the page opened is not the sign-in page: ${new URL(url).hostname}`);
  expect(listeners().length === 1, `expected one listener on the return address, found ${listeners().length}`);
  expect((await approve(url)) === 200, "the return address did not accept the approval");
  await connected("GPT-6.3 Astra");
  expect(outcome().path === "loopback" && Number(outcome().seconds) < 30 && outcome().model === "GPT-6.3 Astra", `signin-path.txt says ${JSON.stringify(outcome())}`);
  await w.assertWindowStrict();
  if (shots) await w.screenshot(`${shots}/real-20-signin-connected-${theme}.png`);
  expect(typed.length === 0, "something was typed in the normal path");
  await w.sleep(1500);
  expect(listeners().length === 0, "a listener is left behind after connecting");
  console.log(`PASS A one click: connected as ${EMAIL}, GPT-6.3 Astra chosen, window updated by itself, zero typed (${theme})`);

  // ---------------------------------------------------------------- the page AI and model: Disconnect, model
  await w.settings("ai"); await w.waitText("Disconnect", 10000);
  t = await w.text();
  expect(t.includes("ChatGPT") && t.includes("in use now"), "the account in use is not marked");
  expect(await w.debugEval(`return document.querySelector('[data-testid="card-openai-codex"]').innerText.includes('Disconnect')`), "the ChatGPT card has no Disconnect");
  await w.assertWindowStrict();
  if (shots) await w.screenshot(`${shots}/real-20-signin-account-${theme}.png`);

  // ---------------------------------------------------------------- B: a model the person chose stays
  await w.click("Models"); await w.waitText("Main model", 10000);
  await w.choose("Main model", "GPT-6.2 Sol");
  await w.sleep(800); await w.click("Accounts"); await w.waitText("Disconnect", 10000);
  await w.sleep(800);
  await clickCard("openai-codex"); await w.waitText("Sign in", 15000); await w.sleep(500);
  t0 = await begin(); await clickCard("openai-codex"); await w.waitText(SIGNIN_WORDS, 20000);
  await approve(await browserUrl(t0));
  await connected("GPT-6.2 Sol");
  console.log("PASS B a model the person chose is kept by a later sign-in");

  // ---------------------------------------------------------------- C: a refused code, then Try again
  await w.settings("ai"); await w.waitText("Disconnect", 10000);
  await clickCard("openai-codex"); await w.waitText("Sign in", 15000); await w.sleep(500);
  t0 = await begin(); await clickCard("openai-codex"); await w.waitText(SIGNIN_WORDS, 20000);
  await approve(await browserUrl(t0), "badcode");
  await w.waitText("could not be finished", 30000);
  t = await w.text();
  expect(t.includes("Try again"), "no Try again after a failed sign-in");
  expect(!/invalid_grant|refused|OAuth|token/i.test(t), `engine words after a failed sign-in: ${t.slice(-300)}`);
  await w.assertWindowStrict();
  if (shots) await w.screenshot(`${shots}/real-20-signin-failed-${theme}.png`);
  t0 = await begin(); await w.click("Try again"); await w.waitText(SIGNIN_WORDS, 20000);
  await approve(await browserUrl(t0));
  await connected();
  console.log("PASS C a refused code shows plain words; Try again signs in");

  // ---------------------------------------------------------------- D: double click, then Cancel
  await w.settings("ai"); await w.waitText("Disconnect", 10000);
  await clickCard("openai-codex"); await w.waitText("Sign in", 15000); await w.sleep(500);
  t0 = await begin();
  await w.debugEval(`const b=[...document.querySelectorAll('[data-testid="card-openai-codex"] button')].at(-1);b.click();b.click();return 1`);
  await w.waitText(SIGNIN_WORDS, 20000); await w.sleep(1200);
  expect(listeners().length === 1, `a double click left ${listeners().length} listeners`);
  await browserUrl(t0);
  await w.click("Cancel"); await w.waitText("Sign-in cancelled", 15000); await w.sleep(2500);
  expect(listeners().length === 0, "Cancel left a listener open on this computer");
  console.log("PASS D a double click opens one listener; Cancel closes it and leaves nothing waiting");

  // ---------------------------------------------------------------- E: the return port is busy
  const busy = [];
  for (const port of [1455, 1457]) for (const host of ["127.0.0.1", "::1"]) { const s = net.createServer(); await new Promise((r) => s.once("error", r).listen(port, host, r)); busy.push(s); }
  t0 = await begin(); await clickCard("openai-codex");
  await w.waitText("ABCD-1234", 30000);
  expect(!/in use|port/i.test(await w.text()), "port words are shown while falling back to the device sign-in");
  expect(new URL(await browserUrl(t0)).pathname.includes("device"), "the device page was not opened");
  await connected();
  expect(outcome().path === "device", `signin-path.txt says ${JSON.stringify(outcome())}`);
  busy.forEach((s) => s.close());
  console.log("PASS E a busy return port falls back to the device sign-in by itself");

  // ---------------------------------------------------------------- F: the paste fallback (the only typing)
  await w.settings("ai"); await w.waitText("Disconnect", 10000);
  await clickCard("openai-codex"); await w.waitText("Sign in", 15000); await w.sleep(500);
  t0 = await begin(); await clickCard("openai-codex"); await w.waitText("Trouble? Paste the code instead", 20000);
  const authUrl = await browserUrl(t0);
  await w.click("Trouble? Paste the code instead"); await w.waitText("Continue", 10000);
  await w.assertWindowStrict();
  const full = `http://localhost:1455/auth/callback?code=fakegood&state=${new URL(authUrl).searchParams.get("state")}`;
  typed.push(full); await w.type("Paste the code", full); await w.click("Continue");
  await connected();
  expect(outcome().path === "paste", `signin-path.txt says ${JSON.stringify(outcome())}`);
  await w.sleep(2000);
  expect(listeners().length === 0, "the listener stayed open after pasting");
  console.log("PASS F the paste link works and leaves no listener");

  // ---------------------------------------------------------------- the account name stays out of what the app writes
  const hits = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (e.size === undefined || statSync(p).size < 50e6) { try { if (readFileSync(p).includes(EMAIL)) hits.push(p.slice(data.length + 1)); } catch {} } } };
  walk(data);
  const outside = hits.filter((p) => !/^profile\/config\/agent\/agent\.db/.test(p));
  console.log(`account name found in: ${hits.join(", ") || "nothing"}`);
  expect(outside.length === 0, `the account name is written outside the engine's own sign-in store: ${outside.join(", ")}`);
  console.log(`PASS account name only in the engine's own credential store (${theme})`);
} catch (e) { console.error("FAIL", e.message); process.exitCode = 1; }
process.exit(process.exitCode ?? 0);
