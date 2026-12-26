// Dry run of scripts/installed/full-extra.mjs against the MOCK page (every picture and result says mock). Runs in the eval tool (needs `browser`):
//   cd ~/Desktop/lios-pi-drv && npx vite --port 1432 --host 127.0.0.1 &
//   const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","OUT","ONLY", await Bun.file("scripts/installed/dry-extra.eval.js").text()); await f(browser, "/tmp/drv-dry", ["F28","F30"]);
// What it proves: that the labels and selectors the steps use exist on the real interface (src/), step by step. What it cannot prove: anything that needs a model,
// the system file window, a native menu, Cmd+Q or macOS accessibility. `a` here is a stand-in that clicks and types in the page by the same names the AX client uses.
const { mkdirSync, writeFileSync, existsSync } = await import("node:fs");
mkdirSync(OUT, { recursive: true });
const copy = `${OUT}/full-extra-${Date.now()}.mjs`; // a fresh copy per run: the worker keeps imported modules
writeFileSync(copy, await Bun.file(`${globalThis.DRY_ROOT || "/Users/quinn/Desktop/lios-pi-drv"}/scripts/installed/full-extra.mjs`).text());
const { makeExtraSteps } = await import(copy);
mkdirSync(OUT, { recursive: true });
const tab = await browser.open({ name: "dry-extra", url: `http://127.0.0.1:${globalThis.DRY_PORT || 1432}/?mock`, app: "chromium", viewport: { width: 1280, height: 860 } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The tool watches for pages that open a dialog and holds the tab for a moment: a call that meets that is simply tried again.
const busyRetry = async (fn) => { for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i > 25 || !/is busy/.test(String(e.message))) throw e; await sleep(250); } } };
await tab.evaluate(`localStorage.clear(); localStorage.setItem("lios.layout.v1", JSON.stringify({left:260,right:340,leftOpen:true,rightOpen:false})); 1`);
await tab.reload();
await tab.waitForText("New chat", { timeout: 15000 });

