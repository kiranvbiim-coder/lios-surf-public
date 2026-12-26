// Nothing sticks out: labels in the Library, results of a chat search, Git, tool servers, the saved steps and the session tree keep inside the sheet
// or column they stand in, and no list has a second scroll bar of its own. Runs in the browser copy of the window (`npm run check:window edges`).
import { profile } from "./places.mjs";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LONG = "A very long name for a chat about the yearly report that nobody will ever read to its end in a narrow column";

export async function edges(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `edges-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const json = async (expression) => JSON.parse(await page(`JSON.stringify(${expression})`));
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/edges-${name}-${width}-${theme}.png` }); };
  /** What of `inner` reaches over the left or right edge of `box`, by more than a hair. */
  const over = (box, inner) => json(`(() => { const b = document.querySelector(${JSON.stringify(box)})?.getBoundingClientRect(); if (!b) return ["${"nothing to measure"}"]; return [...document.querySelectorAll(${JSON.stringify(inner)})].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > b.right + 1 || r.left < b.left - 1); }).map((e) => (e.getAttribute("aria-label") ?? e.innerText ?? e.placeholder).slice(0, 30) + " " + Math.round(e.getBoundingClientRect().right - b.right)); })()`);
  const close = async () => { await page(`document.activeElement?.blur(); 1`); await tab.press("Escape"); await wait(200); await tab.clickIfThere(".sp > header button:last-child"); await wait(200); };
  const command = async (name) => { await tab.fill(".composer textarea, .dock textarea", `/${name}`); await tab.press("Enter"); await wait(150); if (!(await tab.count("[role=dialog]"))) await tab.press("Enter"); await wait(600); };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); { const h = window.__mock.handlers;
      h.search_project_sessions = () => Array.from({ length: 30 }, (_, i) => ({ id: "h" + i, title: i % 2 ? ${JSON.stringify(LONG)} : "Report", snippet: i % 3 ? "… the word report in the middle of a longer line of the chat that goes on …" : "", modified: 1790000000 }));
      h.library_view = () => ({ line: null, packs: [], learned: [], outsideFrom: "npm", items: Array.from({ length: 6 }, (_, i) => ({ kind: i < 3 ? "agent" : "skill", name: i ? "reviewer-" + i : ${JSON.stringify(LONG.replaceAll(" ", "-").toLowerCase())}, description: "Reads a file and says what is wrong with it.", badge: ["builtIn", "yours", "checked"][i % 3], on: i % 2 === 0, canChangeFiles: true, hasScripts: true, domain: "", pack: null, covered: false, waiting: false, origin: null, missing: false })), problem: null, otherApps: null });
      h.git_status = () => ({ repo: true, branch: "main", changes: [{ path: "a/very/long/way/to/a/file/that/has/a/long/name/of/its/own/report-of-the-year.txt", kind: "M", staged: false, isNew: false, was: null }, { path: "b.md", kind: "A", staged: true, isNew: true, was: null }], recent: [] });
      h.history_view = () => ({ enabled: true, reason: null, steps: Array.from({ length: 30 }, (_, i) => ({ id: "s" + i, time: 1790000000 - i * 600, label: "Wrote the report", title: "Wrote the report", files: [{ path: "docs/report-" + i + ".md", change: "changed" }, { path: "docs/b.md", change: "added" }], moreFiles: 2, kind: "turn" })) }); } 1`);
    await tab.fill("[aria-label='Find a chat']", "report"); await wait(700); await shot("search");
    const rows = await json(`[...document.querySelectorAll(".hit")].map((r) => [Math.round(r.offsetHeight), r.scrollWidth - r.clientWidth])`);
    check(rows.length === 30 && rows.every(([h, w]) => h === 38 && w <= 0), `found chats: heights and overrun ${JSON.stringify(rows.slice(0, 3))}`);
    check((await page(`(() => { const s = document.querySelector(".side-scroll"); return s.scrollWidth - s.clientWidth; })()`)) <= 0, "the found chats scroll sideways");
    check((await page(`document.querySelectorAll(".hit mark").length`)) > 0, "the word that was looked for is not marked");
    await tab.fill("[aria-label='Find a chat']", ""); await wait(300);

    await profile(tab, "Library"); await wait(700); await shot("library");
    const tall = await json(`[...document.querySelectorAll(".lib-row .k-badge")].map((b) => Math.round(b.offsetHeight))`);
    check(tall.length > 0 && Math.max(...tall) <= 24, `a label in the Library is ${Math.max(...tall)} high`);
    check(!(await over(".sp-body", ".sp-body *")).length, `the Library sticks out: ${await over(".sp-body", ".sp-body *")}`);
    await close();

    await tab.click("button.new-chat"); await wait(900);
    await command("git"); await shot("git");
    check((await tab.count(".git textarea")) === 1, "Git did not open");
    for (const [box, inner] of [[".git", ".git textarea, .git button, .git label"], [".stage .k-body", ".git, .git section"]]) check(!(await over(box, inner)).length, `Git: over the edge of ${box}: ${await over(box, inner)}`);
    await close();
    await command("mcp"); await tab.click(`js/[...document.querySelectorAll(".sp button")].find((b) => /^add/i.test(b.innerText))`); await wait(400); await shot("servers");
    check((await tab.count(".server-add")) === 1 && !(await over(".server-add", ".server-add input, .server-add select")).length, `servers: ${await over(".server-add", ".server-add input, .server-add select")}`);
    check(await page(`(() => { const r = [...document.querySelectorAll(".server-add label")].map((l) => l.getBoundingClientRect()), f = [...document.querySelectorAll(".server-add label > :is(input, select)")].map((l) => l.getBoundingClientRect()); return f.every((x) => r.some((y) => x.left >= y.left - 1 && x.right <= y.right + 1)); })()`), "a server field is wider than its column");
    await close();

    await command("tree"); await shot("tree");
    check((await tab.count("[data-testid=tree-picker]")) === 1, "the session tree did not open");
    check(!(await over(".picker", ".picker-bar button, .picker-tabs, .picker-field")).length, `session tree over the edge: ${await over(".picker", ".picker-bar button, .picker-tabs, .picker-field")}`);
    check(await page(`(() => { const r = document.querySelector(".picker-bar .confirm")?.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t?.closest(".picker-bar .confirm"); })()`), "the main button of the session tree cannot be pressed");
    await close();

    await tab.click("[data-testid=files-button]"); await wait(500); await tab.click("text/History"); await wait(600); await shot("history");
    const list = await json(`(() => { const l = document.querySelector("ul.history-list"), f = l?.querySelector("ul li"); return l && { own: getComputedStyle(l).overflowY, line: getComputedStyle(f).borderBottomWidth, marks: getComputedStyle(f).listStyleType, bottom: document.querySelector(".history").getBoundingClientRect().bottom }; })()`);
    check(list && list.own === "visible" && list.line === "0px" && list.marks === "none" && list.bottom > 0 && await page(`(() => { const turns = []; for (let e = document.querySelector("ul.history-list"); e; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight) turns.push(e); const [b] = turns; return turns.length === 1 && b.getBoundingClientRect().bottom <= innerHeight && b.scrollWidth <= b.clientWidth; })()`), `saved steps: ${JSON.stringify(list)}`);
  } catch (e) { wrong.push(`the check itself failed: ${String(e).slice(0, 300)}`); } finally { await tab.close(); }
  return wrong;
}
