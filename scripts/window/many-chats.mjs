// A long chat list never moves the window: the list scrolls by itself, and the profile and the message box stay where they are.
// Runs in the browser copy of the window (scripts/window/replay.mjs says how). From an omp eval cell:
// `(await import(".../scripts/window/many-chats.mjs")).manyChats(browser, { port: 1450 })`; returns what was wrong, [] when all held.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function manyChats(browser, { port = 1420, width = 900, height = 600, shot } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `many-chats-${width}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  try {
    await tab.waitForText("New chat", { timeout: 15000 });
    await tab.evaluate(`{ const now = Math.floor(Date.now() / 1000); const list = Array.from({ length: 40 }, (_, i) => ({ id: i ? "m" + i : "live", title: i ? "Chat number " + i : "Which words did my two shell commands print? Name each word you can see in this chat, or say none", modified: now - i * 60, pinned: false })); window.__mock.handlers.list_project_sessions = () => list; window.__mock.handlers.send_prompt = () => new Promise(() => {}); } 1`);
    await tab.click("button.new-chat");
    await wait(800);
    const look = async (when) => {
      const s = JSON.parse(await tab.evaluate(`(() => { const box = (el) => { const r = el?.getBoundingClientRect(); return r ? [Math.round(r.top), Math.round(r.bottom)] : null; }; const list = document.querySelector(".side-scroll"); return JSON.stringify({ rows: document.querySelectorAll(".chat-row").length, app: document.querySelector(".window").scrollTop, page: document.scrollingElement.scrollTop, height: innerHeight, list: [list.clientHeight, list.scrollHeight], places: { Profile: box(document.querySelector(".profile")), logo: box(document.querySelector(".side-head")), message: box(document.querySelector("textarea[aria-label=Message]")) } }); })()`));
      check(s.rows === 40, `${when}: ${s.rows} chats are listed, not 40`);
      check(s.app === 0 && s.page === 0, `${when}: the window is scrolled (${s.app}, ${s.page})`);
      check(s.list[1] > s.list[0] + 200, `${when}: the chat list does not scroll by itself (${s.list})`);
      for (const [name, at] of Object.entries(s.places)) check(at && at[0] >= 0 && at[1] <= s.height, `${when}: ${name} is outside the window (${at} of ${s.height})`);
    };
    await look("at the start");
    // The chat's title and the cost beside it never lie over each other.
    const top = JSON.parse(await tab.evaluate(`(() => { const t = document.querySelector("[data-testid=chat-title]"), c = document.querySelector(".titlebar-side.end"); const b = (e) => { const r = e?.getBoundingClientRect(); return r ? [Math.round(r.left), Math.round(r.right)] : null; }; return JSON.stringify({ title: b(t), cost: b(c), cut: t ? t.scrollWidth > t.clientWidth : false, edge: Math.round(document.querySelector(".titlebar").getBoundingClientRect().right) }); })()`));
    check(top.title && top.cost && top.cost[1] > top.cost[0], `the title or the cost is not shown (${JSON.stringify(top)})`);
    check(top.title && top.cost && top.title[1] < top.cost[0] && top.cost[1] <= top.edge, `the title runs into the cost (${JSON.stringify(top)})`);
    await tab.fill("textarea[aria-label=Message]", "Work through the files");
    await tab.press("Enter", { selector: "textarea[aria-label=Message]" });
    await wait(200);
    const emit = async (...all) => { for (const m of all) await tab.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(200); };
    const text = Array.from({ length: 60 }, (_, i) => `Paragraph ${i} of a long answer.`).join("\n\n");
    await emit({ kind: "agentStart" }, { kind: "assistantDelta", messageId: "a1", text });
    await look("after a long answer");
    await emit({ kind: "dialog", id: "d1", dialog: { type: "approval", tool: "bash", detail: "Allow tool: bash\nCommand: ls", options: ["Approve", "Approve bash for this session", "Deny"], toolCallId: null, card: { undoable: false } } });
    await look("with an approval card");
    if (shot) await tab.screenshot({ path: shot, silent: true });
    await tab.click("text/Deny");
    await wait(300);
    await look("after the card was answered");
  } finally { await tab.close(); }
  return wrong;
}
