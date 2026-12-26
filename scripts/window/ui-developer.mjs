// Developer mode in the real window (scripted model), for THEME=light|dark.
//  1. Settings > Help > Advanced is folded away; "Developer mode" is not on the screen until Advanced is opened. Strict whole-window scan
//     clean with it folded and with it open.
//  2. Off: typing "/" lists the app's own commands and the engine's, which are for everyone; the host does not refuse them.
//  3. On (the person ticks it): the message box changes its look, the engine's commands stay listed.
//  4. An administrator's SIGNED policy `developerMode: forbidden` (signed with a throwaway key the app is told to trust through
//     LIOS_DEV_TRUST_KEYS): the switch is absent and the mode is off even with "on" left in the browser storage; an unsigned file
//     saying "allowed" changes nothing; a signed file whose text was edited afterwards is treated as forbidden too; an unsigned
//     file saying "forbidden" removes the switch (and does not blame an administrator); with no files the switch is back.
// usage: THEME=dark LIOS_DEV_TRUST_KEYS=test-policy=ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c scripts/window/run-locked.sh ui-developer.mjs
//   (the key is the public half of the seed 0x07 x 32 used below; it only works in a debug build, never in a shipped one)
import { createPrivateKey, sign } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "./client.mjs";

const [home] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const expect = (c, m) => { if (!c) throw new Error(m); };
const shot = async (n) => { if (process.env.SHOTS) await w.screenshot(`${process.env.SHOTS}/real-41-${n}-${theme}.png`); };
const invoke = (cmd, args = {}) => w.debugEval(`try{return {ok:await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, {run:window.__liosRun, ...${JSON.stringify(args)}})}}catch(e){return {err:String(e)}}`);
const data = `${home}/Library/Application Support/com.examplecompany.lios-surf/profile`;
mkdirSync(data, { recursive: true });
expect(process.env.LIOS_DEV_TRUST_KEYS?.startsWith("test-policy="), "start this scenario with LIOS_DEV_TRUST_KEYS=test-policy=<public key> (see the usage line)");
const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, 7)]), format: "der", type: "pkcs8" });
const signed = (fields) => { const payload = JSON.stringify({ product: "lios-pi-chat-policy", ...fields }); return JSON.stringify({ payload, keyId: "test-policy", signature: sign(null, Buffer.from(payload), privateKey).toString("hex") }); };
const SIGNED = `${data}/policy.signed.json`, UNSIGNED = `${data}/policy.json`;

const openSettings = async () => { await w.settings("help"); await w.waitText("Make a support file", 10000); };
/** With the mode on, the first line of all settings says so and switches it off. */
const openAll = async () => { await w.settings("all"); await w.waitText("Developer mode is on", 10000); };
const slashList = async () => {
  await w.debugEval("const t=document.querySelector('textarea[aria-label=Message]');t.focus();return 1");
  await w.type("Message", "/");
  await w.sleep(700);
  const names = await w.debugEval("return [...document.querySelectorAll('ul.commands li code')].map(e=>e.innerText.replace(/^\\//,''))");
  await w.type("Message", "");
  await w.sleep(200);
  return names;
};
const reload = async () => {
  await w.debugEval("setTimeout(()=>location.reload(),50);return 1");
  await w.sleep(4000);
  await w.started();
  if (!(await w.debugEval("return !!document.querySelector('textarea[aria-label=Message]')"))) { await w.click("New chat"); await w.sleep(1500); }
  for (let i = 0; i < 60 && (await w.text()).includes("ready…"); i++) await w.sleep(500);
  await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
};
const placeholder = () => w.debugEval("return document.querySelector('textarea[aria-label=Message]')?.placeholder??null");
const storedOn = (on) => w.debugEval(`localStorage.setItem(window.__liosDevStorageKey,'${on ? 1 : 0}');window.dispatchEvent(new Event('lios-dev'));return 1`);
const developerWords = async () => /Developer mode/.test(await w.text());

