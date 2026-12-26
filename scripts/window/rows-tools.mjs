// The rows of docs/design/SHELL-MAP.md, section 6: the eleven parts of More, every button in them by mouse and by keys.
import { rig, wait, HANDS } from "./rows-lib.mjs";
import { dots } from "./places.mjs";

const PARTS = ["Chat", "Session", "Goal", "Side question", "Queue", "Browser", "Subagents", "Stats", "Shortcuts"];
const PAGE = ":is(.sp, .stage .k-page)";

export const tools = (browser, at) => rig(browser, { ...at, name: "rows-tools" }, async (r) => {
  const { tab, page, calls, forget, emit, host, button, press, asks, says, pick, heading, chosen, free, toChat, shot, part, check, wrong } = r;
  await toChat(); await page(`window.__copied = []; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { window.__copied.push(t); } } }); 1`);
  const more = async () => { if ((await heading()) !== "This chat") { await free(); await dots(tab, "More for this chat"); await wait(400); } };
  const TAB = (name) => `js/[...document.querySelectorAll('[role=tablist][aria-label="Chat tools"] [role=tab]')].find((t) => t.textContent.trim() === ${JSON.stringify(name)})`;
  const go = async (name) => { await more(); if ((await chosen(PAGE)) !== name) await press("mouse", TAB(name)); await wait(250); };
  const engine = (name, params) => ({ name, ...(params ? { params } : {}) });

  const developer = async (on) => { await page(`localStorage.setItem(window.__liosDevStorageKey, "${on ? 1 : 0}"); window.dispatchEvent(new Event("lios-dev")); 1`); await wait(300); };
  await part("6 More, its parts", async () => {
    for (const how of HANDS) { await free(); await press(how, "[data-testid=more-button]"); await press(how, `js/[...document.querySelectorAll(".k-menu [role^=menuitem]")].find((b) => b.textContent.trim() === "More for this chat…")`); await wait(300); check((await heading()) === "This chat", `6 More by ${how} opens ${await heading()}`); }
    for (const name of PARTS) { await press("mouse", TAB(name)); check((await chosen(PAGE)) === name, `6 ${name} by mouse: ${await chosen(PAGE)}`); }
    await tab.focus(TAB("Shortcuts")); for (const name of PARTS) { await tab.press("ArrowRight"); await wait(150); check((await chosen(PAGE)) === name, `6 ${name} by keys: ${await chosen(PAGE)}`); }
  });
  await part("6 Chat", async () => {
    await go("Chat"); await shot("chat"); const IN = "[data-testid=more-chat]";
    await host(`{ last_reply: () => "The last words." }`);
    for (const how of HANDS) { await page("window.__copied = []; 1"); await press(how, button("Copy last reply", IN)); check((await page("window.__copied.join()")) === "The last words.", `6 Chat, Copy last reply by ${how}: ${await page("window.__copied.join()")}`); }
    await asks("6 Chat, Next model", button("Next model", IN), "engine_command", engine("cycle_model"));
    await asks("6 Chat, Next thinking level", button("Next thinking level", IN), "set_thinking_level", { level: "high" });
    for (const how of HANDS) { await press(how, button("Clear the conversation", IN)); await forget(); await press(how, button("Keep it", IN)); check((await calls("clear_context")).length === 0, `6 Chat, Keep it by ${how} cleared it`); }
    await asks("6 Chat, Clear, yes", button("Yes, clear", IN), "clear_context", {}, { first: () => press("mouse", button("Clear the conversation", IN)) });
    for (const [words, which] of [["Session tree", "tree"], ["Rewind", "rewind"]]) for (const how of HANDS) { await go("Chat"); await press(how, button(words, IN)); await wait(500); check((await tab.count(`[data-testid=${which}-picker]`)) === 1, `6 Chat, ${words} by ${how} opens nothing`); for (let i = 0; i < 3 && (await tab.count(".picker")); i++) { await tab.press("Escape"); await wait(500); } }
    await asks("6 Chat, Fork", button("Fork: carry on in a copy", IN), "fork_chat", {}, { first: () => go("Chat") });
  });
  await part("6 Session", async () => {
    await go("Session"); const IN = "[data-testid=session-options]"; await shot("session");
    const row = (words) => `([...document.querySelectorAll("${IN} .setting-row")].find((e) => e.textContent.startsWith("${words}")))`, inRow = (words, name) => `js/[...${row(words)}.querySelectorAll("button")].find((b) => b.textContent.trim() === "${name}")`;
    for (const [words, name, value] of [["Steering messages", "steeringMode", "one-at-a-time"], ["Queued messages", "followUpMode", "all"], ["When you interrupt", "interruptMode", "wait"], ["Cache warming", "cacheWarming", "streaming"]]) { await forget(); await pick("keys", `js/${row(words)}.querySelector("[role=combobox]")`, value); const got = await calls("session_option"); check(got.length === 1 && got[0].name === name && got[0].value === value, `6 Session, ${words} by keys: ${JSON.stringify(got)}`); }
    for (const [words, name] of [["Summarise automatically", "autoCompaction"], ["Retry automatically", "autoRetry"]]) for (const [b, value] of [["On", true], ["Off", false]]) await asks(`6 Session, ${words}, ${b}`, inRow(words, b), "session_option", { name, value });
    await forget(); await tab.fill(`${IN} input`, "A better name"); await tab.press("Enter", { selector: `${IN} input` }); await wait(300); { const got = await calls("session_option"); check(got.length === 1 && got[0].name === "sessionName" && got[0].value === "A better name", `6 Session, name this chat: ${JSON.stringify(got)}`); }
    await asks("6 Session, Stop retry", button("Stop retry", IN), "abort_retry"); await asks("6 Session, Stop command", button("Stop command", IN), "abort_command");
  });
  await part("6 Session, summarising by itself says what is set", async () => {
    await page(`window.__view = { ...window.__mock.state.view }; window.__mock.state.view = { ...window.__view, autoCompactionEnabled: true }; window.__mock.handlers.session_option = (a) => { if (a.name === "autoCompaction") window.__mock.state.view = { ...window.__mock.state.view, autoCompactionEnabled: a.value }; return null; }; 1`);
    await free(); await go("Session"); const ON = "[data-testid=session-options] [role=switch][aria-label='Summarise automatically when full']", is = () => page(`document.querySelector("${ON.replaceAll('"', '\\"')}")?.getAttribute("aria-checked") ?? "no switch"`);
    await emit({ kind: "sessionChanged", refresh: true }); await wait(300); await shot("compact");
    let was = "true"; check((await is()) === was, `6 Session, summarising: the engine says on, the switch ${await is()}`);
    for (const how of HANDS) { await forget(); await press(how, ON, "Space"); await wait(400); was = was === "true" ? "false" : "true"; const got = await calls("session_option"); check(got.length === 1 && got[0].name === "autoCompaction" && String(got[0].value) === was && (await is()) === was, `6 Session, summarising by ${how}: asked ${JSON.stringify(got)}, the switch says ${await is()}`); }
    await page(`window.__mock.state.view = window.__view; 1`);
  });
  await part("6 Goal", async () => {
    await go("Goal"); const IN = "[data-testid=goal]", field = (n) => `js/document.querySelectorAll("${IN} input")[${n}]`; await shot("goal");
    await tab.fill(field(0), "Sort the notes"); await tab.fill(field(1), "5000");
    await asks("6 Goal, Set goal", button("Set goal", IN), "engine_command", engine("goal", { op: "create", objective: "Sort the notes", token_budget: 5000 }));
    for (const [words, op] of [["Show", "get"], ["Pause", "pause"], ["Resume", "resume"], ["Drop", "drop"]]) await asks(`6 Goal, ${words}`, button(words, IN), "engine_command", engine("goal", { op }));
    check((await tab.count(`${IN} [data-testid=tool-result]`)) === 1, "6 Goal: what the engine said is not shown");
  });
  await part("6 Side question", async () => {
    await go("Side question"); const IN = "[data-testid=side-question]"; await tab.fill(`${IN} input`, "What is a bond?");
    await asks("6 Side question, Ask", button("Ask", IN), "engine_command", engine("btw", { question: "What is a bond?" })); await asks("6 Side question, History", button("History", IN), "engine_command", engine("get_btw_history")); await asks("6 Side question, Cancel", button("Cancel", IN), "engine_command", engine("btw_cancel"));
    await forget(); await tab.press("Enter", { selector: `${IN} input` }); await wait(250); check((await calls("engine_command")).filter((c) => c.name === "btw").length === 1, "6 Side question: Enter in the field does not ask");
  });
  await part("6 Queue", async () => {
    await emit({ kind: "queue", steering: ["Look at row 14"], followUp: ["Then the summary"] }); await go("Queue"); const IN = "[data-testid=queue]"; await shot("queue");
    const inRow = (words, name) => `js/[...([...document.querySelectorAll("${IN} .setting-row")].find((e) => e.textContent.includes("${words}"))?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === "${name}")`;
    await asks("6 Queue, Send next", inRow("Then the summary", "Send next"), "engine_command", engine("promote_queued_message", { message: "Then the summary" }));
    await asks("6 Queue, Remove", inRow("Look at row 14", "Remove"), "engine_command", engine("remove_queued_message", { message: "Look at row 14", queue: "steering" }));
    await asks("6 Queue, Stop now and send", button("Stop now and send what is waiting", IN), "engine_command", engine("abort_and_deliver_queue"));
    for (const how of HANDS) { await emit({ kind: "queue", steering: ["Look at row 14"], followUp: [] }); await go("Queue"); await forget(); await press(how, button("Stop now and put it back in the box", IN)); check((await calls("abort_prompt")).length === 1, `6 Queue, Stop now and put it back by ${how}: the host was asked ${(await calls("abort_prompt")).length} times`); await emit({ kind: "queue", steering: [], followUp: [] }); await tab.fill("textarea[aria-label=Message]", ""); }
  });
  await part("6 Run a command", async () => {
    await more(); check(!(await page(`[...document.querySelectorAll('[role=tablist][aria-label="Chat tools"] [role=tab]')].some((t) => ["Run a command", "Console"].includes(t.textContent.trim()))`)), "6 More: Run a command or Console is there without Developer mode"); await developer(true);
    await go("Run a command"); const IN = "[data-testid=run-command]"; await tab.waitForSelector(IN); const FIELD = `${IN} input:not([type=checkbox])`; await tab.fill(FIELD, "ls -la");
    await asks("6 Run a command, Run", button("Run", IN), "engine_command", (how) => engine("bash", { command: "ls -la", ...(how === "keys" ? { excludeFromContext: true } : {}) }), { first: async (how) => { if (how === "keys") await press("keys", `${IN} input[type=checkbox]`, "Space"); } });
    check(await says("first", `${IN} [data-testid=tool-result]`), "6 Run a command: its answer is not shown"); await forget(); await tab.press("Enter", { selector: FIELD }); await wait(250); check((await calls("engine_command")).filter((c) => c.name === "bash").length === 1, "6 Run a command: Enter in the field does not run it");
    await developer(false);
  });
  await part("6 Browser", async () => {
    await go("Browser"); const IN = "[data-testid=browser-tab]"; await tab.waitForSelector(IN); await shot("browser");
    for (const how of HANDS) { await press(how, button("Connect my Chrome", IN)); await forget(); await press(how, button("Cancel", IN)); check((await calls("browser_connect")).length === 0, `6 Browser, Cancel by ${how} connected it`); }
    await press("mouse", button("Connect my Chrome", IN)); await forget(); await press("mouse", button("Connect and restart Chrome", IN)); check((await calls("browser_connect")).length === 1 && (await says("On, Chrome connected", IN)), `6 Browser, Connect by mouse: ${await tab.text(IN)}`);
    await asks("6 Browser, Hide Chrome's bar", button("Hide Chrome’s debugging bar", IN), "browser_hide_bar"); await asks("6 Browser, Turn off", button("Turn off", IN), "browser_disconnect", {}, { first: async (how) => { if (how === "keys") { await forget(); await press("keys", button("Connect my Chrome", IN)); check((await calls("browser_connect")).length === 1, "6 Browser, Connect by keys"); } } });
  });
  await part("6 Subagents", async () => {
    await go("Subagents"); const IN = "[data-testid=subagents]"; await shot("subagents");
    await asks("6 Subagents, Message", button("Send", IN), "engine_command", engine("steer_subagent", { subagentId: "sa1", message: "Also count the words" }), { first: async (how) => { await press(how, button("Message", IN)); await tab.fill(`${IN} .helper-note input`, "Also count the words"); } });
    await asks("6 Subagents, Cancel", button("Cancel", IN), "cancel_subagent", { id: "sa1" });
  });
  await part("6 Stats, Shortcuts, Console", async () => {
    await go("Stats"); for (const words of ["Context window", "Cost", "Total"]) check(await says(words, `${PAGE} [data-testid=stats]`), `6 Stats does not show ${words}`);
    await go("Shortcuts"); for (const words of ["Cmd/Ctrl+B", "Ctrl+R", "Esc Esc", "Shift+Tab"]) check(await says(words, "[data-testid=shortcuts]"), `6 Shortcuts has no ${words}`);
    await developer(true); await go("Console"); const IN = "[data-testid=console]"; await tab.waitForSelector(IN); await wait(200); const have = await page(`window.__mock.handlers.engine_command_names().length`); await tab.click(`${IN} [role=combobox]`); await wait(200); const listed = await tab.count(".k-pop .k-option"); check(listed === have, `6 Console: ${listed} of ${have} commands`); await tab.press("Escape"); await wait(150); await shot("console");
    await pick("keys", `${IN} [role=combobox]`, "get_state"); const name = (await tab.text(`${IN} [role=combobox]`)).trim(); check(name === "get_state", `6 Console, a command by keys: ${name}`); await tab.fill(`${IN} textarea`, `{"a":1}`);
    await asks("6 Console, Run", button("Run", IN), "engine_command", engine(name, { a: 1 }));
  });
  void wrong;
});
