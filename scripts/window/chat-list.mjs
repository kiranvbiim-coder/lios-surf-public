// The chat list by keyboard: workspace, open, rename, pin, fork, export, delete and find (rows W1, S1 to S7, G19, G29 of docs/design/PARITY-TABLE.md).
// Runs in the browser copy of the window (`npm run check:window list`); returns what was wrong, each line starting with its row.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function chatList(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `chat-list-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const shot = async (name) => { await wait(200); if (shots) await tab.screenshot({ path: `${shots}/list-${name}-${width}-${theme}.png` }); };
  const asked = async (cmd) => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => c.args))`));
  const rows = () => page(`[...document.querySelectorAll(".chat-row .item-main")].map((b) => b.textContent.trim()).join("|")`);
  /** Opens a chat's menu and chooses in it, with keys only. */
  const choose = async (chat, item) => {
    await tab.press("Enter", { selector: `[aria-label=${JSON.stringify(`Options for ${chat}`)}]` }); await wait(150);
    if (item) { await tab.press("Enter", { selector: `[role=menuitem][aria-label=${JSON.stringify(item)}]` }); await wait(250); }
  };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); 1`);

    await choose("Fix the report"); await shot("1-menu");
    check(await page(`[...document.querySelectorAll(".row-menu [role=menuitem]")].map((b) => b.textContent).join("|")`) === "Rename|Pin|Fork: carry on in a copy|Export as a web page|Delete", "S3-S7: the menu's entries are not as expected");
    check(await page(`(() => { const r = document.querySelector(".row-menu").getBoundingClientRect(); const seen = [...document.querySelectorAll(".row-menu [role=menuitem]")].every((b) => { const q = b.getBoundingClientRect(); return document.elementFromPoint(q.left + 8, q.top + q.height / 2) === b; }); return seen && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`), "S3-S7: an entry of the menu cannot be seen");
    await tab.press("Escape", { selector: ".row-menu [role=menuitem]" }); await wait(100);
    check(await tab.count(".row-menu") === 0, "S3-S7: Escape does not close the menu");

    await choose("Fix the report", "Rename"); await tab.fill("input[aria-label='Chat name']", "Thrown away"); await tab.press("Escape"); await wait(200);
    check((await asked("rename_session")).length === 0 && (await rows()).includes("Fix the report"), "S3/G19: Escape renamed the chat");
    await choose("Fix the report", "Rename"); await tab.fill("input[aria-label='Chat name']", "Quarterly report"); await shot("2-rename"); await tab.press("Enter"); await wait(300);
    check((await asked("rename_session"))[0]?.title === "Quarterly report" && (await rows()).includes("Quarterly report"), "S3/G19: Enter did not rename the chat");

    await choose("Quarterly report", "Pin"); await shot("3-pinned");
    check((await asked("pin_session"))[0]?.on === true && (await page(`document.querySelector(".side-scroll").innerText`)).indexOf("Pinned") >= 0 && (await rows()).startsWith("Quarterly report"), "S4: a pinned chat does not stand first under Pinned");
    await choose("Quarterly report", "Unpin");
    check((await asked("pin_session"))[1]?.on === false && !(await page(`document.querySelector(".side-scroll").innerText`)).includes("Pinned"), "S4: Unpin did not take it back");

    await tab.fill("[aria-label='Find a chat']", "quarter"); await wait(500); await shot("4-find");
    check((await page(`document.querySelector(".side-scroll").innerText`)).includes("Results") && await tab.count(".hit") === 1, "S6: the chat is not found by a word of it");
    await tab.fill("[aria-label='Find a chat']", "nothing like it"); await wait(500);
    check((await page(`document.querySelector(".side-scroll").innerText`)).includes("Nothing found"), "S6: an empty result says nothing");
    await tab.fill("[aria-label='Find a chat']", ""); await wait(400);

    await tab.press("Enter", { selector: ".chat-row .item-main" }); await wait(900);
    check((await asked("start_conversation"))[0]?.resume, "S1: Enter on a chat does not open it");
    await choose("Quarterly report", "Fork: carry on in a copy"); await wait(900);
    check((await asked("fork_chat")).length === 1 && (await asked("start_conversation")).at(-1)?.resume === "s2", "S2: the chat was not opened and copied");
    check((await page(`document.querySelector(".chat-row .item-main.on, .chat-row .item-main.active, .chat-row [aria-current]")?.textContent ?? "none"`)).includes("Copy of"), "S2: the copy is not the open chat in the list");
    await choose("Quarterly report", "Export as a web page"); await wait(300); await shot("5-exported");
    check((await page(`document.querySelector("main").innerText`)).includes("Downloads"), "S7: nothing says where the page was saved");

    await choose("Summarise the files", "Delete"); await shot("6-delete");
    check((await asked("delete_session")).length === 0 && (await page(`document.querySelector(".row-menu").innerText`)).includes("goes to the Trash"), "S5: Delete did not ask first");
    await tab.press("Enter", { selector: "[role=menuitem][aria-label='Keep it']" }); await wait(200);
    check((await asked("delete_session")).length === 0 && (await rows()).includes("Summarise"), "S5: Keep it did not keep it");
    await choose("Summarise the files", "Delete"); await tab.press("Enter", { selector: "[role=menuitem][aria-label='Yes, delete']" }); await wait(400);
    check((await asked("delete_session"))[0]?.sessionId === "s1" && !(await rows()).includes("Summarise"), "S5: Yes did not delete it");

    await tab.press("Enter", { selector: ".ws-button" }); await wait(200); await shot("7-workspaces");
    check(await tab.count(".ws-folder") >= 2 && await tab.count(".ws-folder[aria-current=true]") === 1, "W1/G26: the folders are not listed with the current one marked");
    await tab.press("Enter", { selector: ".ws-folder:not([aria-current])" }); await wait(500);
    check(await page(`document.querySelector(".ws-button").getAttribute("aria-label")`) !== "Workspace: alpha", "W1/G26: choosing a folder did not change the workspace");
  } catch (e) { wrong.push(`stopped: ${e}`); await shot("stopped"); }
  finally { await tab.close(); }
  return wrong;
}
