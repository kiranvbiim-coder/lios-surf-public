// A command typed in the message box never becomes a message to the AI, however it is sent: idle or while the AI works, by Enter, the round button, the queue
// keys, or the developer view's Steer and Queue. `/login`, `/secrets` and `/join` carry secrets.
// Runs in the browser copy of the window (`npm run check:window commands`); returns what was wrong.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]";
const SECRET = "PLANTED-9f31";
const TYPED = [`/login https://localhost/callback?code=${SECRET}`, `/secrets add ${SECRET}`, `/join https://example.com/${SECRET}`, `/Login ${SECRET}`, "/plan write the report", "/providers", "/subagents", "/status", "/q", "/quit now", "/goal set earn more", "/loop 3 try", "/secrts add x"];
const BUSY_TOO = ["/compact", "/skill:lios-demo go", "!ls -la", "$ print(1)"];

export async function commands(browser, { port = 1420, width = 1300, height = 800, theme = "light" } = {}) {
  const wrong = [];
  const tab = await browser.open({ name: `commands-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const sentToAi = async () => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === "send_prompt" || c.cmd === "queue_message" || (c.cmd === "engine_command" && ["steer", "follow_up", "prompt", "abort_and_prompt"].includes(c.args.name))).map((c) => c.args.message ?? JSON.stringify(c.args)))`));
  const tryIt = async (how, texts, send) => {
    for (const text of texts) {
      await tab.clickIfThere(":is(.sp > header button:last-child, .stage[data-on] .k-page > .k-head button)"); await page(`window.__mock.calls.length = 0; 1`); await wait(80);
      await tab.fill(BOX, text); await wait(120);
      await page(`document.querySelector("[role=listbox]") && 1`);
      await tab.press("Escape", { selector: BOX }).catch(() => {}); // closes the list of commands
      await wait(60); await send(); await wait(250);
      const went = await sentToAi();
      if (went.length) wrong.push(`${how}: ${text} went to the AI as ${went.join(" | ")}`);
      if (/PLANTED/.test(await page(`JSON.stringify(localStorage)`))) { wrong.push(`${how}: ${text} is still kept in the window's storage`); await page(`localStorage.removeItem("lios.history"); localStorage.removeItem("lios.drafts.v1"); 1`); }
      await tab.clickIfThere(":is(.sp > header button:last-child, .stage[data-on] .k-page > .k-head button)"); await wait(600); await tab.fill(BOX, "").catch(() => {});
    }
  };
  const key = (k) => () => tab.press(k, { selector: BOX });
  const round = async () => { await tab.clickIfThere(".composer .send-round:not(.stop)"); };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); localStorage.removeItem("lios.history"); 1`);
    await tab.click("button.new-chat"); await wait(900);
    await tryIt("idle, Enter", TYPED, key("Enter"));
    await tryIt("idle, round button", TYPED, round);
    // The AI works: the prompt does not come back.
    await page(`window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
    await tab.fill(BOX, "work on this"); await tab.press("Enter", { selector: BOX }); await wait(300);
    await page(`window.__mock.emit({ kind: "agentStart" }); 1`); await wait(200);
    const stay = [...TYPED, ...BUSY_TOO];
    const noStop = async (send) => { await send(); };
    await tryIt("busy, Enter", stay, () => noStop(key("Enter")));
    await tryIt("busy, round button", stay, round);
    await tryIt("busy, Ctrl+Enter", stay, key("Control+Enter"));
    await tryIt("busy, Ctrl+Q", stay, key("Control+q"));
    // What is a message stays one.
    await page(`window.__mock.calls.length = 0; 1`); await tab.fill(BOX, "/Users/quinn/report.md is the file"); await tab.press("Enter", { selector: BOX }); await wait(250);
    if (!(await sentToAi()).length) wrong.push("a message that begins with a path was not sent");
  } catch (e) { wrong.push(`the check itself failed: ${String(e).slice(0, 300)}`); } finally { await tab.close(); }
  return wrong;
}

