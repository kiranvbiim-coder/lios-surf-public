// The rows of docs/design/SHELL-MAP.md of the list of chats, the chat's own lines and the tasks, helpers and saved steps (the others: rows-*.mjs). Each function by mouse and by keys, and what
// the host was asked for or what came up. A line that is wrong begins with the number of its section and the function. Returns what was wrong, [] when all held.
import { rig, wait, BOX, HANDS } from "./rows-lib.mjs";
import { dots, profile } from "./places.mjs";

export const rows = async (browser, at) => [...await frame(browser, at), ...await goOn(browser, at)];

// Home shows the chats of late when no Suite offers examples of its own: a window in which no Suite is installed.
const goOn = (browser, at) => rig(browser, { ...at, name: "rows-go-on", before: "window.__mockHandlers = { list_modules: () => ({ modules: [] }) };" }, async ({ tab, page, calls, forget, press, toChat, part, check }) => {
  await part("9 Go on with the last chats", async () => {
    const LATE = `js/document.querySelector('.home-rows ul[aria-label="Go on with"] .home-row')`;
    for (const how of HANDS) {
      await toChat(); await press("mouse", "button.new-chat"); await wait(900);
      check(await tab.inPage(LATE, "return !!el;"), "9 Go on with: Home offers no chat of late");
      // Where there is no room beside the greeting they stand in the list of chats alone (shell.css); there they are pressed in part 2.
      if (await tab.inPage(LATE, "return !el.getClientRects().length;")) { check((await tab.count(".chat-row")) > 0, "9 Go on with: neither Home nor the list shows the chats of late"); return; } const words = await page(`document.querySelector('.home-rows ul[aria-label="Go on with"] .home-row')?.textContent`); await forget(); await press(how, LATE); await wait(500);
      const began = await calls("start_conversation"); check(began.length === 1 && !!began[0].resume, `9 Go on with "${words}" by ${how}: ${JSON.stringify(began)}`);
    }
  });
});

