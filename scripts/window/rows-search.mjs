// The rows "From the search (Cmd+K)" of docs/design/SHELL-MAP.md: each is looked for by its words (search-rows.mjs), has to be the first one found, and is done from there with Enter; then what
// came of it is looked at: what the host was asked for, or what stands in the window. Everything here is a real key press; nothing is pressed or changed by a script.
import { rig, wait, BOX } from "./rows-lib.mjs";
import { SEARCH_ROWS } from "./search-rows.mjs";

/** The key of the shortcuts: Cmd on a Mac, Ctrl elsewhere. */
const MOD = process.platform === "darwin" ? "Meta" : "Control";
/** Only these rows, after a mend: LIOS_ROWS="F-2-new-chat-k,F-5-session-tree-and-rewind-k". */
const ONLY = (process.env.LIOS_ROWS ?? "").split(",").filter(Boolean);
const FIELD = ".search-field", CHOSEN = ".search-row[aria-selected=true]", LINE = "[data-testid=composer-bar]";
/** Files with a time, as the host gives them; the mock gives none. */
const HOST = "window.__mockHandlers = { list_files: () => [{ name: 'report.txt', isDir: false, size: 9, modified: 1000 }, { name: 'late.md', isDir: false, size: 9, modified: Math.floor(Date.now() / 1000) - 120 }], delete_session: () => null, fork_chat: () => null, rename_session: () => null, pin_session: () => null, last_reply: () => 'The last words.' };";
/** Pages: the entry, the heading of the page, the part that is chosen in it. */
const PAGES = { usage: ["Usage and limits"], company: ["Suites"], suites: ["Suites"], library: ["Library"], settings: ["Settings"], accounts: ["AI and model", "Accounts"], models: ["AI and model", "Models"], order: ["AI and model", "When one can't answer"], endpoint: ["AI and model"], skills: ["Skills & extensions"], servers: ["Tool servers"], git: ["Git"], history: ["History"], waiting: ["This chat", "Queue"], clear: ["This chat", "Chat"], "set-all": ["All settings"], "set-about": ["Help"], "/guided-goal": ["This chat", "Goal"], "/restart": ["This chat", "Chat"],
  ...Object.fromEntries(["Chat", "Session", "Goal", "Side question", "Queue", "Run a command", "Browser", "Subagents", "Stats", "Shortcuts", "Console"].map((p) => [`part:${p}`, ["This chat", p]])) };
/** The parts of the person's own settings: the name of the page then, and what holds the keyboard. */
const PARTS = { "set-may": ["Safety", ".sp-body"], "set-look": ["Look", ".sp-body"], "set-check": ["This folder", ".sp-body"], "set-safety": ["Safety", ".sp-body"], "set-limit": ["Usage and limits", "[data-testid=usage-limit]"], "set-support": ["Help", ".sp-body"], "set-dev": ["Help", "[data-testid=advanced]"] };