// ---- Every command ends in something. `typed(page)` types each one the app or the engine knows and writes down what was called, what appeared and whether the box was emptied.
// A command that empties the box, or stays in it, and calls nothing, asks nothing and says nothing is a fault. So is a dangerous one that does not ask first with the keyboard on the safe answer.
//   bun scripts/window/commands.mjs [folder of a checkout] [words of a size, e.g. "640"]      every size; ends with 1 when something is wrong; with LIOS_TABLE=file it writes the table
/** The names from the code itself: the engine's own list (engineering/engine-registry.json), the app's (appCommands.ts, typed.ts), and what the practice data lists. */
const NAMES = `(async () => { const app = await import("/src/appCommands.ts"), typed = await (await fetch("/src/typed.ts?raw")).text(), engine = (await import("/engineering/engine-registry.json")).default;
  const own = [...typed.matchAll(/(?:const ALSO[^{]*\\{|const (?:SECRET|UNLISTED) = \\[)([^}\\]]*)/g)].flatMap((m) => m[1].match(/[a-z][\\w-]+/g)), listed = window.__mock.handlers.list_commands({});
  window.__mock.handlers.list_commands = () => [...listed, ...engine.filter((c) => c.runs && !listed.some((x) => x.name === c.name)).map((c) => ({ name: c.name, description: "From the engine", hint: null, aliases: c.aliases, source: "builtin" }))];
  window.__names = [...new Set([...engine.flatMap((c) => [c.name, ...c.aliases]), ...app.TERMINAL_ONLY_NAMES, ...app.appCommandChoices().map((c) => c.name), ...own, ...listed.map((c) => c.name), "session info", "session delete", "mcp list", "drafts-of-nobody"])].sort(); return window.__names.length; })()`;
/** What takes something away. (The engine's own commands go to the engine, which is a call; what it asks comes back as a card.) */
const DANGEROUS = ["delete", "session delete", "clear"];
const CMD = globalThis.process?.platform === "darwin" ? "Meta" : "Control";
const QUIET = /^(ack_events|list_|get_|can_|session_(view|stats)|setting_|account_|usage_|search_|preview_|git_(status|diff)|own_|mcp_(servers|status|keys)|history_view|modules_|browser_status|check_|demo_|ai_memory|last_view|make_|read_|load_history|about|goal_view|engine_command_names)/;
const STATE = `(() => { const shown = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden"; const lines = document.body.innerText.split("\\n").map((l) => l.trim()).filter((l) => l && !/^[\\d:.,$%\\s]+$/.test(l) && !/·|\\d s$/.test(l)); const at = document.activeElement; return JSON.stringify({ asks: [...document.querySelectorAll("[role=alertdialog]")].some(shown), open: [...document.querySelectorAll(".modal, .stage .k-head, [role=dialog], [role=alertdialog], [role=menu]")].some(shown), free: (() => { const b = document.querySelector("textarea[aria-label=Message]"), r = b?.getClientRects()[0], top = r && document.elementFromPoint(r.left + r.width / 2, r.top + 10); return !!top && (b.contains(top) || !!top.closest(".sidebar, .list-away, .list-panel")); })(), talk: document.querySelector("[data-testid=transcript]")?.innerText.includes("Good morning.") ?? false, lines, focus: at && at !== document.body ? (at.getAttribute("aria-label") || at.textContent || at.tagName).trim().slice(0, 60) : "", box: document.querySelector("textarea[aria-label=Message]")?.value ?? null }); })()`;