const frame = (browser, at) => rig(browser, { ...at, name: "rows" }, async ({ tab, page, calls, forget, emit, host, button, press, free, type, heading, chosen, toChat, shot, part, check, wrong }) => {
    await part("2 New chat", async () => {
      for (const [name, go] of [["the bar by mouse", () => press("mouse", ".titlebar [aria-label='New chat']")], ["the bar by keys", () => press("keys", ".titlebar [aria-label='New chat']")], ["the list by mouse", () => press("mouse", "button.new-chat")], ["the list by keys", () => press("keys", "button.new-chat")], ["Cmd+N", () => tab.press("Meta+n")], ["/new", () => type("/new")]]) {
        await toChat(); await go(); await wait(600);
        const began = await calls("start_conversation"); check(began.length === 1 && !began[0].resume, `2 New chat, ${name}: the host was asked ${JSON.stringify(began)}`);
        check(await page(`document.querySelector(${JSON.stringify(BOX)})?.disabled === false`), `2 New chat, ${name}: the message box cannot be written in`);
      }
    });

    await part("2 The foot of the list", async () => {
      for (const how of HANDS) {
        for (const [words, title] of [["Suites", "Suites"], ["Library", "Library"], ["Settings", "Settings"], ["Usage and limits", "Usage and limits"], ["Help", "Help"]]) { await free(); await press(how, "[data-testid=profile]"); await profile(tab, words); await wait(300); check((await heading()) === title, `2 ${words} by ${how} opens ${await heading()}`); }
        await free(); await press(how, "[aria-label='Workspace: alpha']"); await press(how, "[role=menuitem][aria-label='Connect to a company']"); await wait(400); check((await heading()) === "Suites" && /connection code/i.test(await tab.text(":is(.sp, .stage .k-page)")), `2 Connect to a company by ${how}: ${await heading()}`);
        await toChat(); { await dots(tab, "Used in this chat"); await wait(300); check((await heading()) === "Usage and limits", `1 How much this chat used by ${how} opens ${await heading()}`); }
      }
      await free();
    });
    // A long chat, so there is something to find and somewhere to jump to.
    await toChat();
    await emit({ kind: "agentStart" }, { kind: "assistantDelta", messageId: "a1", text: Array.from({ length: 60 }, (_, i) => `Part ${i + 1}: ${i === 7 ? "the pelican line" : "a line of words that is long enough to fill the chat"}.`).join("\n\n") }, { kind: "agentEnd" });
    await part("3 Jump to latest", async () => {
      const away = () => page(`(() => { const e = document.querySelector(".chat-open .scroll"); return Math.round(e.scrollHeight - e.clientHeight - e.scrollTop); })()`);
      await emit({ kind: "agentStart" });
      for (const how of HANDS) {
        await page(`{ const e = document.querySelector(".chat-open .scroll"); e.dispatchEvent(new WheelEvent("wheel", { deltaY: -4000, bubbles: true })); e.scrollTop = 40; } 1`); await wait(400);
        check((await tab.count("button.jump")) === 1, "3 Jump to latest: no button though the end is far away"); await press(how, "button.jump"); for (let i = 0; i < 30 && Math.abs(await away()) > 2; i++) await wait(100);
        check(Math.abs(await away()) <= 2, `3 Jump to latest by ${how}: ${await away()} px from the end`);
      }
      await emit({ kind: "agentEnd" });
    });
    await part("3 Find in this chat", async () => {
      for (const key of ["Meta+f", "Alt+/"]) {
        await free(); await tab.focus(BOX); await tab.press(key, { selector: BOX }); await wait(300); check((await tab.count(".findbar input")) === 1, `3 Find in this chat: ${key} does not open it`);
        await tab.fill(".findbar input", "pelican"); await tab.press("Enter", { selector: ".findbar input" }); await wait(250); check((await tab.text(".findbar")).includes("1 found"), `3 Find in this chat, ${key}: ${await tab.text(".findbar")}`);
        for (const how of HANDS) for (const next of ["Next", "Previous"]) await press(how, `.findbar [aria-label=${next}]`);
        await tab.press("Escape", { selector: ".findbar input" }); await wait(200); check((await tab.count(".findbar")) === 0, "3 Find in this chat: Escape does not close it");
      }
      for (const how of HANDS) { await tab.press("Meta+f"); await wait(300); await press(how, button("Close", ".findbar")); check((await tab.count(".findbar")) === 0, `3 Find in this chat: Close by ${how}`); }
    });

    await part("3 How much it thinks", async () => {
      for (const how of HANDS) {
        await forget(); await press(how, "[data-testid=thinking-chip]");
        if (how === "mouse") await tab.click("js/[...document.querySelectorAll('[role=menuitemradio], [role=menuitem]')].find((e) => /high/i.test(e.textContent))"); else { await tab.press("ArrowDown"); await wait(80); await tab.press("Enter"); } await wait(300);
        const set = await calls("set_thinking_level"); check(set.length === 1 && set[0].level === "high", `3 How much it thinks by ${how}: ${JSON.stringify(set)}`);
      }
    });
    await part("3 Helpers for bigger jobs", async () => {
      for (const [how, on] of [["mouse", true], ["keys", false]]) { await forget(); await dots(tab, "Helpers"); const set = await calls("set_team_mode"); check(set.length === 1 && set[0].on === on, `3 Team mode by ${how}: ${JSON.stringify(set)}`); }
    });
    await part("3 Waiting messages, tasks done", async () => {
      await emit({ kind: "queue", steering: ["Look at row 14"], followUp: ["Then the summary"] });
      for (const how of HANDS) { await free(); await press(how, "[data-testid=queued-chip]"); await wait(300); check((await heading()) === "This chat" && (await chosen(":is(.sp, .stage .k-page)")) === "Queue", `3 Waiting messages by ${how}: ${await heading()}, ${await chosen(":is(.sp, .stage .k-page)")}`); }
      await free(); await emit({ kind: "queue", steering: [], followUp: [] }); check((await tab.count("[data-testid=queued-chip]")) === 0, "3 Waiting messages: the chip stays though nothing waits");
      await page(`window.__mock.state.view = { ...window.__mock.state.view, todoPhases: [{ name: "Notes", tasks: [{ content: "Read them", status: "completed" }, { content: "Sort them", status: "in_progress" }] }] }; 1`); await emit({ kind: "sessionChanged", refresh: true }); await wait(300);
      const TASKS = "js/[...document.querySelectorAll('.under-box button')].find((b) => /^Tasks 1\\/2$/.test(b.textContent.trim()))";
      for (const how of HANDS) { await free(); await press(how, TASKS); await wait(300); check(/^Tasks/.test((await chosen(".stage")) ?? ""), `3 Tasks done by ${how}: ${await chosen(".stage")}`); check((await tab.text(".stage")).includes("Sort them"), `3 Tasks done by ${how}: the tasks are not shown`); }
      await free();
    });

    const plan = (name) => page(`window.__mock.emit({ kind: "plan", plan: window.__mock.samplePlans.${name} }); 1`).then(() => wait(300));
    await part("4 Tasks and the goal", async () => {
      await plan("running");
      for (const how of HANDS) { await free(); await press(how, "[data-testid=plan-strip] button"); await wait(300); check((await tab.count("[data-testid=plan-pane]")) === 1, `3 The line of tasks, Show by ${how}: no tasks`); }
      await shot("tasks");
      for (const [state, words, op] of [["running", "Pause", "pause"], ["paused", "Resume", "resume"], ["running", "Drop the goal", "drop"]]) for (const how of HANDS) { await plan("done"); await plan(state); await forget(); await press(how, button(words, ".goal")); const did = await calls("goal_op"); check(did.length === 1 && did[0].op === op, `4 The goal, ${words} by ${how}: ${JSON.stringify(did)}`); }
      await free();
    });
    await part("4 Helpers", async () => {
      const both = () => page(`window.__mock.emit({ kind: "helpers", helpers: window.__mock.sampleHelpers.map((h) => ({ ...h, status: "done" })) }); 1`).then(() => wait(200)).then(() => page(`window.__mock.emit({ kind: "helpers", helpers: window.__mock.sampleHelpers }); 1`)).then(() => wait(300));
      await both();
      for (const how of HANDS) { await free(); await press(how, button("Show", "[data-testid=helpers-strip]")); await wait(300); check((await tab.count("[data-testid=helpers-pane]")) === 1, `3 The line of helpers, Show by ${how}: no helpers`); }
      await shot("helpers"); const seen = await tab.text("[data-testid=helpers-pane]"); check(seen.includes("Count the lines in notes.txt") && seen.includes("The price is 100.00."), `4 Helpers: what they do and found is not shown: ${seen.slice(0, 200)}`);
      for (const how of HANDS) { await both(); await forget(); await press(how, button("Stop helper: CountLines", "[data-testid=helpers-pane]")); check((await calls("stop_helper")).length === 1, `4 Helpers, stop one by ${how}`); }
      for (const how of HANDS) { await page(`window.__mock.emit({ kind: "helpers", helpers: [] }); 1`); await wait(300); await both(); await free(); await press("mouse", button("Show", "[data-testid=helpers-strip]")); await wait(300); await forget(); await press(how, button("Stop all", "[data-testid=helpers-pane]")); check((await calls("stop_all_helpers")).length === 1, `4 Helpers, Stop all by ${how}`); }
      await free();
    });

    await part("3 Side question, address to open", async () => {
      const topic = { id: "b1", question: "What is a bond?", answer: "A bond is a loan.", status: "complete", followUps: [] };
      for (const how of HANDS) {
        await emit({ kind: "btw", record: topic }); check((await tab.text("body")).includes("A bond is a loan."), "3 Side question: its answer is not shown");
        await press(how, "[aria-label='Close the side question']"); check((await tab.count("[aria-label='Close the side question']")) === 0, `3 Side question: Close by ${how}`);
        await forget(); await emit({ kind: "openUrl", url: "https://example.com/sign-in", instructions: null }); await press(how, button("Open the page")); check((await calls("open_link")).some((c) => c.url === "https://example.com/sign-in"), `3 Address to open: Open the page by ${how}`);
        await press(how, button("Dismiss")); check(!(await tab.text("body")).includes("https://example.com/sign-in"), `3 Address to open: Dismiss by ${how}`);
      }
    });
    await part("3 Offline", async () => {
      await page(`window.dispatchEvent(new Event("offline")); 1`); await wait(250); check((await tab.text("body")).includes("You are offline."), "3 Notices: offline is not said");
      await press("mouse", button("Try again", ".banner")); check(!(await tab.text("body")).includes("You are offline."), "3 Notices: Try again does not look again");
      await page(`window.dispatchEvent(new Event("offline")); window.dispatchEvent(new Event("online")); 1`); await wait(250); check(!(await tab.text("body")).includes("You are offline."), "3 Notices: offline stays though it is over");
    });

    await part("4 Saved steps", async () => {
      await page(`window.__mock.emit({ kind: "helpers", helpers: [] }); 1`); await plan("done"); // while one works nobody goes back
      await host(`{ history_view: () => ({ enabled: true, reason: null, steps: [{ id: "h2", time: Math.round(Date.now() / 1000) - 60, label: "Sort the notes", kind: "yours", files: [{ path: "b.txt", change: "changed" }], moreFiles: 0 }, { id: "h1", time: Math.round(Date.now() / 1000) - 120, label: "Before", kind: "start", files: [{ path: "a.txt", change: "added" }], moreFiles: 0 }] }), history_go_back: () => window.__mock.handlers.history_view() }`);
      if (!(await tab.count(".stage[data-on]"))) { await tab.press("Meta+Alt+b"); await wait(500); } await press("mouse", "js/[...document.querySelectorAll('.stage-tab')].find((b) => b.textContent.trim().startsWith('History'))"); await wait(400);
      check((await tab.count("[data-testid=history-step]")) === 2, `4 Saved steps: ${await tab.count("[data-testid=history-step]")} of 2 are shown`); await shot("history");
      const GO = "js/[...document.querySelectorAll('[data-testid=history-pane] .hs-actions button')][0]", YES = "[data-testid=history-pane] [data-confirm]";
      for (const how of HANDS) { await forget(); await press(how, GO); check((await tab.count(YES)) === 1, `4 Saved steps: Go back by ${how} does not ask`); await press(how, button("Cancel", "[data-testid=history-pane]")); check((await tab.count(YES)) === 0, `4 Saved steps: Cancel by ${how}`); await press(how, GO); await press(how, YES); await wait(300); const did = await calls("history_go_back"); check(did.length === 1, `4 Saved steps: going back by ${how} asked the host ${JSON.stringify(did)}`); await wait(300); }
      await free();
    });

    // Commands of the app open the page or the part they name, by keys as they are typed.
    await part("7 Commands", async () => {
      const PAGES = { settings: "Settings", setup: "AI and model", login: "AI and model", logout: "AI and model", model: "AI and model", models: "AI and model", modules: "Suites", skills: "Skills & extensions", extensions: "Skills & extensions", mcp: "Tool servers", git: "Git" };
      const PARTS = { goal: "Goal", "guided-goal": "Goal", btw: "Side question", queue: "Queue", hub: "Subagents", agents: "Subagents", hotkeys: "Shortcuts", debug: "Stats", copy: "Chat", clear: "Chat", restart: "Chat" };
      for (const [name, title] of Object.entries(PAGES)) { await type(`/${name}`); check((await heading()) === title, `7 /${name} opens ${await heading()}, not ${title}`); }
      for (const [name, title] of Object.entries(PARTS)) { await type(`/${name}`); const got = [await heading(), await chosen(":is(.sp, .stage .k-page)")]; check(got[0] === "This chat" && got[1] === title, `7 /${name} opens ${got.join(", ")}, not More, ${title}`); }
      await type("/session"); check(/Usage|This chat/.test((await heading()) ?? "") && (await tab.count("[data-testid=stats], :is(.sp, .stage .k-page) table, :is(.sp, .stage .k-page) dl")) > 0, `7 /session opens ${await heading()}`);
      for (const name of ["tree", "branch", "rewind"]) { await type(`/${name}`); check((await page(`!!document.querySelector(".picker, [role=dialog]")`)), `7 /${name} opens nothing`); await tab.press("Escape"); await wait(300); }
      await forget(); await type("/fork"); check((await calls("fork_chat")).length === 1, "7 /fork does not copy the chat");
      await forget(); await type("/export"); check((await calls("export_session_html")).length === 1, "7 /export saves nothing");
      check((await calls("send_prompt")).length === 0, "7 a command went to the AI");
    });
});