try {
  await w.started();
  await w.answerDialogs([project]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(1500);
  for (let i = 0; i < 60 && (await w.text()).includes("ready…"); i++) await w.sleep(500);
  await storedOn(false);

  // 1. Folded.
  await openSettings();
  expect(!(await developerWords()), "Developer mode is on the Settings screen before Advanced is opened:\n" + (await w.text()).split("\n").filter((l) => /Developer mode/.test(l)).join("\n"));
  expect(await w.debugEval("return document.querySelector('[data-testid=advanced] .k-fold-head')?.getAttribute('aria-expanded')==='false'"), "Advanced is not a folded section");
  await w.assertWindowStrict(); console.log("Settings: Advanced is folded, no Developer mode words, strict scan clean");
  await shot("advanced-folded");
  await w.click("Advanced"); await w.sleep(400);
  await w.waitText("Developer mode", 5000);
  await w.assertWindowStrict(); console.log("Settings: Advanced opened shows the switch, strict scan clean");
  await shot("advanced-open");
  await w.closeSettings();

  // 2. Off.
  const offNames = await slashList();
  console.log(`Developer mode off: ${offNames.length} commands listed`);
  expect(offNames.includes("settings") && offNames.includes("compact"), "the app's own commands and the engine's are not both listed: " + offNames);
  const placeholderOff = await placeholder();
  const offShell = await invoke("engine_command", { name: "bash", params: { command: "echo hello" } });
  expect(!/Developer mode/.test(offShell.err ?? ""), "a command is refused although commands are for everyone: " + offShell.err);

  // 3. On: the same commands, another look of the message box.
  await openSettings(); await w.click("Advanced"); await w.sleep(300);
  await w.click("Developer mode"); await w.sleep(500);
  await w.closeSettings();
  const onNames = await slashList();
  expect(offNames.every((n) => onNames.includes(n)), "Developer mode takes commands away: " + offNames.filter((n) => !onNames.includes(n)));
  expect((await placeholder()) !== placeholderOff, "the message box looks the same with Developer mode on");
  await shot("developer-on");
  await openAll(); await w.click("Developer mode is on"); await w.sleep(500); await w.closeSettings();

  // 4. The administrator's lock.
  await storedOn(true);                                   // "on" left in the browser storage
  writeFileSync(UNSIGNED, JSON.stringify({ developerMode: "allowed" }));
  writeFileSync(SIGNED, signed({ developerMode: "forbidden" }));
  await reload();
  expect(await w.debugEval("return localStorage.getItem(window.__liosDevStorageKey)") === "1", "the stored 'on' was not left in place for the test");
  await openSettings();
  expect(!(await developerWords()) && !/Advanced/.test(await w.text()), "a signed lock left the switch on screen:\n" + (await w.text()).slice(0, 800));
  await w.assertWindowStrict(); console.log("locked (signed): no Advanced section, no switch, strict scan clean, even with an unsigned 'allowed' beside it and 'on' stored");
  await shot("locked");
  await w.closeSettings();
  const lockedNames = await slashList();
  expect(offNames.every((n) => lockedNames.includes(n)), "a lock takes ordinary commands away: " + offNames.filter((n) => !lockedNames.includes(n)));
  expect((await placeholder()) === placeholderOff, "the message box still looks like Developer mode under a lock");
  const asked = await invoke("set_developer_mode", { on: true });
  expect(asked.ok === false, "the host switched Developer mode on under a lock: " + JSON.stringify(asked));
  // A lock forbids what goes past the AI's questions: shell and Python lines (both go as `bash`), by name and from the box. Ordinary commands stay.
  const lockShell = await invoke("engine_command", { name: "bash", params: { command: "echo hello" } });
  expect(lockShell.err !== undefined, "the host ran a shell line under a lock: " + JSON.stringify(lockShell));
  for (const typed of ["!echo locked-shell", "$print('locked-python')"]) {
    const blocks = () => w.debugEval("return [...document.querySelectorAll('[data-testid=shell-block]')].map(e=>e.dataset.state)"), before = (await blocks()).length;
    await w.type("Message", typed); await w.sleep(300);
    await w.debugEval("document.querySelector('textarea[aria-label=Message]').form.requestSubmit();return 1"); await w.sleep(2500);
    const after = (await blocks()).slice(before);
    expect(after.every((state) => state === "failed"), `under a lock the box ran ${typed}: ${after}`);
    await w.type("Message", "");
  }
  console.log("locked: ordinary commands stay, the host refuses to switch it on and refuses shell and Python lines");

  // A signed file edited afterwards does not verify: the strictest policy, not a loophole.
  writeFileSync(SIGNED, signed({ developerMode: "forbidden" }).replace("forbidden", "allowed"));
  await reload(); await openSettings();
  expect(!(await developerWords()), "an edited signed file turned Developer mode back on");
  await w.closeSettings();
  console.log("an edited signed policy: the switch stays away");

  // Only the person's own file forbids: the switch goes, nobody is blamed.
  rmSync(SIGNED); writeFileSync(UNSIGNED, JSON.stringify({ developerMode: "forbidden" }));
  await reload(); await openSettings();
  expect(!(await developerWords()), "the person's own 'forbidden' file did not remove the switch");
  await w.closeSettings();
  // No files: back.
  rmSync(UNSIGNED);
  await reload();
  await openAll();   // the 'on' stored all along counts again
  await w.click("Developer mode is on"); await w.sleep(500);
  await openSettings(); await w.click("Advanced"); await w.sleep(300);
  await w.waitText("Developer mode", 5000);
  console.log("no policy files: the switch is back (and the stored 'on' counted again until it was unticked)");
  console.log("PASS: Developer mode lives under a folded Advanced section, commands are for everyone, and an administrator's signed lock removes it and refuses shell and Python lines (an unsigned file can only forbid)");
} catch (e) { console.log("FAIL:", e.message); try { await w.screenshot("/tmp/lios-developer-fail.png"); } catch {} process.exitCode = 1; }
w.close();
