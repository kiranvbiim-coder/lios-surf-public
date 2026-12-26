// Undo of a change the person worked on after the AI: it asks first, keeps theirs, and says where that is. Run by run-checks.mjs (`undo`).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function undoAsks(browser, { port, width, height, theme, shots }) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: "undo-asks", url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  try {
    const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/${name}.png` }); };
    await tab.waitForText("New chat", { timeout: 15000 });
    await tab.evaluate(`{ document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); const h = window.__mock.handlers; h.send_prompt = () => new Promise(() => {}); window.__undo = [];
      h.can_undo_file_change = () => true;
      h.undo_file_change = (a) => { window.__undo.push(a.sure); if (a.callId === "big") throw "A later change to the same file has to be undone first."; return a.sure ? { state: "done", kept: ["quarterly report (your version).md"] } : { state: "changedSince", what: "quarterly report.md" }; }; } 1`);
    await tab.click("button.new-chat");
    await wait(500);
    await tab.fill("textarea[aria-label=Message]", "Write the quarterly report");
    await tab.press("Enter", { selector: "textarea[aria-label=Message]" });
    await wait(200);
    const emit = async (...all) => { for (const m of all) await tab.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(150); };
    const wrote = (id, path) => [{ kind: "toolStart", id, name: "write", intent: null, view: { args: { path, content: "# Quarterly report\n" } } }, { kind: "toolEnd", id, name: "write", isError: false, view: { result: { content: [{ type: "text", text: `Wrote ${path}` }], isError: false } } }];
    await emit({ kind: "agentStart" }, ...wrote("w1", "quarterly report.md"));
    await tab.click("text/Undo");
    await tab.waitForSelector("[data-testid=undo-ask]");
    check((await tab.text("[data-testid=undo-ask]")).includes("You changed quarterly report.md after the AI did."), "the question names the file");
    check(await tab.evaluate(`document.documentElement.scrollWidth <= innerWidth`), "the question makes the page wider than the window");
    await shot(`undo-ask-${width}-${theme}`);
    await tab.click("text/Keep it as it is");
    check((await tab.count("[data-testid=undo-ask]")) === 0, "Keep closes the question");
    await tab.click("text/Undo");
    await tab.click("text/Undo anyway");
    await tab.waitForText("quarterly report (your version).md");
    check((await tab.evaluate(`window.__undo.join()`)) === "false,false,true", "only the answer to the question is a yes");
    await emit(...wrote("big", "plan.md"));
    await tab.click("text/Undo");
    await tab.waitForText("A later change to the same file has to be undone first.");
    await shot(`undo-done-${width}-${theme}`);
  } catch (e) { wrong.push(String(e)); } finally { await tab.close(); }
  return wrong;
}

/** A change is made, the chat is left and opened again: its Undo is still there, and takes back that very step (24 Dec 2026: it was gone). Opened at rest, as a person comes back,
 *  and once more while another chat works, when it is only read. A file's change and a Suite's; not for what the host says is gone; and an old chat without the number still opens. */
export async function undoComesBack(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: "undo-comes-back", url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (e) => tab.evaluate(e), row = (words) => tab.click(`js/[...document.querySelectorAll(".chat-row .item-main")].find((b) => b.textContent.includes(${JSON.stringify(words)}))`);
  const undos = () => page(`[...document.querySelectorAll(".rail button")].filter((b) => b.textContent.trim() === "Undo" && b.getClientRects().length).length`);
  const press = () => tab.click(`js/[...document.querySelectorAll(".rail button")].find((b) => b.textContent.trim() === "Undo" && b.getClientRects().length)`);
  const asked = () => page(`window.__undo.join()`), open = async (words, there) => { await row(words); await tab.waitForText(there, { timeout: 15000 }); await wait(500); };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`{ const h = window.__mock.handlers, start = h.start_conversation; window.__undo = []; window.__asked = [];
      const step = (toolId, name, args) => ({ role: "tool", text: name, ...(toolId ? { toolId } : {}), view: { args, result: { content: [{ type: "text", text: "Done" }], isError: false } } });
      const file = (id, path) => step(id, "write", { path, content: "# Plan" });
      const chats = { s1: [{ role: "user", text: "Keep the price" }, step("suite1", "mcp__finance_calc_keep_price", { price: 98.4 }), { role: "assistant", text: "The price is kept." }],
        s2: [{ role: "user", text: "Write the plan" }, file(undefined, "old.md"), file("taken", "taken.md"), file("w9", "plan.md"), { role: "assistant", text: "The plan is written." }] };
      h.start_conversation = async (a) => { const r = await start(a); return a.resume ? { ...r, history: chats[a.resume] ?? [] } : r; };
      h.read_chat = (a) => chats[a.sessionId] ?? [];
      h.can_undo_file_change = (a) => { window.__asked.push(a.callId); return a.callId === "w9"; };
      h.can_undo_change = (a) => { window.__asked.push(a.callId); return a.id === "finance" && a.callId === "suite1"; };
      h.undo_file_change = (a) => { window.__undo.push(a.callId); return { state: "done", kept: [] }; };
      h.undo_last_change = (a) => { window.__undo.push(a.id + " " + a.callId); return { state: "done", kept: [] }; }; } 1`);
    await open("Fix the report", "The plan is written.");
    await open("Summarise", "The price is kept.");
    check(await undos() === 1, `the Suite's change offers ${await undos()} Undo`);
    await open("Fix the report", "The plan is written.");
    check(await undos() === 1, `one change can be taken back, ${await undos()} offer it`);
    check((await page(`window.__asked.includes("w9") && window.__asked.includes("taken")`)) === true, "the host is asked for another step than the one that was saved");
    if (shots) await tab.screenshot({ path: `${shots}/undo-back-${width}.png` });
    await press(); await wait(300);
    check(await asked() === "w9", `taken back: ${await asked()}`);
    await open("Summarise", "The price is kept."); await press(); await wait(300);
    check(await asked() === "w9,finance suite1", `taken back: ${await asked()}`);
    // The other chat is at work now, so this one is only read.
    await page(`window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
    await tab.fill("textarea[aria-label=Message]", "Go on"); await tab.press("Enter", { selector: "textarea[aria-label=Message]" }); await wait(300);
    await page(`window.__mock.emit({ kind: "agentStart" }); 1`); await wait(200);
    await open("Fix the report", "The plan is written.");
    check(await undos() <= 1, `while another chat works ${await undos()} offer Undo`);
  } catch (e) { wrong.push(String(e)); } finally { await tab.close(); }
  return wrong;
}