export async function typedAll(port, { width, height = 800, list = false, only } = {}) {
  const { open, wait } = await import("./webview.mjs"); const rows = []; let page, names, before;
  const look = async () => JSON.parse(await page.evaluate(STATE)), chats = () => page.evaluate(`[...document.querySelectorAll(".chat-row")].some((e) => e.getClientRects().length && e.getBoundingClientRect().right > 20 && e.getBoundingClientRect().left < innerWidth)`);
  /** As a person does it: a press in the box, then the keys. Where the list of chats lies over the chat the first press puts it away and the second is for the box. */
  const write = async (text) => {
    for (let i = 0; i < 2 && !(await page.evaluate(`document.activeElement === document.querySelector(${JSON.stringify(BOX)})`)); i++) { const [x, y] = await page.at(BOX, "const r = el.getClientRects()[0]; return [r.left + r.width - 30, r.top + 12];"); await page.view.click(x, y); await wait(120); }
    if (!(await page.evaluate(`document.activeElement === document.querySelector(${JSON.stringify(BOX)})`))) throw new Error("a press in the box does not put the keyboard there");
    if (text) await page.view.type(text);
  };
  const listTo = async (open) => { if ((await chats()) !== open) { await page.press(`${CMD}+b`); await wait(450); } };
  const fresh = async () => {
    page?.close(); page = await open(port, { width, height });
    names = await page.view.evaluate(NAMES); await wait(200);
    // A chat in which something has been said, at rest.
    await page.press(`${CMD}+n`); await wait(500); await page.type(BOX, "hello"); await page.press("Enter"); await wait(250);
    await page.evaluate(`window.__mock.emit({ kind: "assistantDelta", messageId: "m", text: "Good morning." }); window.__mock.emit({ kind: "promptResult", id: null, status: "completed", settled: true, error: null }); 1`); await wait(250);
    await listTo(list);
    if ((await chats()) !== list) throw new Error(`the list of chats is ${list ? "not open" : "still open"} at ${width}`);
    before = await look();
  };
  await fresh(); const all = JSON.parse(await page.evaluate("JSON.stringify(window.__names)")).filter((n) => !only || only.includes(n));
  for (const name of all) for (const how of ["Enter", "Escape, Enter"]) {
    let row; try {
      await write(`/${name}`); await wait(70); await page.evaluate("window.__mock.calls.length = 0; 1");
      if (how !== "Enter") { await page.press("Escape"); await wait(60); }
      const typed = await look(); await page.press("Enter"); await wait(60);
      if (how === "Enter" && (await look()).box === `/${name} `) await page.press("Enter"); // the first Enter took it from the list
      let after, calls; for (let i = 0; i < 8; i++) { await wait(70); after = await look(); calls = JSON.parse(await page.evaluate(`JSON.stringify(window.__mock.calls.map((c) => [c.cmd, c.args]))`)).filter(([c]) => !QUIET.test(c)).map(([c, a]) => c + (a.name ? ` ${a.name}` : a.message ? ` ${a.message}` : "")); if (calls.length || after.lines.some((l) => !typed.lines.includes(l))) break; }
      await wait(120); after = await look();
      row = { name, how, calls, appeared: after.lines.filter((l) => !typed.lines.includes(l) && !before.lines.includes(l)).slice(0, 4), focus: after.focus, asks: after.asks, emptied: after.box !== null && after.box.trim() === "" };
    } catch (e) { row = { name, how, calls: [], appeared: [], focus: "", emptied: null, stopped: String(e.message ?? e) }; }
    rows.push(row);
    // Back to where it began: the quick way where it works, a new page where it does not.
    await page.press("Escape").catch(() => {}); await page.mouse(".modal .modal-head button, .sp > header button:last-child, .stage .k-head button", 0).catch(() => {}); await wait(90); await page.at(BOX, "el?.focus(); el?.select(); return 1;").catch(() => {}); await page.press("Backspace").catch(() => {}); await page.evaluate("document.activeElement?.blur(); 1"); await listTo(list).catch(() => {});
    const now = await look().catch(() => null), same = now && now.box === "" && !now.open && now.free && now.talk && (await chats()) === list; if (same) before = now; else await fresh();
  }
  page.close(); return rows;
}
export function faults(rows) {
  return rows.flatMap((r) => {
    if (r.stopped) return [`/${r.name} (${r.how}): stopped: ${r.stopped}`];
    if (!r.calls.length && !r.appeared.length) return [`/${r.name} (${r.how}): nothing was called, nothing was asked, nothing is said; the box is ${r.emptied ? "empty" : "as it was"}`];
    // One that takes something away does nothing by itself: it asks, or it opens the page where that is asked. Where it asks the keyboard is on the safe answer.
    if (DANGEROUS.includes(r.name) && (r.calls.some((c) => /delete|clear/.test(c)) || (r.asks ? !/keep|no\b|cancel/i.test(r.focus) : r.name !== "clear"))) return [`/${r.name} (${r.how}): dangerous, and ${r.calls.length ? `it called ${r.calls.join()}` : `the keyboard is on "${r.focus}"`}; it shows ${JSON.stringify(r.appeared)}`];
    return [];
  });
}
export const SIZES = [640, 1024, 1440].flatMap((width) => [false, true].map((list) => ({ width, list })));
if (import.meta.main) {
  const { serve } = await import("./webview.mjs"), port = Number(process.env.LIOS_WINDOW_PORT ?? 5317), [root = process.cwd(), size = ""] = process.argv.slice(2), server = await serve(root, port), table = {}; let bad = 0;
  try { for (const at of SIZES) { const name = `${at.width}, chats ${at.list ? "open" : "closed"}`; if (!name.includes(size)) continue; const t = Date.now(), rows = await typedAll(port, { ...at, only: process.env.LIOS_NAMES?.split(",") }), wrong = faults(rows); table[name] = rows; if (process.env.LIOS_TABLE) await Bun.write(process.env.LIOS_TABLE, JSON.stringify(table, null, 1)); bad += wrong.length; console.log(`${wrong.length ? "WRONG" : "ok   "} typed, ${name}: ${rows.length} (${((Date.now() - t) / 1000).toFixed(0)} s)${wrong.map((w) => `\n      ${w}`).join("")}`); } }
  finally { server.stop(); }
  process.exit(bad ? 1 : 0);
}
