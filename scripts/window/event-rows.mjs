// What the engine reports, sent in the very shape the host gives it (crates/lios-engine/src/ui_event.rs, tests/replay/*.ui.jsonl), and what a person sees of it: each kind is a case of its own in a window of its own, so one
// that is wrong runs again alone. `tool_stream_update` has none: the host leaves it out on purpose (event_places.rs), the call that grows shows the same.
import { dots } from "./places.mjs";
import { rig, wait, BOX } from "./rows-lib.mjs";

const CHAT = "[data-testid=transcript]", LIVE = "[data-testid=live-status]", PAGE = ":is(.sp, .stage .k-page)";

/** One case: a chat that was written in, and what all of them do. */
const one = (name, go) => [name, (browser, at) => rig(browser, { ...at, name: `events-${name.replace(/\W+/g, "-")}` }, async (r) => {
  const { tab, page, calls, forget, emit, host, free, toChat, part, check } = r;
  /** The person sends these words (or what stands in the box) and the AI is at work until `end`. */
  const begin = async (words) => {
    await host(`{ send_prompt: () => new Promise((done) => { window.__done = () => done({ status: "completed", text: null }); }) }`); await free(); if (words) await tab.fill(BOX, words); await forget(); await tab.press("Enter", { selector: BOX }); await wait(300);
    const sent = (await calls("send_prompt")).map((c) => c.message); check(sent.length === 1 && (!words || sent[0] === words), `${JSON.stringify(words)} was sent as ${JSON.stringify(sent)}`); await emit({ kind: "agentStart" }); return sent[0];
  };
  const end = async () => { await emit({ kind: "agentEnd" }, { kind: "promptResult", id: "p1", status: "completed", settled: true, error: null }, { kind: "sessionSettled" }); await page("window.__done?.(); 1"); await host(`{ send_prompt: () => ({ status: "completed", text: null }) }`); await wait(300); };
  /** Nothing of how the programs talk to each other: no JSON, no name of a field, no name of the engine. */
  const forPeople = async (where) => { const said = ((await tab.text(where)) ?? "").replaceAll("Queued", " Queued"), bad = /[{}]|"\w+":|\bomp\b|\b[a-z]+[A-Z][a-z]+\b/.exec(said); check(said !== "" && !bad, `${where} shows ${bad ? `"${bad[0]}" in: ` : "nothing"}${said.slice(0, 300)}`); };
  await page("window.__own = { ...window.__mock.handlers }; 1"); await toChat(); await part(name, () => go({ ...r, begin, end, forPeople }));
})];
const answer = (messageId, text) => ({ kind: "assistantDelta", messageId, text });
const usage = (input, output, cost) => ({ kind: "usage", model: "gpt-5", input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output, cost });
const goal = (status, tokensUsed) => ({ text: "Sort the notes by month", status, canPause: status === "active", canResume: status === "paused", tokensUsed, tokenBudget: 50000 });

