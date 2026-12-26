// The rows of docs/design/SHELL-MAP.md, section 4 and the width of the conversation (1): the result, the changes, the files, the pages Suites bring. By mouse and by keys.
import { rig, wait, HANDS } from "./rows-lib.mjs";

const NOTES = "# Notes\n\n" + "A line that says something about the notes. ".repeat(8);
const start = (id, name, args) => ({ kind: "toolStart", id, name, intent: null, view: { args } });
const end = (id, name, text, more = {}) => ({ kind: "toolEnd", id, name, isError: false, view: { result: { content: [{ type: "text", text }], isError: false } }, ...more });
const STAGE = ".stage", tabAt = (words) => `js/[...document.querySelectorAll(".stage-tab")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(words)}))`;

export const work = (browser, at) => rig(browser, { ...at, name: "rows-work" }, async (r) => {
  const { tab, page, calls, forget, emit, host, button, press, asks, says, heading, chosen, free, toChat, shot, part, check, width } = r, BOX = "textarea[aria-label=Message]";
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  await toChat(); await host(`{ send_prompt: () => new Promise((r) => { window.__end = r; }), list_files: (a) => (a.path === "drafts" ? [{ name: "old.md", isDir: false }] : [{ name: "drafts", isDir: true }, { name: "report.txt", isDir: false }, { name: "photo.png", isDir: false }, { name: "clip.mp4", isDir: false }, { name: "notes.md", isDir: false }]), preview_file: (a) => (/png$/.test(a.path) ? { kind: "image", mime: "image/png", base64: "${PNG}" } : { kind: "text", text: "contents of " + a.path, truncated: false }) }`);
  const run = async (asked, events, after) => { await free(); await tab.fill(BOX, asked); await tab.press("Enter", { selector: BOX }); await wait(250); await emit({ kind: "agentStart" }, ...events); await after?.(); await emit({ kind: "assistantDelta", messageId: asked, text: "Here it is." }, { kind: "promptResult", id: null, status: "completed", settled: true, error: null }); await page(`window.__end({ status: "completed", text: null }); 1`); await wait(700); };
  const stage = async () => { await free(); if (!(await tab.count(".stage[data-on]"))) { await tab.press("Meta+Alt+b"); await wait(600); } };
  const go = async (how, words) => { await stage(); const NOW = `document.querySelector(".stage-tab[aria-selected=true]")?.textContent.trim().startsWith(${JSON.stringify(words)})`; if (await page(NOW)) return; if (how === "mouse") await press("mouse", tabAt(words)); else { await tab.focus(".stage-tab[tabindex='0']"); for (let i = 0; i < 9 && !(await page(NOW)); i++) { await tab.press("ArrowRight"); await wait(150); } } if (!(await page(NOW))) throw new Error(`the tab ${words} is not reached by ${how}`); await wait(300); };

  await part("4 The result", async () => {
    await run("Look at the figures", [start("r1", "read", { path: "report.txt" }), end("r1", "read", "figures", { sources: [{ name: "Year report 2026", asOf: "2026-12-31", url: "https://example.com/report" }] })]);
    await stage(); await shot("result"); const IN = "[data-testid=result]";
    for (const how of HANDS) { await go(how, "Changes"); await go(how, "Result"); check(await says("Look at the figures", IN) && (await says("Based on", IN)) && (await says("No file was made or changed.", IN)), `4 The result by ${how}: ${(await tab.text(STAGE)).slice(0, 160)}`); }
    await asks("4 The result, a source", `js/[...document.querySelectorAll('${IN} [aria-label="Based on"] button')].find((b) => b.textContent.includes("Year report"))`, "open_link", { url: "https://example.com/report" });
    for (const how of HANDS) { await go("mouse", "Result"); await forget(); await press(how, `js/[...document.querySelectorAll('${IN} [aria-label="Based on"] button')].find((b) => b.textContent.includes("report.txt"))`); await wait(300); check((await chosen(STAGE))?.startsWith("Files") && (await says("contents of report.txt", ".preview")), `4 The result, a file it was based on by ${how}: ${await chosen(STAGE)}`); }
    for (const how of HANDS) { await go(how, "Sources"); check(await says("Year report 2026", "[data-testid=sources-tab]") && (await says("report.txt", "[data-testid=sources-tab]")), `4 The result, Sources by ${how}`); }
  });
  await part("4 The result with a file made", async () => {
    await run("Make a table", [start("w0", "write", { path: "table.csv", content: "a,b\n1,2" }), end("w0", "write", "Wrote table.csv")]); await go("mouse", "Result"); const IN = `[data-testid=result] [aria-label="Files made"]`; check(await says("table.csv", IN), `4 The result, Files made: ${(await tab.text(STAGE)).slice(0, 160)}`);
    await asks("4 The result, Open", button("Open", IN), "open_project_file", { projectId: "p1", path: "table.csv" }); await asks("4 The result, Show in folder", button("Show in folder", IN), "reveal_project_file", { projectId: "p1", path: "table.csv" });
    for (const how of HANDS) { await go("mouse", "Result"); await press(how, button("See what changed", IN)); check((await chosen(STAGE))?.startsWith("Changes") && (await tab.count("[data-testid=changes]")) === 1, `4 The result, See what changed by ${how}: ${await chosen(STAGE)}`); }
  });
  await part("4 The finished thing", async () => {
    // Work that took a while: the clock of the page is put on.
    await page(`{ const own = Date.now; window.__later = 0; Date.now = () => own() + window.__later; } 1`);
    for (const how of HANDS) {
      await go("mouse", how === "mouse" ? "Result" : "Page"); await run(`Write the notes by ${how}`, [start(`w${how}`, "write", { path: `notes-${how}.md`, content: NOTES }), end(`w${how}`, "write", "Wrote it")], () => page("window.__later += 25000; 1")); if (!(await tab.count("[data-testid=done]"))) await stage(); await wait(500);
      if (!(await tab.count("[data-testid=done]"))) { check(false, `4 The finished thing by ${how}: it does not stand there; the frame shows ${await chosen(STAGE)}`); continue; } await shot("done");
      await forget(); await press(how, button("Open", "[data-testid=done]")); check((await calls("open_project_file"))[0]?.path === `notes-${how}.md`, `4 The finished thing, Open by ${how}: ${JSON.stringify(await calls("open_project_file"))}`); await press(how, button("Show the page", "[data-testid=done]")); check((await tab.count("[data-testid=done]")) === 0 && (await tab.count("[data-testid=page]")) === 1, `4 The finished thing, Show the page by ${how}`);
    }
  });
  await part("4 Changes", async () => {
    await go("mouse", "Changes"); const IN = "[data-testid=changes]"; await shot("changes"); for (const f of ["notes-keys.md", "notes-mouse.md", "table.csv"]) check(await says(f, IN), `4 Changes: ${f} is not in the list`); check(await says("A line that says something", IN), "4 Changes: the newest does not show what it changed");
    const FOLD = `js/[...document.querySelectorAll("${IN} .k-fold-head")].find((b) => b.textContent.includes("table.csv"))`; for (const how of HANDS) { const now = () => tab.inPage(FOLD, `return el.getAttribute("aria-expanded");`), was = await now(); await press(how, FOLD); check((await now()) !== was && (await says("1,2", IN)) === (was === "false"), `4 Changes, a file by ${how}: ${was} became ${await now()}`); }
    for (const how of HANDS) for (const [words, title] of [["Go back to an earlier state", "History"], ["Git", "Git"]]) { await go("mouse", "Changes"); await press(how, button(words, IN)); check((await heading()) === title, `4 Changes, ${words} by ${how} opens ${await heading()}`); }
    await emit({ kind: "changed", suite: "LiOS Finance", text: "Saved a scenario." }).catch(() => {});
  });
  await part("4 The files of the folder", async () => {
    await run("Write the letter", [start("w9", "write", { path: "letter.md", content: "# Letter" }), end("w9", "write", "Wrote it")]); await go("mouse", "Files"); await shot("files"); check(await says("contents of letter.md", ".preview"), `4 A file just written is not shown at once: ${(await tab.text(".files")).slice(0, 160)}`);
    for (const how of HANDS) {
      await go(how, "Files"); const row = (words) => `js/[...document.querySelectorAll(".tree-row")].find((b) => b.textContent.includes("${words}"))`; await press(how, row("report.txt")); check(await says("contents of report.txt", ".preview"), `4 Files, a text by ${how}`);
      await press(how, row("photo.png")); await wait(200); check((await tab.count(".preview img[src^='data:image/png']")) === 1, `4 Files, a picture by ${how}`); await forget(); await press(how, row("clip.mp4")); await wait(400); check((await calls("project_video")).length > 0 && ((await tab.count(".preview video")) > 0 || (await says("cannot play this video. Use Open", ".preview"))), `4 Files, a video by ${how}: asked ${(await calls("project_video")).length} times, ${(await tab.text(".preview")).slice(0, 120)}`);
      await forget(); await press(how, row("drafts")); await wait(250); check((await says("old.md", ".tree")) && (await calls("list_files"))[0]?.path === "drafts", `4 Files, a folder by ${how}`); await press(how, row("drafts")); check(!(await says("old.md", ".tree")), `4 Files, a folder again by ${how}`);
      await press(how, button("Close", ".preview")); check((await tab.count(".preview")) === 0, `4 Files, Close by ${how}`); await press("mouse", row("report.txt"));
    }
    await asks("4 Files, Open", button("Open", ".preview"), "open_project_file", { projectId: "p1", path: "report.txt" }); await asks("4 Files, Show in folder", button("Show in folder", ".preview"), "reveal_project_file", { projectId: "p1", path: "report.txt" });
  });
  await part("4 Pages a Suite brings", async () => {
    const html = `<body style="margin:0"><button style="width:200px;height:80px" onclick="parent.postMessage({lios:1,type:'call',id:7,tool:'add_note',args:{text:'x'}},'*')">Save</button><script>addEventListener("message",(e)=>{if(e.data.type==="reply")document.querySelector("button").textContent=e.data.text})</script>`;
    await host(`{ list_panels: () => [{ suiteId: "notes", suite: "Notes", screenId: "main", title: "My notes", url: ${JSON.stringify(`data:text/html,${encodeURIComponent(html)}`)} }], panel_call: () => ({ ok: true, text: "Saved" }) }`); await page(`window.dispatchEvent(new Event("focus")); 1`); await wait(400);
    for (const how of HANDS) { await go("mouse", "Files"); await go(how, "My notes"); await wait(500); check((await tab.count("[data-testid=suite-panel]")) === 1, `4 A Suite's page by ${how}`); } await shot("suite-page");
    // The page stands in its own frame, so it is pressed by its place.
    await forget(); const [x, y] = JSON.parse(await page(`JSON.stringify((({ x, y }) => [Math.round(x + 60), Math.round(y + 40)])(document.querySelector("[data-testid=suite-panel]").getBoundingClientRect()))`)); await tab.view.click(x, y); await wait(500); const got = await calls("panel_call"); check(got.length === 1 && JSON.stringify(got[0]).includes("add_note"), `4 A Suite's page: its button asks the host ${JSON.stringify(got)}`);
  });
  await part("1 Width of the conversation", async () => {
    await stage(); await go("mouse", "Files");
    const LINE = "[role=separator]"; if (width < 900) return; // the work stands over the chat, there is no width to choose
    if (!(await page(`[...document.querySelectorAll("${LINE}")].some((e) => e.getClientRects().length)`))) { check(false, "1 Width: no line to take it by"); return; }
    const now = () => page(`document.querySelector("${LINE}").getAttribute("aria-valuenow")`), was = await now(); await tab.press("ArrowRight", { selector: LINE }); await wait(250); const wider = await now(); check(Number(wider) !== Number(was), `1 Width by keys: ${was} stays ${wider}`);
    const [x, y] = await tab.place(LINE); await tab.view.click(x, y, { clickCount: 2 }); await wait(300); check((await now()) === was, `1 Width, back by a double click: ${await now()}, not ${was}`);
  });
});
