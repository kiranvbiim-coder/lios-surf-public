// The window itself: the list of chats and the right side open and close by mouse and by keys and are remembered, the border moves, the chat takes the whole window and
// gives it back, the Files button counts, each Escape closes one thing, and everything in the list of chats is reached with the mouse (scripts/window/chat-list.mjs does the
// same with keys only). Rows of docs/design/SHELL-MAP.md, sections 1 and 2. Runs like the other checks (run-checks.mjs); returns what was wrong, [] when all held.
import { LONG_TALK } from "./passage.mjs";
import { HEADING, dots, profile, safetyPage } from "./places.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]";

export async function shell(browser, { port = 1420, width = 1440, height = 900, shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const url = `http://127.0.0.1:${port}/?mock&os=macos`;
  const tab = await browser.open({ name: `shell-${width}`, url, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/shell-${name}-${width}.png` }); };
  const asked = async (cmd) => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => c.args))`));
  /** What stands in the window: the list, the right side, and what the right side shows. */
  const sides = async () => JSON.parse(await page(`JSON.stringify((() => { const s = document.querySelector(".stage[data-on]"), l = document.querySelector(".list-column"); return { list: !!l && l.getBoundingClientRect().width > 100, work: !!s, page: ${HEADING}, tab: s?.querySelector(".stage-tab[aria-selected=true]")?.dataset.tab ?? null }; })())`));
  const stand = async (want, what) => { await wait(60); const now = await sides(); for (const k of Object.keys(want)) check(now[k] === want[k], `${what}: ${k} is ${now[k]}, not ${want[k]}`); };
  const key = async (keys) => { await tab.press(keys); await wait(150); };
  const press = async (selector) => { await tab.click(selector); await wait(150); };
  const again = async () => { await tab.view.navigate(url); await tab.waitForSelector("[data-testid=list-button]", { timeout: 15000 }); await wait(400); };
  const three = width >= 772; // under this the list or the work gives way, as before the new look
  try {
    await tab.waitForSelector(BOX, { timeout: 15000 });
    await stand({ list: true, work: false }, "at the start, as before the new look");
    await shot("start");

    // The list of chats: keys, both of its buttons, and the next start of the program.
    for (const [how, go] of [["Cmd+B", () => key("Meta+b")], ["Ctrl+B", () => key("Control+b")], ["the button in the bar", () => press("[data-testid=list-button]")]]) { await go(); await stand({ list: false }, `${how} hides the list`); check(((await tab.text(".bar-name")) ?? "").trim() === "Your chats" && (await page(`document.querySelector(".bar-name").getClientRects().length > 0`)) === (width >= 772), "the closed list has no name in the bar, or one where there is no room"); await go(); await stand({ list: true }, `${how} brings the list`); }
    await press(".sidebar [aria-label='Hide this pane']"); await stand({ list: false }, "the list's own button hides it");
    await again(); await stand({ list: false }, "a closed list stays closed after a new start");
    await key("Meta+b"); await again(); await stand({ list: true }, "an opened list stays open after a new start");

    // The right side: keys and buttons. Where both have no room the side used last stands.
    const listBeside = three;
    await key("Meta+Alt+b"); await stand({ work: true, tab: "files", list: listBeside }, "Cmd+Alt+B shows the files"); await wait(1800); await shot("files");
    await key("Meta+Alt+b"); await stand({ work: false, list: true }, "Cmd+Alt+B hides them");
    await press("[data-testid=files-button]"); await stand({ work: true, tab: "files" }, "the Files button shows the files"); await wait(1800);
    {
      await press("[data-testid=files-button]"); await stand({ work: false }, "the Files button hides them again");
      await press("[data-testid=files-button]"); await wait(1800);
      await press(".stage [aria-label='Hide this pane']"); await stand({ work: false, list: true }, "the button of the right side hides it");
    }

    // Each Escape closes one thing, the topmost; what is written in the message box is never touched by a page beside it.
    // Settings stand beside the chat at every width, in the place and the size of the files: the chat can be read and written in while they are open.
    await tab.fill(BOX, "half a thought"); await profile(tab, "Settings"); await wait(1200); await stand({ page: "Settings", work: true }, "Settings open from the profile, beside the chat");
    check(await page(`!document.querySelector(${JSON.stringify(BOX)}).closest("[inert]") && document.querySelector(".rail").getBoundingClientRect().right <= document.querySelector(".stage").getBoundingClientRect().left + 1`), "Settings lie over the chat");
    await press(".sp-word[data-part=look]"); await wait(500); await stand({ page: "Look" }, "a word opens its page"); check(await page(`document.querySelector(".sp-body").scrollWidth <= document.querySelector(".sp-body").clientWidth + 1`), "Look is wider than the panel");
    check((await tab.text(".sp")).includes("Glass gets a solid ground.") === false, "an explanation stands there unasked"); await press("[data-testid=explain]"); check((await tab.text(".sp")).includes("Glass gets a solid ground."), "the i does not explain the page");
    await press(".sp > header button:first-child"); await wait(500); await stand({ page: "Settings" }, "the arrow goes back to the list");
    await tab.focus(".sp > header button"); await key("Escape"); await wait(300); await stand({ page: null, work: false }, "Escape closes Settings and nothing else"); check((await tab.value(BOX)) === "half a thought", "Settings took away what was written");
    // The same place and the same size as the files (Quinn, 24 Dec).
    { const wide = async () => { let was = -1; for (let i = 0; i < 20; i++) { const now = await page(`Math.round(document.querySelector(".stage").getBoundingClientRect().width)`); if (now === was) return now; was = now; await wait(300); } return was; };
      if (!(await tab.count(".stage[data-on]"))) await press("[data-testid=files-button]"); await wait(1200); const files = await wide(); await profile(tab, "Settings"); await wait(1200); const settings = await wide(); check(Math.abs(files - settings) <= 1, `the panel is ${settings} wide with Settings and ${files} with the files`); await press(".stage [aria-label='Hide this pane']"); await wait(600); await stand({ work: false }, "the panel is put away"); }
    await tab.fill(BOX, "/se"); await wait(150); await key("Escape"); check((await tab.count(".commands")) === 0 && (await tab.value(BOX)) === "/se", "Escape does not close the commands alone"); await tab.fill(BOX, "");
    await tab.fill("[aria-label='Find a chat']", "report"); await wait(400); await key("Escape");
    check((await tab.value("[aria-label='Find a chat']")) === "", "Escape does not empty the search"); await stand({ list: true }, "Escape in the search keeps the list");

    {
      // Only the chat, and back to what stood there before.
      await key("Meta+Alt+b"); await wait(1200); const before = await sides();
      for (const [how, go] of [["Cmd+Shift+F", () => key("Meta+Shift+f")], ["Ctrl+Shift+F", () => key("Control+Shift+f")], ["Cmd+\\", () => key("Meta+\\")], ["the button in the bar", () => press("[data-testid=focus-button]")]]) { await go(); await stand({ list: false, work: false }, `${how} shows only the chat`); if (how === "Cmd+Shift+F") await shot("focus"); await go(); await stand({ list: before.list, work: true, tab: "files" }, `${how} brings both sides back`); }

      // The border between the chat and the work. The WebView has no hand that drags: the page gets the events of one (pointerdown, moves, pointerup), the keys are real.
      const LINE = ".divider-line", wide = () => page(`Math.round(document.querySelector(".rail").getBoundingClientRect().width)`), first = await wide();
      const drag = (by) => page(`new Promise((done) => { const l = document.querySelector(${JSON.stringify(LINE)}), r = l.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; l.setPointerCapture = () => {}; const at = (type, x) => l.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons: 1, clientX: x, clientY: y })); at("pointerdown", x); let n = 0; const go = () => { if (++n > 10) { at("pointerup", x + ${by}); setTimeout(done, 60, 1); return; } at("pointermove", x + ${by} * n / 10); requestAnimationFrame(go); }; requestAnimationFrame(go); })`);
      const most = await page(`Math.round(Math.max(document.querySelector(".rail").getBoundingClientRect().width, Math.min(900, innerWidth - (document.querySelector(".list-column")?.offsetWidth ?? 0) - 540 - 46)))`), least = await page(`Number(document.querySelector(".divider-line").getAttribute("aria-valuemin"))`), near = (a, b) => Math.abs(a - b) <= 1;
      if (most > first + 60) {
        await drag(60); check(near(await wide(), first + 60), `dragged by 60 the chat went from ${first} to ${await wide()}`);
        await tab.focus(LINE); await key("ArrowRight"); check(near(await wide(), first + 68), `the right arrow moves the border to ${await wide()}, not ${first + 68}`);
        await key("ArrowLeft"); await key("Shift+ArrowLeft"); check(near(await wide(), first + 20), `the left arrow, once with Shift, moves the border to ${await wide()}, not ${first + 20}`);
        const kept = await wide(); await again(); await stand({ work: true }, "the right side stays open after a new start, as in today's app"); await wait(1200); check(near(await wide(), kept), `after a new start the chat is ${await wide()} wide, not ${kept}`);
      }
      await drag(900); check(near(await wide(), most), `dragged to the edge the chat is ${await wide()}, not ${most}`);
      await tab.focus(LINE); await key("Home"); check(near(await wide(), first), `Home gives ${await wide()}, not ${first}`);
      await drag(-900); check((await wide()) >= least && (await wide()) <= 380, `dragged to the left the chat is ${await wide()}`);
      await page(`document.querySelector(${JSON.stringify(LINE)}).dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); 1`); await wait(100); check(near(await wide(), first), `a double click gives ${await wide()}, not ${first}`);
      await tab.focus(LINE); await key("Enter"); await stand({ work: false }, "Enter on the border shows only the chat"); await key("Meta+Shift+f"); await stand({ work: true }, "and Cmd+Shift+F the rest");
      await key("Meta+Alt+b");
    }

    // The Files button counts what the AI changed until the files are looked at; back and forward; the bar.
    await page(`window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
    await press("[aria-label='New chat']"); await wait(700);
    await tab.fill(BOX, "Write the short note"); await tab.press("Enter", { selector: BOX }); await wait(200);
    for (const m of [{ kind: "agentStart" }, ...["notes/a.md", "notes/b.csv"].flatMap((path, i) => [{ kind: "toolStart", id: `w${i}`, name: "write", intent: null, view: { args: { path, content: "x" } } }, { kind: "toolEnd", id: `w${i}`, name: "write", isError: false, output: "ok", view: { args: { path, content: "x" } } }])]) await page(`window.__mock.emit(${JSON.stringify(m)}); 1`);
    await wait(500);
    const number = async () => (await tab.count("[data-testid=files-button] .files-changed")) ? tab.text("[data-testid=files-button] .files-changed") : "";
    check((await number()).includes("2"), `the Files button says "${await number()}" after two files`); await wait(1500); await shot("counts");
    await press("[data-testid=files-button]"); await stand({ work: true, tab: "files" }, "the Files button shows the changed files");
    check((await number()) === "", "the number stays though the files were looked at"); await wait(1500);
    await tab.focus(".stage-tab[aria-selected=true]"); await key("Meta+["); check((await sides()).tab !== "files", "Cmd+[ does not go back"); await key("Meta+]"); await stand({ tab: "files" }, "Cmd+] goes forward");
    check((await tab.count("[data-testid=chat-title]")) === 1 && (await page(`document.querySelector("[data-testid=chat-title]").textContent.trim().length`)) > 0, "the bar does not name the chat");
    check((await tab.text(".bar-usage").catch(() => "")).trim() === "", "the bar says a cost though no limit is near"); await dots(tab, "Used in this chat"); await wait(300); await stand({ page: "Usage and limits" }, "Used in this chat opens Usage"); await tab.focus(".sp > header button"); await key("Escape");
    await page(`window.__mock.emit(${JSON.stringify({ kind: "promptResult", id: null, status: "completed", settled: true, error: null })}); 1`);

    // Everything in the list, with the mouse. (The menu of a chat shows with the pointer over its row; the WebView's press needs no pointer before it.)
    await again();
    const row = (words) => `xpath/(//div[contains(@class,"chat-row")]//button[contains(@class,"item-main")][contains(.,${JSON.stringify(words)})])[1]`, menu = async (words, item) => { await press(`[aria-label=${JSON.stringify(`Options for ${words}`)}]`); if (item) await press(`[role=menuitem][aria-label=${JSON.stringify(item)}]`); await wait(150); };
    const rows = () => page(`[...document.querySelectorAll(".chat-row .item-main")].map((b) => b.textContent.trim()).join("|")`);
    await press(row("Summarise")); await wait(700); check((await asked("start_conversation")).at(-1)?.resume === "s1", "a press on a chat does not open it");
    await menu("Fix the report", "Rename"); await tab.fill("input[aria-label='Chat name']", "Quarterly report"); await press(BOX); await wait(300); check((await rows()).includes("Quarterly report"), "Rename by mouse did not rename");
    await menu("Quarterly report", "Pin"); check((await rows()).startsWith("Quarterly report") && (await tab.text(".side-scroll")).includes("Pinned"), "Pin by mouse did not pin");
    await menu("Quarterly report", "Unpin"); check(!(await tab.text(".side-scroll")).includes("Pinned"), "Unpin by mouse did not unpin");
    await menu("Quarterly report", "Export as a web page"); check((await asked("export_session_html")).length === 1, "Export by mouse did nothing");
    await menu("Quarterly report", "Fork: carry on in a copy"); await wait(700); check((await asked("fork_chat")).length === 1, "Fork by mouse did nothing");
    await menu("Summarise the files", "Delete"); check((await asked("delete_session")).length === 0, "Delete did not ask"); await press("[role=menuitem][aria-label='Keep it']"); check((await rows()).includes("Summarise"), "Keep it did not keep it");
    await menu("Summarise the files", "Delete"); await press("[role=menuitem][aria-label='Yes, delete']"); await wait(300); check(!(await rows()).includes("Summarise"), "Yes, delete did not delete");
    await tab.fill("[aria-label='Find a chat']", "launch"); await wait(500); check((await tab.text(".side-scroll")).includes("Nothing found"), "a chat of another folder was found in this one");
    await press(".all-projects input"); await wait(500); check((await tab.text(".side-scroll")).includes("Plan the launch"), "In all folders does not find it"); await shot("find");
    await tab.fill("[aria-label='Find a chat']", ""); await wait(300);
    for (const [name, title] of [["Suites", "Suites"], ["Library", "Library"], ["Settings", "Settings"], ["Usage and limits", "Usage and limits"], ["Help", "Help"]]) { await stand({ list: true }, `before ${name}`); await profile(tab, name); await wait(300); await stand({ page: title }, `${name} opens from the profile`); await tab.focus(".sp > header button"); await key("Escape"); await stand({ page: null, list: true }, `${name} closed`); }
    await press("[data-testid=profile]"); await wait(500); check((await page(`[...document.querySelectorAll(".sp-word b")].map((b) => b.textContent).join("|")`)).startsWith("AI and model|Safety|Look|Memory|This folder|Skills and tools|Usage and limits|This chat|Help|Rules for tools|Each helper|Providers and models|Speed and price|Pictures as links|Long chats|Web|All settings"), "the profile has other words"); /* in a small window the list, and the profile with it, is away while a page stands there */ if (await tab.count("[data-testid=profile]")) await press("[data-testid=profile]"); else { await tab.focus(".sp > header button"); await key("Escape"); } await wait(300); await stand({ page: null }, "a second press closes the profile");
    await press(".ws-button"); await press("[role=menuitem][aria-label='Connect to a company']"); await stand({ page: "Suites" }, "Connect to a company opens its place"); await tab.focus(".sp > header button"); await key("Escape"); await key("Escape");
    if ((await sides()).page) { await press(".sp > header button:last-child"); }
    await press(".ws-button"); await press("xpath///button[contains(@class,'ws-folder')][contains(.,'beta')]"); await wait(500); check((await tab.text(".ws-button")).includes("beta") && (await rows()).includes("Plan the launch"), "another folder is not opened with its chats");
    await press(".ws-button"); await press("[role=menuitem][aria-label='Choose another folder…']"); check((await page(`window.__mock.calls.some((c) => /dialog/.test(c.cmd))`)) === true, "Choose another folder does not ask for one");
  } catch (e) { wrong.push(`stopped: ${e}`); await shot("stopped").catch(() => {}); }
  finally { await tab.close(); }
  return wrong;
}

/** The very first start of the program on this computer: what it says and offers, while the letters still come. */
export async function firstStart(browser, { port = 1420, width = 1440, height = 900, shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: "first start", url: `http://127.0.0.1:${port}/?mock&os=macos`, viewport: { width, height }, first: true });
  try {
    await tab.waitForSelector(BOX, { timeout: 15000 });
    check((await tab.count(".sidebar")) === 1, "the list of chats is not open at the very first start");
    // Nobody waits for the letters: writing works at once and ends the opening.
    await tab.focus(BOX); for (const letter of "Hello") await tab.press(letter); check((await tab.value(BOX)) === "Hello", "the first words are lost while the window still opens");
    await wait(600); check(await tab.evaluate(`!document.querySelector(".home").hasAttribute("data-opening")`), "the opening goes on though somebody writes");
    check(/^Good (morning|afternoon|evening)/.test((await tab.text(".home-full")).replace(/\s+/g, " ").trim()), `the greeting reads ${await tab.text(".home-full")}`);
    if (shots) await tab.screenshot({ path: `${shots}/shell-first-${width}.png` });
  } catch (e) { wrong.push(`stopped: ${e}`); } finally { await tab.close(); }
  return wrong;
}

/** When the frame rises by itself, and on which tab: only for something that is there, and never against what the person chose. */
export async function frameRises(browser, { port = 1420, width = 1440, height = 900, shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: "frame", url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const at = () => tab.evaluate(`document.querySelector(".stage[data-on]") ? document.querySelector(".stage-tab[aria-selected=true]")?.dataset.tab ?? "a page" : "no frame"`);
  const is = async (want, when, after = 2600) => { await wait(after); // it comes by itself only when nobody is about to press something
    const got = await at(); check(got === want, `${when}: ${got}, not ${want}`); };
  const emit = async (...all) => { for (const m of all) await tab.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`); };
  const step = (id, name, args, output) => [{ kind: "toolStart", id, name, intent: null, view: { args } }, { kind: "toolEnd", id, name, isError: false, output, view: { args, result: { content: [{ type: "text", text: output }] } } }];
  const begin = async () => { await tab.click("button.new-chat"); await wait(900); await tab.fill(BOX, "Do the work"); await tab.press("Enter", { selector: BOX }); await wait(300); await emit({ kind: "agentStart" }); };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await tab.evaluate(`window.__mock.handlers.send_prompt = () => new Promise((r) => { window.__end = () => r({ status: "completed", text: null }); }); 1`);
    await begin(); await is("no frame", "a run that only began");
    await emit(...step("l1", "bash", { command: "ls outbox" }, "offer.pdf\nnotes.txt")); await is("no frame", "ls only names a file");
    await emit({ kind: "dialog", id: "q1", dialog: { type: "confirm", title: "Go on?", message: "One question." } }); await is("no frame", "and a question waits"); if (shots) await tab.screenshot({ path: `${shots}/shell-frame-none.png` });
    await tab.click("text/No"); await is("no frame", "the question is answered");
    await tab.click("[data-testid=files-button]"); await is("files", "the person opens the right side with nothing in it, at once", 300); await wait(1500); await tab.click("[data-testid=files-button]"); await is("no frame", "and closes it, at once", 300);
    await emit(...step("w1", "write", { path: "data/a.csv", content: "a,b\n1,2\n" }, "Wrote"), ...step("w2", "write", { path: "data/b.csv", content: "a,b\n3,4\n" }, "Wrote")); await is("changes", "two files were written");
    if (shots) { await wait(1800); await tab.screenshot({ path: `${shots}/shell-frame-changes.png` }); }
    check((await tab.count(".stage-tab[data-tab=home]")) === 0, "a tab Page is offered though there is no page");
    await emit(...step("w3", "write", { path: "plan.md", content: "# The plan\n\nFirst this, then that.\n" }, "Wrote")); await is("home", "a page comes and nobody chose a tab");
    await tab.evaluate(`window.__end(); window.__mock.emit(${JSON.stringify({ kind: "promptResult", id: null, status: "completed", settled: true, error: null })}); 1`); await wait(300);
    await begin(); await emit(...step("w4", "write", { path: "data/c.csv", content: "a\n" }, "Wrote")); await is("changes", "another chat, a file was written");
    await tab.click(".stage-tab[data-tab=files]"); await is("files", "the person chooses Files"); await emit(...step("w5", "write", { path: "plan2.md", content: "# Another plan\n" }, "Wrote")); await is("files", "a page comes, the person stays where they are");
  } catch (e) { wrong.push(`stopped: ${e}`); if (shots) await tab.screenshot({ path: `${shots}/shell-frame-stopped.png` }).catch(() => {}); } finally { await tab.close(); }
  return wrong;
}

/** The start with no Suite installed, and with one: what today's start says and offers stands on ours, and nothing on it lies over anything. */
export async function start(browser, { port = 1420, width = 1440, height = 900, shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const SUITE = { id: "notes", name: "Notes", enabled: true, tools: {}, examples: ["Write down what we decided", "Find my notes on prices", "Sum up my notes of this week", "Make a list of open questions"] };
  const tab = await browser.open({ name: `start-${width}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const free = () => tab.evaluate(`(() => { const box = (e) => e.getBoundingClientRect(), all = [...document.querySelectorAll(".home h1, .home-ask, .home-suites, .home-row, .rail .composer form")].filter((e) => e.getClientRects().length).map((e) => [e.className || e.tagName, box(e)]), out = []; all.forEach(([a, p], i) => all.slice(i + 1).forEach(([b, q]) => { if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) out.push(a + " and " + b); })); all.forEach(([a, p]) => { if (p.top < 44 || p.right > innerWidth || p.bottom > innerHeight) out.push(a + " leaves the window"); }); return out.join("; "); })()`);
  // The window asks for the Suites again when a page was opened or closed.
  const again = async (suites) => { await tab.evaluate(`{ const own = window.__own ??= window.__mock.handlers.list_modules; window.__mock.handlers.list_modules = (a) => ({ ...own(a), modules: ${JSON.stringify(suites)} }); } 1`); if (!(await tab.count(".sidebar"))) { await tab.click("[data-testid=list-button]"); await wait(300); } await profile(tab, "Settings"); await wait(900); await tab.focus(".sp > header button"); await tab.press("Escape"); await wait(1800); };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 }); await wait(3200); await again([]);
    const text = await tab.text(".home"); for (const words of ["What shall we work on?", "Suites teach LiOS-Surf new skills", "Add a Suite to get started", "Connect to a company"]) check(text.includes(words), `the start does not say "${words}"`);
    check((await tab.evaluate(`document.querySelector("textarea[aria-label=Message]").placeholder`)) === "Type a message…", "the message box says something else than in today's app");
    check(!(await free()), `on the start ${await free()}`); if (shots) await tab.screenshot({ path: `${shots}/shell-start-${width}.png` });
    for (const [words, title] of [["Add a Suite to get started", "Suites"], ["Connect to a company", "Suites"]]) for (const hand of ["mouse", "key"]) {
      const it = `js/[...document.querySelectorAll(".home-suites button")].find((b) => b.textContent.trim() === ${JSON.stringify(words)})`;
      if (hand === "mouse") await tab.click(it); else await tab.press("Enter", { selector: it });
      await wait(500); check((await tab.evaluate(HEADING)) === title, `${words} by ${hand} does not open ${title}`);
      if (words.startsWith("Connect")) check(/company/i.test(await tab.text(".sp-body")), `${words} by ${hand} does not come to the company`);
      await tab.focus(".sp > header button"); await tab.press("Escape"); await wait(1500);
    }
    await again([SUITE]);
    check(!(await tab.count(".home-suites")), "the invitation stays though a Suite is installed");
    for (const words of SUITE.examples) check((await tab.text(".home-rows")).includes(words), `the example "${words}" is not offered`);
    check(!(await free()), `with examples ${await free()}`); if (shots) await tab.screenshot({ path: `${shots}/shell-start-examples-${width}.png` });
    await tab.click(`js/[...document.querySelectorAll(".home-row")].find((b) => b.textContent.includes("Find my notes"))`); await wait(1200);
    check((await tab.value(BOX)).includes("Find my notes on prices"), "an example does not come into the message box");
  } catch (e) { wrong.push(`stopped: ${e}`); if (shots) await tab.screenshot({ path: `${shots}/shell-start-stopped-${width}.png` }).catch(() => {}); } finally { await tab.close(); }
  return wrong;
}

/** The frame never takes Send or Stop from under a person: it waits for a quiet moment, and while it glides a press in the chat hits nothing; the keys work always. */
export async function calmFrame(browser, { port = 1420, width = 1440, height = 900 } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: "calm frame", url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const up = () => tab.evaluate(`!!document.querySelector(".stage[data-on]")`), asked = (cmd) => tab.evaluate(`window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).length`);
  const emit = async (...all) => { for (const m of all) await tab.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`); };
  const page = (id) => emit({ kind: "toolStart", id, name: "write", intent: null, view: { args: { path: `${id}.md`, content: "# A page\n\nWords.\n" } } }, { kind: "toolEnd", id, name: "write", isError: false, output: "Wrote", view: { args: { path: `${id}.md`, content: "# A page\n\nWords.\n" } } });
  const begin = async () => { await tab.click("button.new-chat"); await wait(900); await tab.fill(BOX, "Write a page"); await tab.press("Enter", { selector: BOX }); await wait(300); await emit({ kind: "agentStart" }); await wait(1500); };
  // The WebView has no pointer that travels without a press: the page is told of its way (pointermove), the presses and keys are real.
  const travel = (x, y) => tab.evaluate(`{ const e = document.elementFromPoint(${x}, ${y}); e.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: ${x}, clientY: ${y} })); 1 }`);
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await tab.evaluate(`window.__mock.handlers.send_prompt = () => new Promise((r) => { window.__end = () => r({ status: "completed", text: null }); }); 1`);
    await begin(); const [x, y] = await tab.place(".send-round");
    await page("one"); for (let i = 0; i < 14; i++) { await travel(x - 420 + i * 30, y - 260 + i * 18); await wait(200); }
    check(!(await up()), "the frame rose while the pointer was on its way to the button");
    await wait(2500); check(!(await up()), "the frame rose while the pointer stood on the message box");
    await travel(width / 2, 120); await wait(700); check(!(await up()), "the frame rose before the pointer had stood still for a second and a half"); await wait(1500);
    check(await up(), "the frame does not rise once the pointer stands still away from the box"); await wait(1600);
    await tab.evaluate(`window.__end(); window.__mock.emit(${JSON.stringify({ kind: "promptResult", id: null, status: "completed", settled: true, error: null })}); 1`);
    await begin(); await travel(width / 2, 120); await page("two");
    for (const letter of "and make it short please") { await tab.press(letter === " " ? "Space" : letter, { selector: BOX }); await wait(110); }
    check(!(await up()), "the frame rose while the person was typing"); check((await tab.value(BOX)) === "and make it short please", `typed: ${await tab.value(BOX)}`);
    const gliding = async () => { for (const end = Date.now() + 5000; Date.now() < end; await wait(15)) if (await tab.evaluate(`document.documentElement.dataset.passage === "talk-work"`)) return true; return false; };
    check(await gliding(), "the frame does not rise after the typing"); await wait(250);
    const stops = await asked("abort_prompt"); const mid = JSON.parse(await tab.evaluate(`JSON.stringify((() => { const r = [...document.querySelectorAll(".send-round")].find((e) => e.offsetParent).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })())`));
    await tab.view.click(...mid); await wait(150); check((await asked("abort_prompt")) === stops && (await asked("queue_message")) === 0, "a press in the middle of the glide did something"); await wait(1600);
    await tab.evaluate(`window.__end(); window.__mock.emit(${JSON.stringify({ kind: "promptResult", id: null, status: "completed", settled: true, error: null })}); 1`);
    await tab.fill(BOX, ""); await begin(); await travel(width / 2, 120); await tab.focus(BOX); await page("three");
    check(await gliding(), "the frame does not rise a third time"); const before = await asked("abort_prompt"); await tab.press("Escape"); await wait(250);
    check((await asked("abort_prompt")) === before + 1, "Escape in the middle of the glide does not stop the AI");
  } catch (e) { wrong.push(`stopped: ${e}`); } finally { await tab.close(); }
  return wrong;
}

/** A chat followed at its newest line stays there, whatever changes its width: the frame, the border, the list, the window. With programs and tables in it: a chat of plain
 *  lines passed while this one was thrown 554 px away (WebKit moves the box by itself, and wide parts get their button only after the new width). */
export async function chatEnd(browser, { port = 1420, width = 1440, height = 900 } = {}) {
  const wrong = [];
  const tab = await browser.open({ name: `end of the chat ${width}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const away = () => tab.evaluate(`(() => { const e = document.querySelector(".chat-open .scroll"); return Math.round(e.scrollHeight - e.clientHeight - e.scrollTop); })()`);
  const end = async (when) => { await wait(1900); const px = await away(); if (Math.abs(px) > 1) wrong.push(`${when}: ${px} px from the end`); if (await tab.count(".jump")) wrong.push(`${when}: "Jump to latest" is offered to somebody who never left`); };
  const emit = async (...all) => { for (const m of all) await tab.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`); };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await tab.evaluate(`window.__mock.handlers.send_prompt = () => new Promise((r) => { window.__end = () => r({ status: "completed", text: null }); }); 1`);
    await tab.click("button.new-chat"); await wait(900); await tab.fill(BOX, "Tell me much"); await tab.press("Enter", { selector: BOX }); await wait(300);
    await emit({ kind: "agentStart" }, ...LONG_TALK);
    await end("the chat stands wide");
    await tab.press("Meta+Alt+b"); await end("the frame came");
    await tab.focus(".divider-line"); for (let i = 0; i < 3; i++) await tab.press("Shift+ArrowRight"); await end("the border moved to the right");
    await tab.focus(".divider-line"); await tab.press("Home"); await end("the border went back");
    await tab.press("Meta+b"); await end("the list closed"); await tab.press("Meta+b"); await end("the list came back");
    await tab.view.resize(width - 160, height - 80); await end("the window got smaller"); await tab.view.resize(width, height); await end("the window got larger");
    await tab.press("Meta+Alt+b"); await end("the frame went");
    // And nobody is held there: who scrolls up stays up, also when new words come.
    await tab.view.scroll(0, -600); await wait(700); await emit({ kind: "assistantDelta", messageId: "late", text: "One more line." }); await wait(400);
    const up = await away(); if (up < 300 || !(await tab.count(".jump"))) wrong.push(`somebody who scrolled up 600 px is ${up} px from the end, "Jump to latest" ${await tab.count(".jump") ? "is" : "is not"} there`);
    // Who reads further up keeps the line they read, whatever changes the width: the letter at the upper edge, as the browser finds it there, stays where it is.
    const TOP = `document.querySelector(".chat-open .scroll").getBoundingClientRect().top`;
    const reads = () => tab.evaluate(`(() => { const box = document.querySelector(".chat-open .scroll"), top = ${TOP}, x = box.querySelector(".col").getBoundingClientRect().left + 8;
      for (let y = top + 4; y < top + 300; y += 4) { const r = document.caretRangeFromPoint(x, y); if (!r || r.startContainer.nodeType !== 3 || !box.contains(r.startContainer) || r.startOffset >= r.startContainer.length) continue; r.setEnd(r.startContainer, r.startOffset + 1); const at = r.getClientRects()[0]; if (at && at.top >= top) { window.__read = r; return Math.round(at.top - top); } } return null; })()`);
    const keeps = async (when, change) => { const y = await reads(); await change(); await wait(1900); const now = await tab.evaluate(`(() => { const r = window.__read; const at = r.startContainer.isConnected && r.getClientRects()[0]; return at ? Math.round(at.top - ${TOP}) : null; })()`); if (y === null || now === null) wrong.push(`reading further up, ${when}: the letter read could not be measured (${y}, ${now})`); else if (Math.abs(now - y) > 30) wrong.push(`reading further up, ${when}: the line read moved ${now - y} px`); if (!(await tab.count(".jump"))) wrong.push(`reading further up, ${when}: pulled to the newest line`); };
    await keeps("the frame came", () => tab.press("Meta+Alt+b"));
    await keeps("the border moved to the right", async () => { await tab.focus(".divider-line"); for (let i = 0; i < 3; i++) await tab.press("Shift+ArrowRight"); });
    await keeps("the border went back", async () => { await tab.focus(".divider-line"); await tab.press("Home"); });
    await keeps("the list closed", () => tab.press("Meta+b")); await keeps("the list came back", () => tab.press("Meta+b"));
    await keeps("the window got smaller", () => tab.view.resize(width - 160, height - 80)); await keeps("the window got larger", () => tab.view.resize(width, height));
    await keeps("the frame went", () => tab.press("Meta+Alt+b"));
  } catch (e) { wrong.push(`stopped: ${e}`); } finally { await tab.close(); }
  return wrong;
}

/** What the host does not say is not shown as a "no": paused, what the AI may do, keys of a server, a microphone that could not be switched off. Pause is pressed on and off by mouse. */
export async function notKnown(browser, { port = 1420, width = 1300, height = 850, shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `unknown-${width}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const all = () => tab.evaluate("document.body.innerText"), says = async (words) => (await all()).includes(words);
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/unknown-${name}-${width}.png` }); };
  const PAUSED = "It is not known whether the AI is paused.", LEVEL = "It is not known what the AI may do on its own.";
  /** The host stops answering these, or answers again. */
  const gone = (...cmds) => tab.evaluate(`(() => { const h = window.__mock.handlers, kept = (window.__kept ??= {}); for (const c of ${JSON.stringify(cmds)}) { kept[c] ??= h[c]; h[c] = () => { throw new Error("no answer"); }; } window.dispatchEvent(new Event("lios-control-changed")); })(); 1`);
  const back = () => tab.evaluate(`Object.assign(window.__mock.handlers, window.__kept ?? {}); 1`);
  const chip = () => tab.evaluate(`document.querySelector("[data-testid=control-chip]").getAttribute("aria-label")`);
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 }); await wait(500);
    const first = await chip();
    await gone("get_ai_paused"); await wait(300);
    check((await chip()) === PAUSED, `nobody knows whether it is paused, the button says "${await chip()}"`); check(await says(PAUSED), "the chat does not say that pausing is unknown"); await shot("paused");
    await back(); await wait(3600); check((await chip()) === first, `it is known again, the button still says "${await chip()}"`); check(!(await says(PAUSED)), "the line stays though it is known again");
    await gone("get_autonomy", "get_autonomy_label"); await wait(300); check((await chip()) === LEVEL, `the level is unknown, the button says "${await chip()}"`);
    // The same on the page Settings, and Pause by mouse: on, off, on, with what it means beside it.
    await gone("get_ai_paused"); await safetyPage(tab); await wait(700);
    const form = await tab.text(".sp"); check(form.includes(PAUSED) && form.includes(LEVEL), "Settings does not say what is unknown"); await shot("settings");
    await back(); await wait(3600); check(!(await tab.text(".sp")).includes("It is not known"), "Settings still says unknown");
    await tab.click("[data-testid=explain]"); await wait(100); check((await tab.text(".sp")).includes("It can read and answer, but nothing is changed"), "what pausing means does not stand beside it");
    const PAUSE = "[role=switch][aria-label^='Pause the AI']";
    // Off and on again by both hands, at every place that has it: the switch, the line over the message box.
    const GO_ON = ".banner.paused button", now = () => tab.evaluate(`document.querySelector("${PAUSE}").getAttribute("aria-checked")`);
    const hand = async (how, at) => { if (how === "mouse") await tab.click(at); else { await tab.focus(at); await tab.press("Space", { selector: at }); } await wait(350); };
    const over = false; // Settings stand beside the chat at every width
    /** A command in the message box, which a page may cover. */
    const say = async (words) => { if (over) { await tab.press("Escape"); await wait(500); } await tab.fill(BOX, words); await wait(150); await tab.press("Escape", { selector: BOX }); await tab.press("Enter", { selector: BOX }); await wait(900); };
    for (const how of ["mouse", "keys"]) for (const [place, at] of [["the same switch", PAUSE], ["the line over the message box", GO_ON]]) {
      if (at === GO_ON && over) continue; // the page lies over the chat there; it is pressed below
      await hand(how, PAUSE); check((await now()) === "true" && (await says("AI is paused. ")), `Pause does not go on by ${how}`);
      if (at === PAUSE && how === "mouse") await shot("pause");
      await hand(how, at); check((await now()) === "false" && !(await says("AI is paused. ")), `${place} does not end the pause by ${how}`);
    }
    if (over) for (const how of ["mouse", "keys"]) {
      await hand(how, PAUSE); await tab.press("Escape"); await wait(500); await hand(how, GO_ON); check(!(await says("AI is paused. ")), `the line over the message box does not end the pause by ${how}`);
      await safetyPage(tab); await wait(700); check((await now()) === "false", "Settings does not know that the pause ended");
    }
    await gone("mcp_keys"); await say("/mcp");
    check(await says("Keys could not be read."), "Tool servers does not say that keys could not be read"); await shot("keys"); await back(); if (over) { await tab.press("Escape"); await wait(500); }
    // The microphone listens; the message box goes because another chat is read; switching off fails.
    await tab.evaluate(`localStorage.setItem(window.__liosDevStorageKey, "1"); window.__kept2 = window.__mock.handlers.engine_command; window.__mock.handlers.engine_command = (a) => { if (a.name === "dictation_start") return null; if (a.name === "dictation_stop") throw new Error("no answer"); return window.__kept2(a); }; window.dispatchEvent(new Event("lios-dev")); 1`); await wait(400);
    await tab.click("button[aria-label=Dictate]"); await wait(400); check((await tab.count("button[aria-label='Stop dictation']")) === 1, "the microphone did not start in the practice window");
    await tab.evaluate(`localStorage.setItem(window.__liosDevStorageKey, "0"); window.dispatchEvent(new Event("lios-dev")); 1`); await wait(500);
    check(await says("The microphone could not be switched off. Quit LiOS-Surf to be sure."), "a microphone that may still be on is not told"); await shot("microphone");
  } catch (e) { wrong.push(`stopped: ${e}`); } finally { await tab.close(); }
  return wrong;
}
