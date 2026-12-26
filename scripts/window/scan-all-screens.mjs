// X.5: every screen a person can reach in the shipping UI (Developer mode OFF), each read with the strict whole-window scan
// (the engine's name, secrets and absolute home paths; tool names, commands and ~ paths are allowed), and the list of screens covered.
// It does not stop at the first leak: it visits everything, then lists every screen with what leaked in it.
// Reached as a person reaches them: the list of chats, the profile and each part of Settings behind it, the chat with a
// reasoning block, a command step and a read step open, the files pane, and every app command typed with "/" that opens a
// screen (git, skills, extensions, modules, goal, btw, hub, tree, queue, hotkeys, debug...). A Suite zip (optional, argument 2; made by
// ui-make-keyed-suite.sh) adds the Suite card, its key form, its switched-off state and the remove question.
// Not scanned, by design: the legal notice text (the one place allowed to name the upstream engine, see ui-about.mjs).
// Not reachable in this scenario (needs more than a scripted model): the provider sign-in in the browser, a connected Company,
// the first-run update prompt, the engine-start-failure screen, a licence that ended.
// usage: THEME=dark scripts/window/run-locked.sh scan-all-screens.mjs [/tmp/ui-keyed-notes.zip]
import { mkdirSync, writeFileSync } from "node:fs";
import { connect } from "./client.mjs";

const [home, zip] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const project = `${home}/project`; mkdirSync(project, { recursive: true });
writeFileSync(`${project}/notes.txt`, "Buy milk\nCall Priya on Monday\n");
writeFileSync(`${project}/leaky.txt`, "token sk-live-abcdef1234567890\nfound in /Users/quinn/Documents/private/plan.txt\nAuthorization: Bearer abcdef123456\na plain line\n");
const covered = [], leaks = [], skipped = [];
const expect = (c, m) => { if (!c) throw new Error(m); };
const dev = (on) => w.debugEval(`localStorage.setItem(window.__liosDevStorageKey,'${on ? 1 : 0}');window.dispatchEvent(new Event('lios-dev'));return 1`);
/** Scans the window as it is now; a leak is recorded under `name`, the walk goes on. */
const scan = async (name) => {
  try { await w.assertWindowStrict(); covered.push(name); console.log("ok    " + name); }
  catch (e) { covered.push(name + "  (LEAK)"); leaks.push([name, e.message]); console.log("LEAK  " + name + ": " + e.message.split("\n").slice(1, 3).join(" / ")); }
};
const skip = (name, why) => { skipped.push(`${name}: ${why}`); console.log("skip  " + name + ": " + why); };
const step = async (name, fn) => { try { await fn(); } catch (e) { leaks.push([name, "could not be reached: " + e.message.split("\n")[0]]); console.log("FAIL  " + name + ": " + e.message.split("\n")[0]); } };
/** Puts away whatever stands over or beside the chat: Settings, a page of its own (Git, History), a list or a question of the window. */
const CLOSERS = ".sp [aria-label='Close Settings'], .stage .k-page > .k-head [aria-label^='Close '], [role=dialog] [aria-label=Close], .modal [aria-label=Close], [aria-label='Close the side question']";
const somethingOpen = () => w.debugEval(`return [...document.querySelectorAll(${JSON.stringify(CLOSERS)})].some((e) => e.getClientRects().length > 0 && !e.closest("[inert]"))`);
const closeAll = async () => { for (let i = 0; i < 4 && await somethingOpen(); i++) { await w.debugEval(`[...document.querySelectorAll(${JSON.stringify(CLOSERS)})].filter((e) => e.getClientRects().length > 0 && !e.closest("[inert]")).at(-1).click(); return 1`); await w.sleep(400); } };
const send = async (text) => { await w.type("Message", text); await w.click("Send"); };
/** Clicks every control inside the open sheet whose label only looks (never one that changes or removes anything), scanning after each. */
const SAFE = /^(Check|Show|See|View|Details|What|Recent|More|Open|Help|Why|How)/i;
const crawlSheet = async (name) => {
  const labels = await w.debugEval(`const root=document.querySelector('[role=dialog],.modal,.sp-body,.stage .k-page')||document.body;return [...new Set([...root.querySelectorAll('button,summary')].filter(e=>e.offsetParent!==null&&!e.disabled).map(e=>e.innerText.trim().split('\\n')[0]).filter(Boolean))]`);
  for (const l of labels.filter((x) => SAFE.test(x))) await step(`${name} > ${l}`, async () => { await w.click(l); await w.sleep(500); await scan(`${name} > ${l}`); });
};