/** What one window needs to look for things and to do them. */
function hands(r) {
  const { tab, page, calls, forget, emit, host, press, choose, says, heading, chosen, check, button } = r;
  // Beside an open page an Escape in the message box is the box's own, and two of them open Rewind: so the keyboard leaves it first.
  const calm = async () => { if (await page(`document.activeElement?.matches(${JSON.stringify(BOX)})`)) await tab.focus("[data-testid=list-button]"); }, free = async () => { await calm(); await r.free(); }, toChat = async () => { await free(); if ((await listIs()) !== "true") { await tab.press(`${MOD}+b`); await wait(450); } if (await tab.count(".chat-row")) return await r.toChat(); await tab.click(`js/[...document.querySelectorAll(".sidebar .item-main.row")].find((e) => e.textContent.includes("Summarise"))`); await wait(700); await free(); await forget(); }; // the developer's list has other rows
  const at = () => page(`document.querySelector(${JSON.stringify(CHOSEN)})?.dataset.id ?? null`), text = () => tab.value(BOX), on = (words) => page(`!!document.activeElement?.matches(${JSON.stringify(words)})`);
  const open = async () => { await tab.press(`${MOD}+k`); await tab.waitForSelector(FIELD, { timeout: 2000 }).catch(async () => { throw new Error(`the search does not open: ${await page(`JSON.stringify([document.querySelector(".search-note")?.textContent, document.getElementById("page")?.inert, document.activeElement?.outerHTML.slice(0, 90), ...[...document.querySelectorAll("[role=alertdialog], .modal-back, [role=menu]")].map((e) => e.outerHTML.slice(0, 160))])`)}`); }); };
  const shut = async () => { if (await tab.count(FIELD)) { await tab.press("Escape"); await wait(150); } };
  /** Looks for `query`; `id` has to be the chosen one. The list may still be waiting for the host. */
  const look = async (query, id) => { await open(); await tab.fill(FIELD, query); let got; for (let i = 0; i < 24; i++) { await wait(50); got = await at(); if (id === "try:" ? got?.startsWith(id) : got === id) break; } return got; };
  const away = async () => { for (let i = 0; i < 4 && (await tab.count(".picker")); i++) { await tab.press("Escape"); await wait(500); } };
  const enter = async () => { await tab.press("Enter"); await wait(400); };
  const stage = () => chosen(".stage"), did = async (cmd) => (await calls(cmd)).length, box = async () => { await free(); await tab.fill(BOX, ""); };
  const listIs = () => page(`document.querySelector("[data-testid=list-button]").getAttribute("aria-expanded")`), listShut = async () => { if ((await listIs()) === "true") { await tab.press(`${MOD}+b`); await wait(400); } };
  const run = () => emit({ kind: "agentStart" }), rest = async () => { await emit({ kind: "agentEnd" }, { kind: "promptResult", id: null, status: "completed", settled: true, error: null }); await wait(200); };
  const plan = (name) => page(`window.__mock.emit({ kind: "plan", plan: window.__mock.samplePlans.${name} }); 1`).then(() => wait(250)), helpers = (list) => page(`window.__mock.emit({ kind: "helpers", helpers: ${list} }); 1`).then(() => wait(250));
  const engine = async (name) => (await calls("engine_command")).filter((c) => c.name === name).length;
  const asksDelete = async (sid, what) => {
    if (!(await says("Delete this chat? It goes to the Trash."))) return "nothing asks before the chat is deleted";
    if (!(await page(`document.activeElement?.textContent.trim() === "Keep it"`))) return `the keyboard is not on Keep it but on ${await page("document.activeElement?.outerHTML.slice(0, 80)")}`;
    await enter(); if (await did("delete_session")) return "Keep it deletes the chat"; if (await says("Delete this chat? It goes to the Trash.")) return "Keep it does not put the question away";
    await what(); await press("mouse", button("Yes, delete")); await wait(400); const got = await calls("delete_session"); return got.length === 1 && got[0].sessionId === sid ? null : `yes asked the host ${JSON.stringify(got)}`;
  };
  const goal = (op, state) => ({ first: async () => { await plan("done"); await plan(state); }, done: async () => { const got = await calls("goal_op"); return got.length === 1 && got[0].op === op ? null : JSON.stringify(got); } });
  const asked = (cmd, ok = () => true, first) => ({ first, done: async () => { const got = await calls(cmd); return got.length === 1 && ok(got[0]) ? null : `${cmd} was asked ${JSON.stringify(got)}`; } });
  const written = (words) => ({ first: box, done: async () => { const got = await text(); if (got !== words) return `the box has "${got}"`; if (!(await on(BOX))) return "the keyboard is not in the box"; await tab.press("Escape"); await tab.fill(BOX, ""); return null; } });
  const tabbed = (words, first) => ({ first, done: async () => ((await stage())?.startsWith(words) ? null : `the right side shows ${await stage()}`) });
  const rename = (id, name) => ({ done: async () => { if (!(await on(".rename"))) return "no name can be written"; await tab.fill(".rename", name); await tab.press("Enter"); await wait(300); const got = await calls("rename_session"); return got.length === 1 && got[0].sessionId === id && got[0].title === name ? null : JSON.stringify(got); } });
  /** What stands before each, and what has to have come of it; null: it is right. */
  const DOES = {
    list: { done: async () => { const was = r.listWas; return (await listIs()) !== was ? null : "the list does not change"; }, first: async () => { r.listWas = await listIs(); } },
    "keep-list": { first: listShut, done: async () => ((await listIs()) === "true" ? null : "the list does not stand there") },
    alone: { done: async () => { const is = await page(`document.querySelector("[data-testid=focus-button]").getAttribute("aria-pressed")`); await tab.press(`${MOD}+Shift+f`); await wait(400); return is === "true" ? null : "not the chat alone"; } },
    "files-pane": { first: async () => { await tab.press(`${MOD}+,`); await wait(300); await tab.press("Escape"); await wait(300); if (await tab.count(".stage[data-on]")) { await tab.press(`${MOD}+Alt+b`); await wait(400); } }, done: async () => (((await tab.count(".stage[data-on]")) && (await stage()) === "Files") ? null : `the right side shows ${await stage()}`) },
    back: { first: async () => { await tab.press(`${MOD}+,`); await wait(250); await tab.press(`${MOD}+j`); await wait(300); }, done: async () => ((await heading()) === "Settings" ? null : `it shows ${await heading()}`) },
    forward: { first: async () => { await tab.press(`${MOD}+,`); await wait(250); await tab.press(`${MOD}+j`); await wait(300); await tab.press(`${MOD}+[`); await wait(300); }, done: async () => ((await heading()) === "This chat" ? null : `it shows ${await heading()}`) },
    "add-folder": { first: () => choose(null), done: async () => ((await page("window.__askedFor.length === 1 && window.__askedFor[0].directory === true")) && (await did("add_project")) === 0 ? null : "the system is not asked for a folder") },
    "folder:p1": { off: "You are in it." },
    "folder:p2": { done: async () => { const ok = await says("Plan the launch", ".sidebar") || (await listIs()) === "false", got = await calls("list_project_sessions"); await look("folder alpha", "folder:p1"); await enter(); await wait(300); return ok && got.some((c) => c.projectId === "p2") ? null : JSON.stringify(got); } },
    company: { done: async () => ((await heading()) === "Suites" && /connection code/i.test(await tab.text(":is(.sp, .stage .k-page)")) ? null : `it shows ${await heading()}`) },
    "find-chat": { first: listShut, done: async () => { if (!(await on("[aria-label='Find a chat']"))) return "the keyboard is not in Find a chat"; await tab.view.type("report"); await wait(450); const ok = await says("Fix the report", ".sidebar"); await tab.press("Escape"); return ok ? null : "it does not find the chat"; } },
    "find-everywhere": { first: listShut, done: async () => { if (!(await on("[aria-label='Find a chat']"))) return "the keyboard is not in Find a chat"; await tab.view.type("launch"); await wait(450); const ok = await says("Plan the launch", ".sidebar"); await tab.press("Escape"); return ok ? null : "a chat of another folder is not found"; } },
    "new-chat": asked("start_conversation", (c) => !c.resume, toChat),
    "chat:s1": { ...asked("start_conversation", (c) => c.resume === "s1"), first: async () => { await free(); await look("Fix the report", "chat:s2"); await enter(); await wait(500); } },
    "chat:s2": asked("start_conversation", (c) => c.resume === "s2"),
    "rename-here": rename("s1", "A better name"), "rename:s2": rename("s2", "Another name"),
    "pin-here": asked("pin_session", (c) => c.sessionId === "s1" && c.on === true), "pin:s2": asked("pin_session", (c) => c.sessionId === "s2" && c.on === true),
    fork: asked("fork_chat"), "fork:s2": { done: async () => { await wait(500); const got = await calls("start_conversation"); return got[0]?.resume === "s2" && (await did("fork_chat")) === 1 ? null : JSON.stringify(got); } },
    "export-here": asked("export_session_html", (c) => c.sessionId === "s1"), "export:s2": asked("export_session_html", (c) => c.sessionId === "s2", toChat), "/export": asked("export_session_html", () => true, toChat),
    "delete-here": { first: toChat, done: () => asksDelete("s1", async () => { await look("Delete", "delete-here"); await enter(); }) }, "/session delete": { first: toChat, done: () => asksDelete("s1", async () => { await look("/session delete", "/session delete"); await enter(); }) },
    "delete:s2": { first: toChat, done: () => asksDelete("s2", async () => { await look("delete fix the report", "delete:s2"); await enter(); }) },
    latest: { first: async () => { await emit({ kind: "agentStart" }, { kind: "assistantDelta", messageId: "a1", text: Array.from({ length: 60 }, (_, i) => `Part ${i + 1}: a line of words that is long enough to fill the chat.`).join("\n\n") }); await rest(); await page(`{ const e = document.querySelector(".chat-open .scroll"); e.dispatchEvent(new WheelEvent("wheel", { deltaY: -4000, bubbles: true })); e.scrollTop = 40; } 1`); await wait(400); }, done: async () => { await wait(1200); const off = await page(`(() => { const e = document.querySelector(".chat-open .scroll"); return Math.round(e.scrollHeight - e.clientHeight - e.scrollTop); })()`); return Math.abs(off) <= 2 ? null : `${off} px from the end`; } },
    "find-here": { done: async () => { const ok = await on(".findbar input"); await tab.press("Escape"); return ok ? null : "nothing to look in this chat with"; } },
    "all-steps": { first: async () => { r.stepsWas = await page(`localStorage.getItem("lios.expand")`); }, done: async () => { const is = await page(`localStorage.getItem("lios.expand")`); return is !== r.stepsWas ? null : "the steps stay as they were"; } },
    "to-work": { first: async () => { await toChat(); await run(); await look("Fix the report", "chat:s2"); await enter(); await wait(300); if (!(await tab.count("[data-testid=reading]"))) throw new Error("the saved chat is not read beside the one at work"); }, done: async () => { const ok = (await tab.count("[data-testid=reading]")) === 0; await rest(); return ok ? null : "it still shows the saved chat"; } },
    write: { first: async () => { await tab.focus("[data-testid=list-button]"); }, done: async () => ((await on(BOX)) ? null : "the keyboard is not in the message box") },
    picture: { first: () => page("window.__fileAsked = 0; 1"), done: async () => ((await page("window.__fileAsked")) === 1 ? null : "the system is not asked for a picture") },
    file: { first: async () => { await box(); await choose(["/tmp/alpha/report.txt"]); }, done: async () => { const got = await text(); await tab.fill(BOX, ""); return got.includes("@report.txt") ? null : `the box has "${got}"`; } },
    "type-command": { first: box, done: async () => { const ok = (await text()) === "/" && (await tab.count(".composer [role=listbox]")) === 1; await tab.press("Escape"); await tab.fill(BOX, ""); return ok ? null : `the box has "${await text()}"`; } },
    "type-model": written("^"), "type-action": written("#"), "type-shell": written("!"), "type-python": written("$"), "/skill:bond-pricing": written("/skill:bond-pricing "),
    earlier: { done: async () => { const ok = await says("Search your earlier messages", ".modal"); await tab.press("Escape"); return ok ? null : "nothing opens"; } }, editor: { done: async () => { const ok = await on(".big-editor"); await tab.press("Escape"); return ok ? null : "no bigger editor"; } },
    "set:tui.vimMode": { done: async () => ((await heading()) === "All settings" && (await tab.count("[data-key='tui.vimMode']")) === 1 && (await tab.value(".sp input[type=search]")) === "tui.vimMode" ? null : `${await heading()}, ${await tab.count(".setting-row")} settings`) },
    stop: { first: run, done: async () => { const n = await did("abort_prompt"); await rest(); return n === 1 ? null : `asked to stop ${n} times`; } },
    "more-model": { done: async () => ((await engine("cycle_model")) === 1 ? null : "the next model was not asked for") }, "copy-reply": { first: () => page("window.__copied = []; 1"), done: async () => ((await page("window.__copied.join()")) === "The last words." ? null : `copied "${await page("window.__copied.join()")}"`) },
    thinking: { done: async () => { const ok = (await tab.count("[role=menu][aria-label='Thinking levels']")) === 1; await tab.press("Escape"); return ok ? null : "no levels to choose from"; } }, "thinking:high": asked("set_thinking_level", (c) => c.level === "high"),
    team: asked("set_team_mode"), "open-address": { ...asked("open_link", (c) => c.url === "https://example.com/sign-in"), first: () => emit({ kind: "openUrl", url: "https://example.com/sign-in", instructions: null }) },
    "tab:plan": tabbed("Tasks", () => plan("running")), "tab:files": tabbed("Files"), "tab:helpers": tabbed("Helpers", () => helpers("window.__mock.sampleHelpers")), "helpers-stop": { ...asked("stop_all_helpers"), first: () => helpers("window.__mock.sampleHelpers") },
    "tab:home": { done: async () => (/^(Result|Page)/.test(await stage()) && (await says("table.csv", ".stage")) ? null : `the right side shows ${await stage()}`), first: async () => { if (r.made) return; r.made = true; await free(); await page(`window.__mock.handlers.send_prompt = () => new Promise((r) => { window.__end = r; }); 1`); await tab.fill(BOX, "Make a table"); await tab.press("Enter", { selector: BOX }); await wait(250); await emit({ kind: "agentStart" }, { kind: "toolStart", id: "w0", name: "write", intent: null, view: { args: { path: "table.csv", content: "a,b\n1,2" } } }, { kind: "toolEnd", id: "w0", name: "write", isError: false, view: { result: { content: [{ type: "text", text: "Wrote table.csv" }], isError: false } } }, { kind: "assistantDelta", messageId: "m", text: "Here it is." }, { kind: "promptResult", id: null, status: "completed", settled: true, error: null }); await page(`window.__end({ status: "completed", text: null }); window.__mock.handlers.send_prompt = () => ({ status: "completed", text: null }); 1`); await wait(700); } }, "tab:changes": tabbed("Changes"),
    "goal-pause": goal("pause", "running"), "goal-resume": goal("resume", "paused"), "goal-drop": goal("drop", "running"),
    "suite-pages": { off: "None of your Suites brings a page." }, terminal: { off: "It is only in the version for support." }, "/collab": { off: "Not in LiOS-Surf. Nothing is sent to the AI." }, "/schedule": { off: "Not in LiOS-Surf. Nothing is sent to the AI." },
    tree: { done: async () => { const n = await tab.count("[data-testid=tree-picker]"); await away(); return n === 1 ? null : "nothing opens"; } }, rewind: { done: async () => { const n = await tab.count("[data-testid=rewind-picker]"); await away(); return n === 1 ? null : "nothing opens"; } },
    "/share": { done: async () => ((await says("This chat was not shared")) && !(await did("send_prompt")) ? null : "it does not say that nothing was shared") }, "/compact": asked("send_prompt", (c) => c.message === "/compact"),
    "try:": { done: async () => { const got = await text(); await box(); return got.length > 5 && !(await did("send_prompt")) ? null : `the box has "${got}"`; } }, "file:late.md": { done: async () => ((await stage()) === "Files" && (await says("contents of late.md", ".preview")) ? null : `the right side shows ${await stage()}`) },
    "permission:auto": asked("set_permission_mode", (c) => c.mode === "auto"), "permission:askAll": asked("set_permission_mode", (c) => c.mode === "askAll"), fast: asked("set_fast_mode", (c) => c.on === true), slow: asked("set_slow_mode", (c) => c.on === true), compact: asked("compact_now"),
    "remove-folder": { ...asked("remove_project", (c) => c.id === "p1") }, "all-folders": { first: listShut, done: async () => ((await tab.count(".sidebar .item")) === 2 && (await tab.count(".sidebar .date")) >= 2 && (await on("[aria-label='Find a chat']")) ? null : "not every folder, or no dates") },
  };
  for (const [id, [title, part]] of Object.entries(PAGES)) DOES[id] ??= { done: async () => { const got = [await heading(), part ? await chosen(":is(.sp, .stage .k-page)") : undefined]; return got[0] === title && got[1] === part ? null : `it shows ${got.filter(Boolean).join(", ")}`; } };
  for (const [id, [title, where]] of Object.entries(PARTS)) DOES[id] = { done: async () => { await wait(900); const got = await heading(), there = await page(`(() => { const el = document.activeElement, b = el?.getBoundingClientRect(), p = document.querySelector(".sp-body")?.getBoundingClientRect(); return !!p && !!el.closest(${JSON.stringify(where)}) && b.top >= p.top - 2 && b.bottom <= p.bottom + 2; })()`); return got === title && there ? null : `${got}: ${there ? "" : "the keyboard is not in sight in it"}`; } };
  /** Looks for it, does it, looks at what came of it. */
  const row = async (name, query, id) => {
    const key = id.startsWith("try:") ? "try:" : id, does = DOES[key];
    if (!does) return check(false, `${name}: nobody says what "${id}" does`);
    try {
      await does.first?.(); await forget(); const got = await look(query, key);
      if (key === "try:" ? !got?.startsWith(key) : got !== id) { check(false, `${name}: "${query}" finds ${got} first, not ${id}`); return await shut(); }
      if (does.off) { const why = await page(`document.querySelector(${JSON.stringify(`${CHOSEN} .search-off`)})?.textContent ?? ""`); await enter(); check(why === does.off && (await tab.count(FIELD)) === 1 && !(await did("send_prompt")), `${name}: "${query}" says "${why}", and ${(await tab.count(FIELD)) ? "stays" : "does something"}`); return await shut(); }
      await enter(); if (await tab.count(FIELD)) { check(false, `${name}: Enter on "${query}" does nothing; it says "${await tab.text(CHOSEN)}"`); return await shut(); }
      const wrong = await does.done(); check(wrong === null, `${name}: "${query}": ${wrong}`);
    } catch (e) { check(false, `${name}: "${query}": stopped: ${String(e).slice(0, 200)}`); await shut(); }
  };
  const all = async (some) => { for (const [name, words, only] of some.filter(([id]) => !ONLY.length || ONLY.includes(id))) { await helpers("[]").catch(() => {}); /* a goal that goes on is work: nothing has come out while it does */ await page(`window.__mock.emit({ kind: "plan", plan: { state: "none", steps: [], goal: null } }); 1`); await toChat(); for (const [query, id] of words) await row(name, query, id, only); } };
  return { ...r, free, toChat, open, shut, look, enter, at, on, row, all, listShut, run, rest, box, text, did, stage, listIs };
}

