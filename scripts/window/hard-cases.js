// The hard cases of the chat, for `/?mock` with shell-scenes.js loaded before it: __hard("many" | "failed" | "ask3" | "destroy" | "wide" | "think" | "long" | "helpers" | "limit" | "cut" | "code").
// Everything is invented.
(() => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const emit = (m) => window.__mock.emit(m);
  const until = async (f) => { for (let i = 0; i < 100; i++) { const x = f(); if (x) return x; await wait(50); } throw new Error("not there: " + f); };
  let n = 0;
  const begin = async (text) => {
    const box = await until(() => document.querySelector("textarea[aria-label=Message]"));
    document.querySelector("[aria-label='New chat']").click(); await wait(500);
    const el = document.querySelector("textarea[aria-label=Message]");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, text); el.dispatchEvent(new Event("input", { bubbles: true })); await wait(150);
    (await until(() => document.querySelector("[aria-label=Send]:not(:disabled)"))).click(); await wait(150);
    emit({ kind: "agentStart" });
    return box;
  };
  const say = (text) => emit({ kind: "assistantDelta", messageId: `h${++n}`, text });
  const step = (name, args, text, { intent = null, bad = false, details } = {}) => { const id = `t${++n}`; emit({ kind: "toolStart", id, name, intent, view: { args } }); if (text !== undefined) emit({ kind: "toolEnd", id, name, isError: bad, view: { args, result: { content: [{ type: "text", text }], details, isError: bad } } }); return id; };
  const end = (elapsedMs = 92000) => { emit({ kind: "turnTook", elapsedMs, input: 41000, output: 2200, cost: 0.19 }); emit({ kind: "promptResult", id: null, status: "completed", settled: true, error: null }); window.__finish?.(); };
  const ANSWER = "The page is ready. **Corporate Select** pays the most, but its worst year was −4.2%. Long Gilt is hard to justify unless you expect rates to fall.";
  const DIFF = "@@ -4,3 +4,3 @@\n Short Government,0.15%\n-Corporate Select,0.32%\n+Corporate Select,0.38%\n Long Gilt,0.22%";
  const fourteen = () => {
    say("I read what is in the folder first, then check every figure against its source.");
    for (const f of ["short-government.pdf", "corporate-select.pdf", "long-gilt.pdf", "fund-costs-2026.csv", "meeting-notes.md", "last-year.docx"]) step("read", { path: `funds/${f}` }, "Yield 6.42%\nCost a year 0.15%");
    step("grep", { pattern: "0\\.32%" }, "fund-costs-2026.csv:5: Corporate Select,0.32%");
    step("eval", { language: "py", code: "print(7.61-6.42)" }, "1.19", { intent: "Comparing yield, cost and worst year" });
    say("Two of the notes are from last year, so I leave them out.");
    step("web_search", { query: "ten year gilt yield 19 December 2026" }, "4.51%");
    step("write", { path: "bond-funds.docx", content: "Three bond funds" }, "Wrote 1 file");
    for (const c of ["python3 check_figures.py bond-funds.docx", "python3 check_figures.py --sources", "soffice --convert-to pdf bond-funds.docx"]) step("bash", { command: c }, "12 of 12 figures match\nexit 0");
    step("write", { path: "bond-funds.pdf", content: "%PDF" }, "Wrote 1 file");
  };
  const FORM = `<form><h2>Before I write the page</h2><fieldset><legend>Who is it for?</legend><label><input type="radio" name="who" value="client" checked> The client, in plain words</label><label><input type="radio" name="who" value="team"> My team, with the workings</label><label><input type="radio" name="who" value="both"> Both, two pages</label></fieldset><fieldset><legend>What belongs on it?</legend><p>The table alone fills about a third of the page.</p><label><input type="checkbox" name="parts" value="table" checked> The table of the three funds</label><label><input type="checkbox" name="parts" value="worst" checked> The worst year of each</label><label><input type="checkbox" name="parts" value="advice"> What I would do</label></fieldset><fieldset><legend>Anything it must not say?</legend><textarea name="not" placeholder="For example: no names of clients"></textarea></fieldset></form>`;
  window.__hard = async (what, more) => {
    const ask = { many: "Compare the three bond funds and write one page for Thursday.", failed: "Put the costs of the funds into my spreadsheet.", ask3: "Write one page about the three bond funds.", destroy: "Clean up the old drafts in this folder.", wide: "Show me all figures of the three funds side by side, and how you worked out the yield after cost.", think: "Which of the three would you take, and why?", long: "Explain to me what decides the price of a bond, as if I had never heard of it.", helpers: "Read the 40 fact sheets and tell me which funds got more expensive.", limit: "Now do the same for the property funds.", cut: "Go on with the offer for Priya.", pasted: Array.from({ length: 30 }, (_, i) => `${i + 1}. Corporate Select, ${2026 - i}: yield ${(7.6 - i / 10).toFixed(2)}%, cost 0.38%`).join("\n") }[what] ?? "Go on.";
    await begin(ask);
    if (what === "many") { fourteen(); if (more === "running") { const id = `t${++n}`, args = { command: "python3 check_all.py funds/ --every-figure" }; let out = ""; emit({ kind: "toolStart", id, name: "bash", intent: null, view: { args } });
      for (let i = 1; i <= 14; i++) { out += `funds/sheet-${String(i).padStart(2, "0")}.pdf  12 of 12 figures match\n`; emit({ kind: "toolUpdate", id, view: { result: { content: [{ type: "text", text: out }], isError: false } } }); await wait(120); } return; } say(ANSWER); end(); }
    if (what === "failed") {
      step("read", { path: "fund-costs-2026.xlsx" }, "3 rows");
      step("bash", { command: "python3 write_costs.py" }, "Traceback (most recent call last):\n  File \"write_costs.py\", line 3\nModuleNotFoundError: No module named 'openpyxl'", { bad: true, intent: "Writing the costs into the sheet" });
      step("bash", { command: "pip install openpyxl" }, "The user denied this tool call.", { bad: true, intent: "Installing what is missing" });
      say("I could not use the usual way and you did not want me to install anything, so I change the file by hand.");
      step("edit", { path: "fund-costs-2026.csv", input: "x" }, "Changed 1 line", { details: { diff: DIFF } });
    }
    if (what === "ask3") emit({ kind: "dialog", id: "f1", dialog: { type: "form", html: FORM } });
    if (what === "destroy") { step("bash", { command: "ls drafts" }, "14 files"); say("There are 14 drafts from last year, 82 MB. None of them is linked from the page."); emit({ kind: "dialog", id: "d9", dialog: { type: "approval", tool: "bash", detail: "Allow tool: bash\nCommand: rm -r \"drafts/2025\"", options: ["Approve", "Approve bash for this session", "Deny"], toolCallId: null, card: { undoable: false } } }); }
    if (what === "wide") { step("read", { path: "short-government.pdf" }, "Yield 6.42%"); say("Here they are side by side:\n\n| Fund | Yield | Years to run | Cost a year | Worst year | Since |\n|---|--:|--:|--:|--:|--:|\n| Short Government | 6.42% | 1.8 | 0.15% | −0.9% | 2011 |\n| Corporate Select | 7.61% | 3.4 | 0.38% | −4.2% | 2014 |\n| Long Gilt | 7.05% | 9.6 | 0.22% | −7.8% | 2009 |\n\nThe yield after cost is worked out like this:\n\n```python\ndef yield_after_cost(gross: float, cost: float, tax_rate: float = 0.0) -> float:\n    \"\"\"What is left for the client in a year, in percent of the money put in.\"\"\"\n    return (1 + gross / 100) * (1 - cost / 100) * 100 - 100  # cost is taken at the end\n```\n\nSo `7.61%` becomes 7.20%."); end(8200); }
    if (what === "think") { emit({ kind: "thinkingDelta", text: "The question is not which one pays most, but what the money is for. If the client needs it within two years, the length matters more than the yield.\n\nLet me go through them:\n\n- **Short Government**: 1.8 years, worst year −0.9%. Hardly any risk.\n- **Corporate Select**: 1.19 points more, but the worst year was −4.2% and the cost is more than twice as high.\n- **Long Gilt**: 9.6 years. It pays less than Corporate Select and falls hardest when rates rise.\n\nSo Long Gilt only makes sense for somebody who expects rates to fall within the year. I should say this plainly, and I should not pretend to know where rates go.\n\nWhat about the cost? 0.38% against 0.15% is 0.23 points a year. Over three years that is about 0.7% of the money. It is already in the yield after cost.\n\nI would take Short Government for money that is needed soon, and Corporate Select for the rest, not more than a third." }); if (more !== "live") { say("For money you need within two years: **Short Government**. For the rest: Corporate Select, but not more than a third of it."); end(14000); } }
    if (what === "long") { say("A bond is a loan that can be sold on. Three things decide what somebody pays for it today.\n\n## 1. What new loans pay\n\nIf new loans pay more than yours, nobody wants yours at full price. It has to become cheaper until it pays the same.\n\n## 2. How long it still runs\n\nThe longer it runs, the harder it is hit when rates change:\n\n1. **Two years left:** rates rise by one point, the price falls by about 2%.\n2. **Ten years left:** the same rise costs about 8%.\n   - That is why Long Gilt had the worst year.\n   - It is also why it gains most when rates fall.\n\n## 3. Whether the money comes back\n\n> A government that prints its own money pays you back. A company may not.\n\nSo a company has to pay more. The difference is called the *spread*, and it grows when people are afraid.\n\n### What to remember\n\n- Rates up, prices down.\n- Long is riskier than short.\n- A high yield is a warning as well as a gift."); end(9000); }
    if (what === "helpers") {
      step("task", { agent: "task", context: "x", tasks: [{ id: "A" }, { id: "B" }] }, undefined, { intent: "Sending two helpers to read" });
      const h = (id, name, job, status, more) => ({ id, name, agent: "task", job, status, result: null, stopReason: null, retry: null, model: "Sonnet 5", steps: [], tool: null, toolStartedAt: Date.now() - 3000, intent: null, tokens: 18400, cost: 0.06, toolCount: 9, contextTokens: 24000, contextWindow: 200000, elapsedMs: 64000, resultText: null, canStop: true, ...more });
      emit({ kind: "helpers", helpers: [h("a", "Funds A to M", "Read 20 fact sheets and note the cost of each year", "working", { tool: "read", steps: [{ text: "Read allied-income.pdf", failed: false }, { text: "Read bright-bond.pdf", failed: false }] }), h("b", "Funds N to Z", "Read 20 fact sheets and note the cost of each year", "working", { tool: "read", steps: [{ text: "Read north-gilt.pdf", failed: false }] })] });
    }
    if (what === "cut") { step("bash", { command: "ls outbox" }, "offer.pdf\noffer.txt"); emit({ kind: "dialog", id: "c1", dialog: { type: "select", kind: "cut_off", title: "LiOS-Surf asks, not the AI: a step like this was cut off when the program ended. It may already have done its work.\n\nbash: python3 send_offer.py --to priya@example.com \\\n  --file outbox/offer.pdf --subject \"Your offer of 22 December\"\n\nRun it again?", options: ["Yes, run it again", "No, leave it"] } }); }
    if (what === "limit") { step("read", { path: "property-funds.pdf" }, "4 funds"); emit({ kind: "working", key: "retry", text: "Waiting", reason: "work@example.com is at its 5 hour limit", waitMs: 2 * 3600_000 }); emit({ kind: "note", tone: "warning", source: "retry", text: "The 5 hour limit of this account is used up. The work goes on by itself when it is new." }); }
  };
})();
