// The three states every change of the frame is looked at in, for `/?mock`. Load this file before the page (init script), then call
// __scene("home" | "run" | "ask" | "done" | "film" | "long"). People, funds and figures are invented.
(() => {
  try { localStorage.clear(); localStorage.setItem("lios.opened", "1"); localStorage.setItem("lios.model.last", "Sonnet 5"); } catch { /* about:blank */ }
  const now = Math.floor(Date.now() / 1000), H = 3600, D = 86400;
  const chat = (id, title, ago) => ({ id, title, modified: now - ago, startedAt: "2026-12-22T09:00:00Z" });
  const chats = [chat("a1", "Letter to the tax office", 60), chat("a2", "Seating plan for the dinner", 180), chat("a3", "Budget for the new year", 2 * D), chat("a4", "Notes from the call with Ravi", 2 * D + H), chat("a5", "Rent agreement, second reading", 3 * D), chat("a6", "Names for the new office", 10 * D), chat("a7", "Insurance: what is covered", 13 * D), chat("a8", "Train or plane to Kochi", 20 * D)];
  const PAGE = "# Three bond funds, one page\n\nFor the meeting on Thursday. Figures from the three fact sheets in this folder.\n\n| Fund | Yield | Years to run | Cost a year | Worst year |\n|---|---|---|---|---|\n| Short Government | 6.42% | 1.8 | 0.15% | −0.9% |\n| Corporate Select | 7.61% | 3.4 | 0.38% | −4.2% |\n| Long Gilt | 7.05% | 9.6 | 0.22% | −7.8% |\n\n## What it means\n\n**Corporate Select pays the most, but it is not free.** The extra 1.19 points over Short Government come with a worst year of −4.2%, and it costs more than twice as much to hold.\n\n## What I would ask\n\nLong Gilt pays less than Corporate Select and falls hardest when rates rise. Ask whether anyone in the room expects rates to fall within the year.\n";
  window.__mockHandlers = {
    list_projects: () => [{ id: "p1", name: "Client notes", path: "/Users/demo/Client notes", shown: "~/Client notes", lastUsed: now }],
    list_project_sessions: () => chats,
    list_files: (a) => (a.path ? [] : [["short-government.pdf", 5], ["corporate-select.pdf", 6], ["long-gilt.pdf", 7], ["fund-costs-2026.csv", 2], ["meeting-notes.md", 30]].map(([name, h]) => ({ name, isDir: false, size: 20000, modified: now - h * H }))),
    preview_file: () => ({ kind: "text", text: PAGE, truncated: false }),
    list_modules: () => ({ modules: [] }),
    account_cards: () => [], list_models: () => [{ provider: "fixture", id: "m1", name: "Sonnet 5", reasoning: true }],
    session_view: () => ({ model: { provider: "fixture", id: "m1", name: "Sonnet 5", contextWindow: 200000 }, thinkingLevel: "medium", configuredThinkingLevel: "medium", thinkingLevels: ["off", "low", "medium", "high"], queuedMessages: { steering: [], followUp: [] }, todoPhases: [], sessionId: "live", contextUsage: { tokens: 1100, contextWindow: 200000, percent: 0.55 } }),
    send_prompt: () => new Promise((done) => { window.__finish = () => done({ status: "completed", text: null }); window.__sent?.(); }),
    answer_dialog: () => { window.__answered?.(); return null; },
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f) => { for (let i = 0; i < 100; i++) { const x = f(); if (x) return x; await wait(50); } throw new Error("not there: " + f); };
  const box = () => document.querySelector("textarea[aria-label=Message]");
  const type = (text) => { const el = box(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, text); el.dispatchEvent(new Event("input", { bubbles: true })); };
  const emit = (m) => window.__mock.emit(m);
  const step = (id, name, args, text) => { emit({ kind: "toolStart", id, name, intent: null, view: { args } }); if (text !== undefined) emit({ kind: "toolEnd", id, name, isError: false, view: { args, result: { content: [{ type: "text", text }] } } }); };
  window.__scene = async (what) => {
    await until(box);
    if (what === "home") return;
    // The chat starts when a person types, as in the app.
    if (what === "film") return film();
    if (what === "long") {
      document.querySelector("[aria-label='New chat']").click(); await wait(500); type("Start"); await wait(150);
      (await until(() => document.querySelector("[aria-label=Send]:not(:disabled)"))).click(); await wait(200); emit({ kind: "agentStart" });
      const parts = ["The costs in the list are **per year**. I took them from the fact sheets, page 2, and rounded nothing.\n\n- Short Government is the cheapest\n- Corporate Select pays the most", "```python\nfor fund in funds:\n    net = fund.yield_ - fund.cost\n    print(fund.name, round(net, 2))\n```\nThis is the small program I used.", "| Fund | Yield | Cost |\n|---|---|---|\n| Short Government | 6.42% | 0.15% |\n| Corporate Select | 7.61% | 0.38% |\n| Long Gilt | 7.05% | 0.22% |"];
      for (let i = 0; i < 40; i++) { if (i && i % 5 === 0) emit({ kind: "commandOutput", text: `Part ${i / 5}` }); if (i % 4 === 3) step(`l${i}`, "read", { path: `fact-sheet-${i}.pdf` }, "ok"); emit({ kind: "assistantDelta", messageId: `l${i}`, text: parts[i % 3] }); if (i % 4 === 1) step(`k${i}`, "read", { path: "costs.csv" }, "ok"); }
      return;
    }
    document.querySelector("[aria-label='New chat']").click(); await wait(500);
    type(ASK); await wait(150);
    (await until(() => document.querySelector("[aria-label=Send]:not(:disabled)"))).click(); await wait(150);
    emit({ kind: "agentStart" });
    for (const f of ["short-government", "corporate-select", "long-gilt"]) step(`r-${f}`, "read", { path: `${f}.pdf` }, "Yield 6.42%");
    step("b0", "bash", { command: "python3 compare.py" }, "ok");
    if (what === "run") { emit({ kind: "toolDraft", id: "w1", name: "write", args: JSON.stringify({ path: "bond-funds.md", content: PAGE }).slice(0, -120), done: false }); return; }
    step("w1", "write", { path: "bond-funds.md", content: PAGE }, "Wrote bond-funds.md");
    if (what === "ask") return question();
    say("m3"); end();
  };
  const ASK = "Compare the three bond funds and write one page for Thursday.";
  const say = (id) => emit({ kind: "assistantDelta", messageId: id, text: "The page is ready. Corporate Select pays the most, but its worst year was −4.2%." });
  const end = () => { emit({ kind: "promptResult", id: null, status: "completed", settled: true, error: null }); window.__finish?.(); };
  const question = () => {
    emit({ kind: "toolStart", id: "e1", name: "edit", intent: null, view: { args: { path: "fund-costs-2026.csv", edits: [{ old_text: "Corporate Select        0.32%", new_text: "Corporate Select        0.38%" }] } } });
    emit({ kind: "dialog", id: "d1", dialog: { type: "approval", tool: "edit", detail: "Allow tool: edit\nPath: fund-costs-2026.csv", options: ["Approve", "Approve edit for this session", "Deny"], toolCallId: "e1", card: { undoable: true } } });
  };
  // The whole story in the time of the supervisor's film. The hand (typing, Send, Yes, the next words) is the driver's; here is only what the engine says.
  window.__sent = null; window.__answered = null;
  const film = async () => {
    await new Promise((r) => { window.__sent = r; });
    emit({ kind: "agentStart" }); await wait(1300);
    for (const f of ["short-government", "corporate-select", "long-gilt"]) { step(`r-${f}`, "read", { path: `${f}.pdf` }, "Yield 6.42%"); await wait(180); }
    emit({ kind: "toolStart", id: "b0", name: "bash", intent: null, view: { args: { command: "python3 compare.py" } } }); await wait(500);
    emit({ kind: "toolEnd", id: "b0", name: "bash", isError: false, view: { result: { content: [{ type: "text", text: "ok" }] } } });
    const args = JSON.stringify({ path: "bond-funds.md", content: PAGE });
    for (let n = 60; n < args.length; n += 26) { emit({ kind: "toolDraft", id: "w1", name: "write", args: args.slice(0, n), done: false }); await wait(90); }
    step("w1", "write", { path: "bond-funds.md", content: PAGE }, "Wrote bond-funds.md"); await wait(1500);
    await new Promise((r) => { window.__answered = r; question(); });
    emit({ kind: "toolEnd", id: "e1", name: "edit", isError: false, view: { result: { content: [{ type: "text", text: "Changed fund-costs-2026.csv" }], details: { diff: "-5|Corporate Select        0.32%\n+5|Corporate Select        0.38%" } } } }); await wait(500);
    say("m3"); await wait(300); end();
  };
})();