const COPIED = `window.__copied = []; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => { window.__copied.push(t); } } }); 1`;
const plain = SEARCH_ROWS.filter(([, , only]) => only !== "dev"), half = plain.findIndex(([id]) => id.startsWith("F-5"));
const some = (name, rows) => (browser, at) => rig(browser, { ...at, name, before: HOST }, async (r) => { const h = hands(r); await r.toChat(); await r.page(COPIED); await h.all(rows); });
export const searchFrame = some("rows-search-a", plain.slice(0, half)), searchPages = some("rows-search-b", plain.slice(half).filter(([id]) => !id.startsWith("F-9-three")));

export const searchDeveloper = (browser, at) => rig(browser, { ...at, name: "rows-search-dev", before: HOST }, async (r) => {
  const h = hands(r); await r.toChat();
  await r.part("Developer mode from the search", async () => { await h.look("permissions ask for all", ""); r.check(!(await h.at())?.startsWith("permission:"), "what is only for a developer stands in everybody's search"); await h.shut(); });
  await r.page(`localStorage.setItem(window.__liosDevStorageKey, "1"); window.dispatchEvent(new Event("lios-dev")); 1`); await wait(400);
  const dev = SEARCH_ROWS.filter(([, , only]) => only === "dev"), last = ["F-2-add-or-remove-a-folder-all-fol-k", [["remove a folder", "remove-folder"]]];
  await h.all(dev.map(([id, words, only]) => [id, words.filter(([, e]) => e !== "remove-folder"), only])); await h.all([last]);
});

