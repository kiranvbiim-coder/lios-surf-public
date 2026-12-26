// Shared helpers for the Suite directory window scenarios (ui-directory-*.mjs). Scenarios look at what a person sees and do what a
// person does. The two exceptions are marked: swapping the signed index the TEST registry serves (the publisher's side), and
// listing leftover files on disk (proof that nothing is left behind, which no screen shows).
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { connect } from "./client.mjs";

/** On a fresh profile the first workspace may not be selected yet, and then there is no "New chat": a person clicks the workspace first. */
function patient(w) {
  const click = w.click;
  w.click = async (label) => {
    try { return await click(label); } catch (e) {
      if (label !== "New chat") throw e;
      // Developer mode's sidebar says "+ New"; otherwise the first workspace is not selected yet, so a person clicks it first.
      try { return await click("+ New"); } catch { await click("My workspace"); await w.sleep(1500); return click(label); }
    }
  };
  return w;
}

export async function start(argv, { serve = [] } = {}) {
  const [home, registry, port = "8765"] = argv;
  const log = join(registry, "..", `requests-${port}.log`);
  writeFileSync(log, "");
  const server = spawn("node", [new URL("../registry/serve.mjs", import.meta.url).pathname, registry, "--port", port, "--log", log, ...serve], { stdio: "ignore" });
  const w = patient(await connect(home));
  const theme = process.env.THEME || "light", shots = process.env.SHOTS || "/tmp/ui-shots";
  mkdirSync(shots, { recursive: true });
  await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
  // Developer mode is remembered by the window itself across runs: every scenario starts with it off (a person's default).
  await w.waitText("My workspace", 40000);
  await resetDeveloperMode(w);
  const appData = join(home, "Library/Application Support/com.examplecompany.lios-surf");
  const kit = {
    w, home, registry, server, log, theme, appData,
    ok: (m) => console.log("ok   " + m),
    /** Publisher side of the test registry: serve this signed index next. */
    serveIndex: (variant) => copyFileSync(variant ? join(registry, "variants", variant) : join(registry, "index.json.original"), join(registry, "index.json")),
    /** Screenshot named real-10-<name>-<theme>.png in SHOTS (only kept when SHOTS is set). */
    shot: async (name) => { if (process.env.SHOTS) { await w.screenshot(`${shots}/real-10-${name}-${theme}.png`); console.log("shot " + `${shots}/real-10-${name}-${theme}.png`); } },
    requests: () => readFileSync(log, "utf8").split("\n").filter(Boolean),
    /** Disk check, not a screen: files a finished or cancelled download must not leave. */
    cacheLeftovers: () => { const d = join(appData, "registry-cache"); return existsSync(d) ? readdirSync(d).filter((n) => n !== "state.json") : []; },
    suiteFolders: () => { const d = join(appData, "modules"); return existsSync(d) ? readdirSync(d).filter((n) => !n.startsWith(".")) : []; },
    workFolders: () => { const d = join(appData, "modules"); return existsSync(d) ? readdirSync(d).filter((n) => n === ".staging" || n === ".prepared") : []; },
    openSuites: async () => { await w.waitText("My workspace", 40000); await w.click("New chat"); await w.sleep(800); await w.type("Message", "/modules"); await w.click("Send"); },
    fail: async (e, name) => { console.log("FAIL:", e.message); try { await w.screenshot(`/tmp/lios-${name}-fail.png`); console.log(`kept /tmp/lios-${name}-fail.png`); } catch {} process.exitCode = 1; },
    close: async () => { try { await resetDeveloperMode(w); } catch {} server.kill(); w.close(); },
  };
  // Keep the first index so a scenario can put it back.
  if (!existsSync(join(registry, "index.json.original"))) copyFileSync(join(registry, "index.json"), join(registry, "index.json.original"));
  return kit;
}

/** What a person does to get a Suite's tool ready in a chat: wait for "ready…" to go. */
export async function waitReady(w) { for (let i = 0; i < 80 && (await w.text()).includes("ready…"); i++) await w.sleep(500); }
export async function developerMode(w, on = true) {
  // The switch is behind "Advanced" at the end of Help, folded away until it is pressed.
  await w.settings("help"); await w.click("Advanced"); await w.waitText("Developer mode:", 5000);
  if ((await w.debugEval("return document.querySelector('[data-testid=advanced] input').checked")) !== on) await w.click("Developer mode:");
  await w.sleep(300); await w.closeSettings();
}

/** Kills the running app the hard way (a crash: no chance to tidy up). */
export function crash() { try { execSync(`pkill -9 -f "debug/bundle/macos/LiOS-Surf.app"`); } catch {} }
/** Starts the app again on the SAME profile (same env as scripts/window/launch.sh) and connects to it. */
export async function relaunch(home) {
  rmSync(join(home, "Library/Application Support/com.examplecompany.lios-surf/bridge.json"), { force: true });
  const app = join(process.env.CARGO_TARGET_DIR ?? join(new URL("../..", import.meta.url).pathname, "target"), "debug/bundle/macos/LiOS-Surf.app/Contents/MacOS/lios-desktop");
  const env = { HOME: home, TMPDIR: process.env.TMPDIR || "/tmp", PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LIOS_TEST_BRIDGE: "1", LIOS_NATIVES_DIR: process.env.LIOS_NATIVES_DIR || join(new URL("../..", import.meta.url).pathname, ".engine/natives"), LIOS_DEV_SECRET_STORE: "memory" };
  for (const n of ["LIOS_REGISTRY_URL", "LIOS_REGISTRY_TRUST", "LIOS_TEST_FREE_BYTES"]) if (process.env[n]) env[n] = process.env[n];
  spawn(app, [], { env, stdio: "ignore", detached: true }).unref();
  return patient(await connect(home));
}

/** Test hygiene, not a product step: the window remembers Developer mode between runs (browser storage outside the throwaway HOME),
 *  so every run starts and ends with it off. Turning it ON inside a scenario goes through Settings like a person would. */
export const resetDeveloperMode = (w) => w.debugEval("localStorage.setItem(window.__liosDevStorageKey||'lios.dev','0');window.dispatchEvent(new Event('lios-dev'));return 1");