try {
  await w.started();
  await w.answerDialogs([project]);
  await dev(false);

  // The empty window, before any folder.
  await scan("first window (no workspace yet)");
  await w.click("Workspace"); await scan("workspace menu (open)");
  await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(2000);
  for (let i = 0; i < 60 && (await w.text()).includes("ready…"); i++) await w.sleep(500);
  await w.waitText("Add a Suite to get started", 20000).catch(() => {});
  await scan("new chat, empty (no Suite)");
  await step("find a chat", async () => { await w.type("Find a chat", "zzz"); await w.sleep(700); await scan("sidebar: find a chat, nothing found"); await w.type("Find a chat", ""); await w.sleep(300); });

  // Suites and the Suite directory.
  await step("Suites", async () => { await w.settings("skills", true); await w.waitText("Suites teach the AI", 15000); await w.sleep(1500); await scan("Suites sheet"); await crawlSheet("Suites"); });
  await step("Connect to a company", async () => { await w.click("Connect to a company"); await w.sleep(600); await scan("Suites > Connect to a company form"); await w.click("Cancel").catch(() => {}); await closeAll(); });
  await closeAll();

  // A Suite installed (zip made by ui-make-keyed-suite.sh): installing from a zip is a Developer-mode control, switched on only for the install.
  if (zip) {
    await step("install the Suite", async () => {
      await w.answerDialogs([zip]); await dev(true); await w.sleep(300);
      await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Add a Suite from a zip file", 10000);
      await w.click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000); await w.click("Yes, install"); await w.waitText("Needs a key", 60000);
      await closeAll(); await dev(false); await w.sleep(600);
    });
    await step("Suite pages", async () => {
      await w.settings("skills"); await w.waitText("Needs a key", 15000); await w.sleep(800);
      await scan("Suites sheet with a Suite that needs a key (card, key form)");
      await crawlSheet("Suite card");
      await w.click("Remove…").catch(() => {}); await w.sleep(500); await scan("Suite remove question (open)");
      await closeAll();
    });
    await step("Suite off", async () => {
      await w.debugEval("return await window.__TAURI_INTERNALS__.invoke('set_module_enabled',{id:'notes',enabled:false})");
      await w.settings("skills"); await w.waitText("Switched off", 15000); await w.sleep(500); await scan("Suites sheet with a switched-off Suite"); await closeAll();
    });
  } else skip("Suite card, key form, switched-off Suite, remove question", "no Suite zip given (argument 2)");

  // Settings: every section and sheet.
  await step("Settings", async () => {
    await w.settings(); await scan("Settings");
    for (const part of ["safety", "look", "memory", "folder", "usage", "chat", "all"]) { await w.settings(part, part !== "all"); await w.sleep(800); await scan(`Settings > ${part}`); }
    await w.settings("ai"); await w.sleep(1200); await scan("AI and model");
    await w.click("Use my own endpoint and key…"); await w.waitText("Endpoint URL", 5000); await scan("Your own endpoint and key form"); await closeAll();
  });
  await step("Settings > Help", async () => { await w.settings("help", true); await w.waitText("Make a support file", 5000); await w.waitText("Built on open-source software", 10000); await scan("Settings > Help (notices closed)"); await w.click("Advanced"); await w.sleep(300); await scan("Settings > Help > Advanced (open)"); await w.click("Legal notices"); await w.sleep(600); skipped.push("legal notice text: the one place allowed to name the upstream engine (not scanned)"); console.log("note  legal notice text opened, not scanned (by design)"); await w.click("Hide legal notices"); await w.sleep(300); await scan("Settings > Help after hiding the notices"); await closeAll(); });

  // The conversation: a reply, reasoning, a command step and a read step open.
  await step("conversation", async () => {
    await w.type("Message", ""); await send("Hello there"); await w.waitText("Synthetic reply", 60000); await scan("conversation: a plain reply");
    await send("THINKLEAK please plan my day"); await w.waitText("Thinking…", 60000); await w.sleep(1200); await scan("conversation: reasoning streaming");
    await w.waitText("Thought for", 90000); await w.openThought(); await scan("conversation: reasoning opened");
    await send("LEAKYSTEP go"); await w.stepEnded("bash "); await w.sleep(1500); await w.openStep("bash "); await scan("conversation: a command step (open)");
    await send("LEAKYREAD now"); await w.stepEnded("read "); await w.sleep(1500); await w.openStep("read "); await scan("conversation: a read step (open)");
  });

  // The files pane.
  await step("files pane", async () => {
    const shown = await w.debugEval("return !!document.querySelector('aside.files')");
    if (!shown) { skip("files pane", "the pane is hidden in this window size"); return; }
    await scan("files pane (tree)");
    await w.debugEval("const b=[...document.querySelectorAll('aside.files button,aside.files [role=button]')].find(e=>e.innerText.includes('notes.txt'));if(!b)throw new Error('no notes.txt in the tree');b.click();return 1"); await w.sleep(800); await scan("files pane: a file preview");
    await w.debugEval("const b=[...document.querySelectorAll('aside.files .preview-head button')].find(e=>e.innerText.trim()==='Close');if(!b)throw new Error('no Close on the preview');b.click();return 1"); await w.sleep(400);
    // A file's own words are the person's own content (like their own message): a file whose text holds a key and a path is shown as it is, so it is never opened here.
    skipped.push("files pane showing leaky.txt (a key and a path in the person's own file): shown as written, so not opened in this scan");
  });

  // Every app command typed with "/" that opens a screen.
  const names = await w.debugEval("const t=document.querySelector('textarea[aria-label=Message]');return 1").then(() => ["git", "skills", "extensions", "modules", "goal", "guided-goal", "btw", "hub", "agents", "hotkeys", "debug", "tree", "branch", "fork", "queue", "settings", "setup"]);
  for (const n of names) await step(`/${n}`, async () => {
    await w.type("Message", `/${n}`); await w.sleep(300);
    await w.debugEval("document.querySelector('textarea[aria-label=Message]').form.requestSubmit();return 1"); await w.sleep(1200);
    if (!(await somethingOpen())) { skip(`/${n}`, "opens no screen here"); await w.type("Message", ""); return; }
    await scan(`/${n} screen`); await crawlSheet(`/${n}`); await closeAll(); await w.type("Message", "");
  });

  mkdirSync("docs/design", { recursive: true });
  writeFileSync(`docs/design/screens-scanned-${theme}.txt`, `Screens scanned with the strict scan, Developer mode off (${theme}):\n${covered.map((c) => " - " + c).join("\n")}\n\nNot scanned:\n${skipped.map((c) => " - " + c).join("\n")}\n`);
  console.log(`\n${covered.length} screens scanned:\n${covered.map((c) => "  - " + c).join("\n")}`);
  console.log(`\nnot scanned:\n${skipped.map((c) => "  - " + c).join("\n")}`);
  if (leaks.length) { console.log(`\nFAIL: ${leaks.length} screen(s) leak:\n` + leaks.map(([n, m]) => `  * ${n}: ${m.split("\n").slice(0, 4).join(" | ")}`).join("\n")); process.exitCode = 1; }
  else console.log(`\nPASS: ${covered.length} screens, strict scan clean in ${theme}`);
} catch (e) { console.log("FAIL:", e.message); try { await w.screenshot("/tmp/lios-scan-fail.png"); } catch {} process.exitCode = 1; }
try { await dev(false); } catch {}
w.close();