export const eventRows = [
  one("a turn ends", async ({ tab, page, emit, host, says, check, shot, begin, end, forPeople }) => {
    const lines = () => tab.count(".talk-part > *"), took = () => page(`JSON.stringify([...document.querySelectorAll("[data-testid=turn-took]")].map((e) => [e.textContent, e.title]))`).then(JSON.parse);
    await begin("Compare the two offers");
    await emit(answer("m1", "I read both first."), { kind: "toolStart", id: "t1", name: "read", intent: null, view: { args: { path: "offers.txt" } } }, { kind: "toolEnd", id: "t1", name: "read", isError: false, view: { result: { content: [{ type: "text", text: "A 10\nB 12" }], details: {}, isError: false } } });
    const before = await lines(); await emit(usage(1200, 40, 0.01)); check((await lines()) === before && (await took()).length === 0, "the end of a step on the way draws a line of its own");
    await emit(answer("m2", "The first one costs less."), { kind: "turnTook", elapsedMs: 12400, input: 19800, output: 200, cost: 0.04 }, usage(18600, 160, 0.03)); await host(`{ session_stats: () => ({ ...window.__own.session_stats(), cost: 0.2243 }) }`); await end();
    { const got = await took(); check(got.length === 1 && got[0][0] === "12 seconds · $0.04" && got[0][1] === "This turn: 12.4s · 20,000 tokens (19,800 in · 200 out) · $0.04", `under the answer stands ${JSON.stringify(got)}`); } await forPeople(CHAT); await shot("event-turn");
    await dots(tab); await wait(400); check(await says("$0.22", ".k-menu"), `the menu says what the chat used: ${await tab.text(".k-menu")}`); await tab.press("Escape"); await wait(300);
    // A sign-in that reports no price, and a turn nobody's message began.
    await begin("And in euros?"); await emit(answer("m3", "About the same."), { kind: "turnTook", elapsedMs: null, input: 1200, output: 34, cost: 0 }, usage(1200, 34, 0)); await end(); check((await took()).at(-1)?.[0] === "1.2K tokens", `without a price and a time stands ${JSON.stringify(await took())}`);
  }),
  one("a security scan", async ({ tab, calls, forget, emit, button, press, says, check, shot, begin, end, forPeople }) => {
    const STEP = (n) => `js/document.querySelectorAll("[data-testid=step]")[${n}]`, line = (n) => tab.inPage(STEP(n), `return el?.querySelector(".tv-sum")?.textContent ?? null;`), args = { action: "preflight", target_kind: "repository" };
    await begin("Is this project safe?");
    await emit({ kind: "toolDraft", id: "s1", name: "security_scan", args: null, done: false }, { kind: "toolDraft", id: "s1", name: "security_scan", args: "action: preflight\ntarget_kind: repository", done: true }, { kind: "toolStart", id: "s1", name: "security_scan", intent: null, view: { args } });
    check((await line(0)) === "Planning a security scan of the whole project", `while it runs the step says ${await line(0)}`);
    await emit({ kind: "dialog", id: "d1", dialog: { type: "approval", tool: "security_scan", detail: `Allow tool: security_scan\nArguments:\n${JSON.stringify(args, null, 2)}`, options: ["Approve", "Approve security_scan for this session", "Deny"], toolCallId: "s1", card: { undoable: false } } }); await wait(900); await forPeople(".approval .ask-plain"); await shot("event-scan-asks");
    await forget(); await press("mouse", button("Approve", ".approval")); { const got = await calls("answer_dialog"); check(got.length === 1 && got[0].answer.value === "Approve", `the yes went as ${JSON.stringify(got)}`); }
    await emit({ kind: "toolEnd", id: "s1", name: "security_scan", isError: true, view: { result: { content: [{ type: "text", text: "Security scans require a stored OAuth account for openai-codex" }], details: {}, isError: true } } }, usage(0, 0, 0));
    check((await line(0)) === "Could not plan a security scan of the whole project", `when it failed the step says ${await line(0)}`); check(await says("Security scans require a stored OAuth account for openai-codex", CHAT), "why it failed is not shown");
    await emit({ kind: "toolStart", id: "s2", name: "security_scan", intent: null, view: { args: { action: "start", plan_id: "plan-7" } } }, { kind: "toolEnd", id: "s2", name: "security_scan", isError: false, view: { result: { content: [{ type: "text", text: "Security scan scan-12 started as op-3." }], details: {}, isError: false } } });
    check((await line(1)) === "Started a security scan", `one that began says ${await line(1)}`); check((await says("plan-7", CHAT)) && (await says("scan-12 started as op-3", CHAT)), "what was asked and what came back is not shown whole");
    await emit(answer("m1", "It needs a sign-in first.")); await end(); await shot("event-scan"); await forPeople(CHAT);
  }),
  one("the list of tasks goes when all is done", async ({ tab, page, emit, press, free, says, check, shot, forPeople }) => {
    const steps = ["Write the new file", "Delete the old one"].map((text) => ({ text, phase: "Rename", status: "done", suite: null })), PANE = "[data-testid=plan-pane]", TASKS = `js/[...document.querySelectorAll(".under-box button")].find((b) => b.textContent.trim() === "Tasks 2/2")`, there = (at) => tab.inPage(at, "return !!el;");
    const state = (phases) => page(`window.__mock.state.view = { ...window.__mock.state.view, todoPhases: ${JSON.stringify(phases)} }; 1`), tabs = () => page(`[...document.querySelectorAll(".stage-tab")].some((b) => b.textContent.trim().startsWith("Tasks"))`);
    await state([{ name: "Rename", tasks: steps.map((s) => ({ content: s.text, status: "completed" })) }]); await emit({ kind: "plan", plan: { state: "done", steps, goal: goal("active", 0) } }, { kind: "sessionChanged", refresh: true }); await wait(300);
    await press("mouse", TASKS); await wait(300); check((await tab.count(`${PANE} [data-testid=plan-step]`)) === 2 && (await says("2 of 2 done", PANE)), `the finished tasks: ${await tab.text(PANE)}`); await forPeople(PANE); await shot("event-tasks");
    // The engine clears its list a while after the last tick: no step ends and no turn, so nothing else tells the window.
    await state([]); await emit({ kind: "plan", plan: { state: "none", steps: [], goal: goal("active", 900) } }); await wait(400);
    check((await tab.count(`${PANE} [data-testid=plan-step]`)) === 0 && (await says("Sort the notes by month", PANE)), `the goal alone should stay: ${await tab.text(PANE)}`); await free(); check(!(await there(TASKS)), "the line under the message box still counts the tasks that went");
    await emit({ kind: "plan", plan: { state: "none", steps: [], goal: null } }); await wait(400); check((await tab.count(PANE)) === 0 && !(await tabs()), "the tab Tasks stays though there is nothing in it"); await shot("event-tasks-gone");
  }),
  one("the guided goal", async ({ tab, page, calls, forget, emit, host, button, press, free, type, says, heading, chosen, check, shot, begin, end, forPeople }) => {
    const IN = "[data-testid=goal]", GOAL = "Sort the notes by month";
    await host(`{ engine_command: (a) => (a.name === "goal" ? { goal: (window.__goal = a.params.op === "create" ? { id: "g1", objective: a.params.objective, status: "active", tokensUsed: 0, tokenBudget: 50000 } : window.__goal ?? null) } : window.__own.engine_command(a)) }`);
    await forget(); await type("/guided-goal"); check((await heading()) === "This chat" && (await chosen(PAGE)) === "Goal" && (await says("No goal is set.", IN)), `it opens ${await heading()}, ${await chosen(PAGE)}`); await shot("event-goal");
    await press("mouse", button("Help me find the words", IN)); await wait(500); check((await calls("send_prompt")).length === 0, "the help was sent before the person sent it"); check(/^Help me set a goal\. Ask me short questions/.test(await tab.value(BOX)), `in the box stands ${await tab.value(BOX)}`);
    check(/^Help me set a goal/.test(await begin()), "the help is not what the AI gets"); await emit(answer("m1", "By month or by subject?")); await end(); check(await says("By month or by subject?", CHAT), "the first question of the AI is not shown");
    // What came of it is set by the person; from then on the engine tells how it stands, also while the page is open.
    await type(`/goal ${GOAL}`); await forget(); await press("mouse", button("Set goal", IN)); await wait(300); { const got = (await calls("engine_command")).filter((c) => c.name === "goal" && c.params.op === "create"); check(got.length === 1 && got[0].params.objective === GOAL, `the goal was set as ${JSON.stringify(got)}`); }
    await emit({ kind: "plan", plan: { state: "none", steps: [], goal: goal("active", 0) } }); check(await says(`Working on it: ${GOAL}`, IN), `set, the page says ${await tab.text(IN)}`);
    for (const [status, now, words] of [["paused", "paused", "Paused"], ["complete", "done", "Reached"]]) { await page(`window.__goal = { ...window.__goal, status: "${status}", tokensUsed: 12400 }; 1`); await emit({ kind: "plan", plan: { state: "none", steps: [], goal: goal(now, 12400) } }); await wait(300); check(await says(`${words}: ${GOAL}`, IN), `${status}, the open page still says ${await tab.text(`${IN} [data-testid=tool-result]`)}`); } await forPeople(IN);
    await free(); if (!(await tab.count(".stage[data-on]"))) { await tab.press("Meta+Alt+b"); await wait(500); } await press("mouse", `js/[...document.querySelectorAll(".stage-tab")].find((b) => b.textContent.trim().startsWith("Tasks"))`); const CARD = "[data-testid=plan-pane]"; check((await says(GOAL, CARD)) && (await says("Reached", CARD)) && (await says("12,400 of 50,000 tokens used", CARD)), `beside the chat stands ${await tab.text(CARD)}`); await forPeople(CARD); await shot("event-goal-card");
  }),
  one("the commands of a Suite come and go", async ({ tab, emit, host, says, check, shot, begin, end, forPeople }) => {
    const LIST = ".commands", on = `{ list_commands: () => [...window.__own.list_commands(), { name: "worth-of-company", description: "Works out with omp what a company is worth", hint: "<ticker>", aliases: [], source: "mcp_prompt" }] }`, off = "{ list_commands: window.__own.list_commands }";
    await tab.fill(BOX, "/worth"); await wait(200); check((await tab.count(LIST)) === 0, `before the Suite is on the list offers ${await tab.text(LIST)}`);
    await host(on); await emit({ kind: "commandsChanged" }); await wait(300); check((await says("/worth-of-company", LIST)) && (await says("Works out with LiOS what a company is worth", LIST)) && (await tab.value(BOX)) === "/worth", `the command of the Suite does not come into the open list: ${await tab.text(LIST)}`); await forPeople(LIST); await shot("event-commands");
    await host(off); await emit({ kind: "commandsChanged" }); await wait(300); check((await tab.count(LIST)) === 0, "the command stays though its Suite is off");
    await begin("Look at Apple"); await tab.fill(BOX, "/worth"); await host(on); await emit({ kind: "commandsChanged" }); await wait(300); check(await says("/worth-of-company", LIST), "while the AI works the command does not come"); await tab.press("Enter", { selector: BOX }); await wait(200); check((await tab.value(BOX)) === "/worth-of-company ", `chosen, in the box stands ${await tab.value(BOX)}`); await tab.fill(BOX, ""); await end();
  }),
  one("messages while the AI works", async ({ tab, page, calls, forget, emit, says, check, shot, begin, end, forPeople }) => {
    const NOW = "keep it short please", AFTER = "then say it again", STACK = "[data-testid=queued-chip]", queue = (steering, followUp) => ({ kind: "queue", steering, followUp });
    const marked = () => page(`JSON.stringify([...document.querySelectorAll(".talk-part > p.user")].filter((p) => p.querySelector(".queued-chip")).map((p) => p.firstChild.textContent))`).then(JSON.parse);
    await begin("Write the report"); await emit(answer("m1", "I begin with the figures."));
    for (const [words, key, mode] of [[AFTER, "Control+Enter", "followUp"], [NOW, "Enter", "steer"]]) { await tab.fill(BOX, words); await forget(); await tab.press(key, { selector: BOX }); await wait(250); const got = await calls("queue_message"); check(got.length === 1 && got[0].message === words && got[0].mode === mode && (await tab.value(BOX)) === "", `${key} gave ${JSON.stringify(got)}`); }
    await emit(queue([], [AFTER]), queue([NOW], [AFTER])); await wait(300); check((await says(NOW, STACK)) && (await says("Queued · 2", STACK)), `over the box stands ${await tab.text(STACK)}`); check(JSON.stringify(await marked()) === JSON.stringify([AFTER, NOW]), `as waiting are marked ${JSON.stringify(await marked())}`); await forPeople(CHAT); await shot("event-queue");
    // The engine has given the first to the AI; the other waits for the end of the work.
    await emit(queue([], [AFTER]), answer("m2", "Short, then.")); await wait(300); check((await says(AFTER, STACK)) && !(await says("·", STACK)), `then stands ${await tab.text(STACK)}`); check(JSON.stringify(await marked()) === JSON.stringify([AFTER]), `the AI has it, but as waiting are marked ${JSON.stringify(await marked())}`); await shot("event-queue-taken");
    await emit(queue([], []), answer("m3", "Once more, short.")); await wait(300); check((await tab.count(STACK)) === 0 && (await marked()).length === 0, "one is still said to wait"); await end(); const said = await tab.text(CHAT); check([NOW, AFTER].every((w) => said.split(w).length === 2) && said.includes("Once more, short."), `each message stands once: ${said.slice(-300)}`);
  }),
  one("the figures of the chat", async ({ tab, page, emit, host, type, says, heading, chosen, check, shot, forPeople }) => {
    const IN = "[data-testid=stats]"; await host(`{ session_stats: () => ({ ...window.__own.session_stats(), sessionId: "01a2", sessionFile: "/Users/demo/chats/a.jsonl", requests: 7, editRejections: { no_match: 1 } }) }`);
    await type("/debug"); check((await heading()) === "This chat" && (await chosen(PAGE)) === "Stats", `it opens ${await heading()}, ${await chosen(PAGE)}`);
    const rows = () => page(`JSON.stringify(Object.fromEntries([...document.querySelectorAll("${IN} dl > div")].map((d) => [d.closest("section").querySelector("h4").textContent + ", " + d.querySelector("dt").textContent, d.querySelector("dd").textContent])))`).then(JSON.parse), got = await rows();
    for (const [name, value] of Object.entries({ "Messages, User": "4", "Messages, Tool calls": "9", "Messages, Edit rejections": "1 (no match 1)", "Tokens, Input": "18,420", "Tokens, Cache read": "61,200", "Tokens, Total": "86,030", "Cost, Total": "$0.1843", "Provider, Served": "gpt-5 ×6, gpt-5-mini" })) check(got[name] === value, `${name} is ${got[name]}, not ${value}`);
    check((await says("$0.18", IN)) && (await says("1.1K / 200K 1%", IN)), `the one figure and how full it is: ${(await tab.text(IN)).slice(0, 200)}`); await forPeople(IN); await shot("event-stats");
    await host(`{ session_stats: () => ({ ...window.__own.session_stats(), cost: 0.25 }) }`); await emit({ kind: "agentStart" }, answer("m1", "One more thing."), usage(4000, 60, 0.0657), { kind: "agentEnd" }, { kind: "sessionSettled" }); await wait(400); check((await rows())["Cost, Total"] === "$0.2500", `a turn later the open page still says ${(await rows())["Cost, Total"]}`);
  }),
  one("fast and slow", async ({ tab, page, calls, emit, host, type, says, check, shot, forPeople }) => {
    const IN = "[data-testid=speed]", state = (fast, slow) => page(`window.__mock.state.view = { ...window.__mock.state.view, fastModeEnabled: ${fast}, slowModeEnabled: ${slow} }; 1`);
    const row = async (name, words) => { await tab.fill(BOX, `/${name}`); await wait(300); check(await says(words, ".commands"), `behind / stands ${await tab.text(".commands")}, not ${words}`); await tab.press("Escape", { selector: BOX }); await tab.fill(BOX, ""); };
    await host(`{ list_commands: () => [...window.__own.list_commands(), ...["fast", "slow"].map((name) => ({ name, description: "Toggle " + name, hint: "[on|off|status]", aliases: [], source: "builtin" }))], engine_command: (a) => (a.name === "get_state" ? window.__mock.state.view : window.__own.engine_command(a)),
      send_prompt: (a) => { const [, name, to] = /^\\/(fast|slow) (on|off)$/.exec(a.message), on = to === "on", v = window.__mock.state.view; window.__mock.state.view = { ...v, fastModeEnabled: name === "fast" ? on : v.fastModeEnabled && !on, slowModeEnabled: name === "slow" ? on : v.slowModeEnabled && !on }; window.__mock.emit({ kind: "commandOutput", text: name === "fast" ? "Fast mode " + (on ? "enabled." : "disabled.") : on ? "Slow mode on: requests use the flex tier (lower cost, higher latency)." : "Slow mode off." }); return { status: null, text: null }; } }`);
    await state(false, false); await emit({ kind: "commandsChanged" }, { kind: "sessionChanged", refresh: true }); await row("fast", "Fast: off");
    for (const [typed, line, name, words] of [["/fast on", "Fast mode enabled.", "fast", "Fast: on"], ["/slow on", "Slow mode on: requests use the flex tier (lower cost, higher latency).", "slow", "Slow: on"]]) { await type(typed); check((await calls("send_prompt")).at(-1)?.message === typed && (await says(line, CHAT)), `after ${typed} the chat says ${(await tab.text(CHAT)).slice(-200)}`); await row(name, words); } await row("fast", "Fast: off"); await forPeople(CHAT);
    await type("/debug"); check((await tab.text(IN)) === "Speed: slow, answers may wait and cost less", `the figures say ${await tab.text(IN)}`); await shot("event-speed");
    // Changed from elsewhere while the page is open: the engine only says that something changed.
    await state(true, false); await emit({ kind: "sessionChanged", refresh: true }); await wait(400); check((await tab.text(IN)) === "Speed: fast, it costs more", `fast now, the open page still says ${await tab.text(IN)}`);
  }),
  one("a second AI reads along", async ({ tab, page, emit, host, type, says, check, shot, begin, end, forPeople }) => {
    const row = (text) => ({ kind: "working", key: "advisor", text }), IN = "[data-testid=stats]";
    await begin("Write the letter"); await emit(answer("m1", "Dear Mr Berg,"), { kind: "turnTook", elapsedMs: 1912, input: 1200, output: 34, cost: 0.00411 }, row("Waiting for advisor review"), usage(1200, 34, 0.00411)); check(/^Waiting for advisor review… \d+ s$/.test((await tab.text(LIVE))?.trim()), `while it reads stands ${await tab.text(LIVE)}`); await shot("event-advisor");
    await emit(row("Waiting for review by 2 advisors: security, style")); check(await says("Waiting for review by 2 advisors: security, style…", LIVE), `with two of them stands ${await tab.text(LIVE)}`); await forPeople(CHAT);
    // Its cost comes without an amount: the window asks for the figures again.
    await host(`{ session_stats: () => ({ ...window.__own.session_stats(), cost: 0.4, requests: 5, advisorCost: 0.3, advisorRequests: 2 }) }`); await emit({ kind: "sessionChanged", refresh: true }, row(null)); check(!(await says("Waiting for", CHAT)), "it still waits though the review is over"); await end();
    await type("/debug"); const total = await page(`[...document.querySelectorAll("${IN} section")].find((s) => s.querySelector("h4").textContent === "Cost")?.querySelector(".info-total dd")?.textContent`); check((await says("$0.70", IN)) && total === "$0.7000", `the figure over all and the total are not the same: ${await tab.text(IN)}`); await forPeople(IN); await shot("event-advisor-cost");
  }),
];