// Names as the accessibility tree gives them: aria-label, else the visible text, else the title; a select is named by its label.
const PAGE = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const nameOf = (e) => (e.getAttribute("aria-label") || (e.tagName === "SELECT" ? (e.closest("label")?.childNodes[0]?.textContent ?? "") : "") || e.innerText || e.getAttribute("title") || "").trim();
  window.__ax = {
    text: () => { const out = []; const seen = new Set(); const push = (s) => { s = (s || "").trim(); if (s && !seen.has(s)) { seen.add(s); out.push(s); } };
      for (const l of document.body.innerText.split("\\n")) push(l);
      for (const e of document.querySelectorAll("button,[role=menuitem],[role=tab],a,summary")) if (vis(e)) push(nameOf(e));
      for (const e of document.querySelectorAll("textarea")) if (vis(e)) push(e.value || e.placeholder);
      return out.join("\\n"); },
    dump: () => [...document.querySelectorAll("button,select,img,textarea,input")].filter(vis).map((e) => e.tagName === "SELECT" ? ["AXPopUpButton", nameOf(e), "", e.selectedOptions[0]?.text ?? ""].join(" | ") : e.tagName === "IMG" ? ["AXImage", e.alt, "", ""].join(" | ") : ["AXButton", nameOf(e), "", e.value ?? ""].join(" | ")).join("\\n"),
    click: (label, o) => { let skip = o.nth || 0; for (const e of document.querySelectorAll("button,[role=menuitem],[role=tab],a,summary,select,[role=option],[role=checkbox],[role=radio]")) { if (!vis(e)) continue; const n = nameOf(e); if (n === label || (!o.exact && n.startsWith(label)) || (o.contains && n.includes(label))) { if (skip-- > 0) continue; if (e.tagName !== "SELECT") { e.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); e.click(); } return "clicked"; } } return "none"; },
    type: (field, value) => { for (const e of document.querySelectorAll("textarea,input")) { if (!vis(e)) continue; if ((e.getAttribute("aria-label") || e.placeholder) === field) { e.setAttribute("data-dry", "1"); return "typed"; } } return "none"; },
  };
  return 1; })()`;
await tab.evaluate(PAGE);
const ax = async (fn, ...args) => busyRetry(async () => { await tab.evaluate(PAGE); return tab.evaluate(`window.__ax.${fn}(${args.map((x) => JSON.stringify(x)).join(",")})`); });
// The AX client is synchronous; the page is not. The stand-in keeps a cache and refreshes it between awaits (steps always sleep between actions).
let cache = { text: "", dump: "" };
const refresh = async () => { cache.text = await ax("text"); cache.dump = await ax("dump"); };
const pending = [];
const clicks = [];
const a = {
  text: () => cache.text, dump: () => cache.dump,
  click: (label, o = {}) => { const found = cache.text.split("\n").some((l) => l === label || (!o.exact && l.startsWith(label)) || (o.contains && l.includes(label))) || (/Model \(optional\)/.test(label) && /AXPopUpButton/.test(cache.dump)); if (!found) throw new Error(`nothing to click named "${label}"`); clicks.push(label); pending.push(() => ax("click", label, o)); },
  type: (field, value) => { if (!/textarea|input/.test("x") && false) return; clicks.push(`type[${field}]`); pending.push(() => busyRetry(async () => { await tab.evaluate(PAGE); const r = await tab.evaluate(`window.__ax.type(${JSON.stringify(field)}, 1)`); if (r !== "typed") throw new Error(`no field named "${field}"`); const cur = await tab.evaluate(`document.querySelector('[data-dry]')?.value ?? ''`); await tab.fill('[data-dry]', (cur || "") + value); await tab.evaluate(`document.querySelector('[data-dry]')?.removeAttribute('data-dry'); 1`); })); },
  waitText: async (needle, ms = 5000) => { const t0 = Date.now(); for (;;) { await refresh(); if (cache.text.includes(needle)) return cache.text; if (Date.now() - t0 > ms) throw new Error(`timed out waiting for "${needle}"`); await sleep(300); } },
};
// Step code calls a.click(...) and then sleeps: flush the queued page actions on every sleep, then re-read the page.
const flushSleep = async (ms) => { while (pending.length) { try { await pending.shift()(); } catch (e) { lastError = e; } } await sleep(Math.min(ms, 120)); await refresh(); if (lastError) { const e = lastError; lastError = null; throw e; } };
let lastError = null;
// a.click / a.type throw at once when the label is not on the page (like the AX client); async page failures surface at the next sleep.
await refresh();
const results = [];
class StopRun extends Error {}
const typedKeys = []; let quitSent = false;
const ctx = {
  get a() { return a; }, pid: "0", app: "/nonexistent/LiOS-Surf.app", home: OUT, out: OUT, data: OUT, workspace: OUT + "/ws", only: ONLY ? new Set(ONLY) : null,
  alive: () => !quitSent,
  fstep: async (id, what, fn) => { try { const r = await fn(); results.push({ id, verdict: r.skip ? "SKIP" : r.ok ? "PASS" : "FAIL", seen: String(r.seen).slice(0, 300) }); } catch (e) { results.push({ id, verdict: "THREW", seen: String(e.message).slice(0, 300) }); } await busyRetry(() => tab.screenshot({ path: `${OUT}/dry-${id}-mock.png` })).catch(() => {}); },
  chat: async (prompt, o = {}) => { a.click("New chat"); await flushSleep(300); a.type("Message", prompt); await flushSleep(100); a.click("Send"); await flushSleep(200); return { tail: "", cards: 0, cardText: "", seen: {} }; },
  say: async (prompt) => { a.type("Message", prompt); await flushSleep(100); a.click("Send"); await flushSleep(200); return ""; },
  sleep: flushSleep, redact: (t) => String(t), FORBIDDEN: /\b(omp|oh[- ]my[- ]pi)\b|\/Users\/[A-Za-z0-9._-]+|\bsk-[A-Za-z0-9]{6,}/i, shot: () => {}, skip: () => {},
  keys: (pid, script) => { typedKeys.push(script.slice(0, 60)); if (/keystroke\("q"/.test(script)) quitSent = true; if (/keyCode\(51\)/.test(script)) pending.push(() => busyRetry(() => tab.fill('textarea[aria-label="Message"]', ''))); },
  StopRun, STOP_ERR: /\b429\b|rate.?limit|usage_limit/i, stopRequested: () => false,
  pickFile: async (p) => { typedKeys.push(`pickFile ${p}`); },
  relaunch: async () => { quitSent = false; await busyRetry(() => tab.reload()); await busyRetry(() => tab.waitForText("New chat", { timeout: 15000 })); await refresh(); },
};
// The message box ids: the step code types into "Message"; Send is the round button named Send.
const run = makeExtraSteps(ctx);
await run();
writeFileSync(`${OUT}/dry-results.json`, JSON.stringify({ results, clicks: clicks.slice(0, 400), typedKeys }, null, 1));
await tab.close?.();
return JSON.stringify({ results, keys: typedKeys.length, clicks: clicks.length });