/** How it behaves: where the keyboard goes, how it looks, and that it never stands over a question nor answers one. */
export const searchManners = (browser, at) => rig(browser, { ...at, name: "rows-search-manners", before: HOST }, async (r) => {
  const h = hands(r), { tab, page, calls, forget, emit, host, press, says, part, check, width } = r, { free, toChat } = h, shots = at.shots;
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/search-${name}-${width}.png` }); };
  await toChat();
  await part("The search, keyboard", async () => {
    await tab.fill(BOX, "Half a sentence"); await h.open(); check(await h.on(FIELD), "the keyboard is not in the search"); await wait(300); await shot("open");
    check((await tab.count(".search-row")) > 50, `without a word only ${await tab.count(".search-row")} things are listed`);
    const one = await h.at(); await tab.press("ArrowDown"); await wait(80); const two = await h.at(); await tab.press("ArrowUp"); await tab.press("ArrowUp"); await wait(120); const end = await h.at(); check(one !== two && end !== one, `the arrows: ${one}, ${two}, ${end}`);
    check(await page(`(() => { const a = document.querySelector(".search-row[aria-selected=true]").getBoundingClientRect(), b = document.querySelector(".search-found").getBoundingClientRect(); return a.top >= b.top - 1 && a.bottom <= b.bottom + 1; })()`), "what is chosen is out of sight");
    check(await page(`document.querySelector(".search-field").getAttribute("aria-activedescendant") === document.querySelector(".search-row[aria-selected=true]").id`), "a screen reader is not told what is chosen");
    await tab.press("Escape"); await wait(200); check((await tab.count(FIELD)) === 0 && (await h.on(BOX)) && (await h.text()) === "Half a sentence", "Escape does not give the keyboard back to the message box with its words");
    await tab.focus("[data-testid=list-button]"); await h.open(); await tab.press(`${MOD}+k`); await wait(200); check((await tab.count(FIELD)) === 0 && (await h.on("[data-testid=list-button]")), "Cmd+K again does not close it, or the keyboard does not go back to where it was");
    await h.look("thinking", ""); await wait(200); await shot("found"); await tab.fill(FIELD, "report"); await wait(500); await shot("report"); await tab.fill(FIELD, "late"); await wait(600); await shot("file"); await tab.fill(FIELD, "stop"); await wait(200); await shot("not-now"); await tab.fill(FIELD, "zzzqqq"); await wait(300); check(await says("Nothing found", ".k-sheet"), "it does not say that nothing was found"); await shot("nothing"); await h.shut();
    await h.open(); await forget(); await tab.press(`${MOD}+b`); await wait(300); check((await tab.count(FIELD)) === 0, "a shortcut of the window does nothing while the search is open"); await tab.press(`${MOD}+b`); await wait(300);
  });
  await part("The search, a command leaves what is written", async () => { await free(); await tab.fill(BOX, "Half a sentence"); await forget(); await h.look("/compact", "/compact"); await h.enter(); check((await calls("send_prompt"))[0]?.message === "/compact" && (await h.text()) === "Half a sentence", `a command from the search: sent ${JSON.stringify(await calls("send_prompt"))}, the box has "${await h.text()}"`); await tab.fill(BOX, ""); });
  await part("The search, by mouse", async () => { await h.look("usage", "usage"); await press("mouse", ".search-row[data-id=usage]"); check((await r.heading()) === "Usage and limits", `a press on Usage opens ${await r.heading()}`); await free(); });
  await part("The search and a question", async () => {
    // Letter by letter, as a hand does it.
    const letters = async (words) => { for (const l of words) await tab.press(l); };
    const answered = () => calls("answer_dialog");
    // One comes while somebody writes in the search: the letters still on their way end nowhere.
    await free(); await tab.fill(BOX, ""); await forget(); await h.open(); await letters("sett"); await page(`window.__mock.emit({ kind: "dialog", id: "q1", dialog: { type: "confirm", title: "Go on?", message: "One question." } }); 1`); await wait(80); await letters("ings"); await tab.press("Enter"); await tab.press("Enter"); await wait(300);
    check((await tab.count(FIELD)) === 0 && (await says("Go on?")), "the search stays over a question"); check((await answered()).length === 0 && (await calls("send_prompt")).length === 0 && (await calls("queue_message")).length === 0, `keys meant for the search did something: ${JSON.stringify([await answered(), await calls("send_prompt"), await calls("queue_message")])}`); check((await h.text()) === "", `the message box has "${await h.text()}"`); await wait(900);
    // It stands there already: the search does not open, says why, and what is typed after Cmd+K answers nothing.
    await forget(); await tab.press(`${MOD}+k`); await letters("yes"); await tab.press("Enter"); await wait(150); check((await tab.count(FIELD)) === 0 && (await says("Something waits for your answer.", ".search-note")), "it opens over a question, or does not say why it stays away"); await shot("question");
    check(await page(`(() => { const n = document.querySelector(".search-note").getBoundingClientRect(), q = document.querySelector(".dialog, .k-question").getBoundingClientRect(); return n.bottom <= q.top || n.top >= q.bottom; })()`), "what it says stands over the question"); check((await answered()).length === 0, `keys after Cmd+K answered the question: ${JSON.stringify(await answered())}`); await wait(900);
    // Afterwards the question is answered as always, and the search is there again.
    await press("mouse", `js/[...document.querySelectorAll(".dialog button, .k-question button")].at(-1)`); await wait(300); check((await answered()).length === 1, "the question cannot be answered any more"); await h.open(); check((await tab.count(FIELD)) === 1, "it does not open after the question"); await h.shut();
  });
  await part("The search, a page of a Suite", async () => { await host(`{ list_panels: () => [{ suiteId: "notes", suite: "Notes", screenId: "main", title: "My notes", url: "data:text/html,Notes" }] }`); await tab.press(`${MOD}+,`); await wait(300); await tab.press("Escape"); await wait(400); const id = await h.look("pages a suite brings", "tab:notes/main"); await h.enter(); check(id === "tab:notes/main" && (await h.stage()) === "My notes", `F-4-pages-a-suite-brings-k: ${id}, the right side shows ${await h.stage()}`); await free(); });
  await part("The search, less movement", async () => { await h.look("shortcuts", "part:Shortcuts"); await h.enter(); check(await says("Search over everything", "[data-testid=shortcuts]"), "Cmd+K is not on the page Shortcuts"); await free(); });
});

/** Home in a window without Suites and chats: three things to try and the files changed last; and the same from the search. */
export const searchHome = (browser, at) => rig(browser, { ...at, name: "rows-search-home", empty: true, before: `${HOST} Object.assign(window.__mockHandlers, { list_modules: () => ({ modules: [] }), list_project_sessions: () => [] });` }, async (r) => {
  const h = hands(r), { tab, page, says, part, check, press, width } = r;
  await part("9 Three things to try, files used last", async () => {
    await wait(2500); if (at.shots) await tab.screenshot({ path: `${at.shots}/search-home-${width}.png` });
    const tries = JSON.parse(await page(`JSON.stringify([...document.querySelectorAll('.home-rows ul[aria-label="Things to try"] .home-row')].filter((e) => e.getClientRects().length).map((e) => e.textContent.trim()))`)); const room = width >= 720; check(room ? tries.length === 3 && tries.includes("Summarise report.txt") : tries.length === 0, `9 Three things to try: Home shows ${JSON.stringify(tries)}`);
    const FILE = `js/document.querySelector('.home-rows ul[aria-label="Files changed last"] .home-row')`, seen = await tab.inPage(FILE, "return !!el && el.getClientRects().length > 0;"); check(width < 720 || seen, "9 Files used last: Home names none");
    check(await page(`(() => { const box = (e) => e.getBoundingClientRect(), all = [...document.querySelectorAll(".home h1, .home-ask, .home-suites, .home-row, .rail .composer form, .titlebar")].filter((e) => e.getClientRects().length).map(box); return all.every((p, i) => all.slice(i + 1).every((q) => !(p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1))); })()`), "9 Home: two things stand over each other");
    if (room) for (const how of ["mouse", "keys"]) { await press(how, `js/[...document.querySelectorAll(".home-row")].find((e) => e.textContent.includes("Summarise report.txt"))`); await wait(700); check((await h.text()) === "Summarise report.txt", `9 Three things to try by ${how}: the box has "${await h.text()}"`); await tab.fill(BOX, ""); }
    if (seen) for (const how of ["mouse", "keys"]) { if (!(await tab.inPage(FILE, "return !!el && el.getClientRects().length > 0;"))) { await tab.press(`${MOD}+Alt+b`); await wait(1200); } await press(how, FILE); await wait(600); check((await h.stage()) === "Files" && (await says("contents of late.md", ".preview")), `9 Files used last by ${how}: the right side shows ${await h.stage()}`); await tab.press(`${MOD}+Alt+b`); await wait(1200); }
    await h.row("F-9-three-things-to-try-in-this-fo-k", "Three things to try in this folder", "try:Summarise report.txt");
  });
});
