// Several chats at work: leaving one that works, a question in one that is not on the screen, one that is done there, the limit, the message that waits, and the
// way back. Runs in the browser copy of the window; the host half is made up (src/fixtures/mock.ts, `&several=2`).
import { dots } from "./places.mjs";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = ".chat-open textarea[aria-label=Message]";
/** Two chats at work, the second in front, and a third message that waits. What each part of the checks begins with. */
async function begin(browser, { port, width, height, name }) {
  const tab = await browser.open({ name: `${name}-${width}`, url: `http://127.0.0.1:${port}/?mock&several=2`, viewport: { width, height } }), page = (e) => tab.evaluate(e);
  const emitTo = async (run, ...all) => { for (const m of all) await page(`window.__mock.emitTo(${run}, ${JSON.stringify(m)}); 1`); await wait(350); };
  await tab.waitForSelector(".chat-row", { timeout: 15000 });
  await page(`{ const h = window.__mock.handlers; window.__sent = []; window.__end = {}; h.send_prompt = (a) => { window.__sent.push([a.run, a.message]); return new Promise((r) => { window.__end[a.run] = () => r({ status: "completed", text: null }); }); }; } 1`);
  for (const [run, words] of [[1, "Alpha: price the portfolio"], [2, "Beta: write the letter"]]) {
    await tab.click(`js/document.querySelector("[aria-label='New chat']")`); await wait(800); await tab.fill(BOX, words); await tab.press("Enter", { selector: BOX }); await wait(300);
    await emitTo(run, { kind: "agentStart" }, { kind: "assistantDelta", messageId: `m${run}`, text: `${words.split(":")[0].toUpperCase()} answers.` });
  }
  const wants = async (words) => { await tab.click(`js/document.querySelector("[aria-label='New chat']")`); await wait(900); await page(`[...document.querySelectorAll("textarea[aria-label=Message]")].find((e) => e.offsetParent).id = "free-box"; 1`); await tab.fill("#free-box", words); await tab.press("Enter", { selector: "#free-box" }); await wait(300); };
  const list = async () => { if (!(await tab.count(".side-foot"))) { await tab.click("[data-testid=list-button]"); await wait(400); } };
  const row = async (title) => { await list(); await tab.click(`js/[...document.querySelectorAll(".chat-row .item-main")].find((b) => b.textContent.includes(${JSON.stringify(title)}))`); await wait(900); };
  const over = async (run, status = "completed", error = null) => { await page(`window.__end[${run}]?.(); 1`); await emitTo(run, { kind: "promptResult", id: null, status, settled: true, error }); await wait(1200); };
  const visible = () => page(`[...document.querySelectorAll("main .scroll")].filter((e) => e.offsetParent).map((e) => e.innerText).join("|")`);
  return { tab, page, emitTo, wants, row, over, visible, sent: async () => JSON.parse(await page("JSON.stringify(window.__sent)")), news: () => page(`document.querySelector(".chat-news")?.innerText ?? ""`) };
}
/** Whoever reads is not disturbed; paused means paused; what broke off says so. */
export async function severalQuiet(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  let w = await begin(browser, { port, width, height, name: "several-quiet" });
  try {
    check((await w.visible()).split("Two chats work in this folder").length === 2, "the second chat in a folder does not say, once, that commands can cross");
    await w.wants("Gamma: plan the week"); await w.row("Beta: write");
    check((await w.visible()).includes("BETA answers") && (await w.news()).includes("Waits"), `back in the chat at work nothing says that a message waits: "${await w.news()}"`);
    await w.over(2);
    const sent = await w.sent();
    check(sent.length === 3 && sent[2][1].startsWith("Gamma") && sent[2][0] === 3, `the message did not go when the chat in front was done: ${JSON.stringify(sent)}`);
    check((await w.visible()).includes("BETA answers") && !(await w.visible()).includes("Gamma"), "the chat somebody was reading was taken from the screen");
    if (shots) await w.tab.screenshot({ path: `${shots}/several-reads-on-${width}.png` });
    await w.over(1, "error", "The connection broke.");
    check((await w.news()).includes("Broke off"), `a chat that broke off unseen is called: "${await w.news()}"`);
  } catch (e) { wrong.push(String(e).slice(0, 300)); } finally { await w.tab.close?.(); }
  w = await begin(browser, { port, width, height, name: "several-paused" });
  try {
    await w.wants("Gamma: plan the week");
    await w.page(`window.__mock.flags.paused = true; window.dispatchEvent(new Event("lios-control-changed")); 1`); await wait(800);
    await w.over(1);
    check((await w.sent()).length === 2, "a message that waited was sent while the AI is paused");
    check((await w.page(`document.querySelector("[data-testid=waits-for-room]")?.innerText ?? ""`)).includes("paused"), "it does not say that it waits for the pause to end");
    await w.page(`window.__mock.flags.paused = false; window.dispatchEvent(new Event("lios-control-changed")); 1`); await wait(1800);
    check((await w.sent()).length === 3, "after the pause it does not go on");
  } catch (e) { wrong.push(String(e).slice(0, 300)); } finally { await w.tab.close?.(); }
  return [...wrong, ...await goalRests(browser, { port, width, height, shots })];
}
/** A chat with a goal rests between two turns: the window keeps it and hears its question, and lets it go when nothing more comes. */
async function goalRests(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const w = await begin(browser, { port, width, height, name: "several-goal" }), goal = (status) => ({ kind: "plan", plan: { state: "running", steps: [], goal: { text: "Price every bond", status, canPause: true, canResume: false } } });
  try {
    // The rest of 20 seconds goes by in one.
    await w.page(`{ const later = window.setTimeout.bind(window), now = Date.now; window.setTimeout = (f, ms, ...a) => (ms > 15000 && ms < 20500 ? later(() => { if (window.__skip) Date.now = () => now() + 20500; f(...a); }, 1500) : later(f, ms, ...a)); } 1`);
    await w.emitTo(1, goal("active"), { kind: "agentEnd" }); await w.over(1);
    check(await w.news() === "", `a goal goes on, and the window says: "${await w.news()}"`);
    await w.emitTo(1, { kind: "agentStart" }, { kind: "dialog", id: "dG", dialog: { type: "approval", tool: "bash", detail: "Allow tool: bash\nCommand: python3 price_all.py", options: ["Approve", "Deny"], toolCallId: "t9", card: { undoable: false } } });
    check((await w.news()).includes("Needs you"), `the question of the goal's next turn is not heard: "${await w.news()}"`);
    if (shots) await w.tab.screenshot({ path: `${shots}/several-goal-${width}.png` });
    await w.page("window.__skip = true; 1"); await w.emitTo(1, { kind: "dialogClosed", id: "dG" }, { kind: "agentEnd" }); await wait(3000);
    check((await w.news()).includes("Done"), `after its rest the chat is not let go: "${await w.news()}"`);
  } catch (e) { wrong.push(String(e).slice(0, 300)); } finally { await w.tab.close?.(); }
  return wrong;
}
/** The chat in front is opened anew for a setting while a command of it still runs in the background: its engine ends first, or the host only answers "at work already". */
async function openedAnew(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const w = await begin(browser, { port, width, height, name: "several-restart" });
  const runs = (run) => w.emitTo(run, { kind: "running", commands: [{ id: "c1", command: "python3 serve.py" }] });
  const asked = async () => { const all = await w.page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === "stop_conversation" || c.cmd === "start_conversation").map((c) => c.cmd === "start_conversation" ? "start " + c.args.resume : "stop"))`); await w.page("window.__mock.calls.length = 0; 1"); return JSON.parse(all).join(); };
  const button = (words) => w.tab.click(`js/[...document.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(words)} && b.offsetParent)`);
  try {
    // As the host does: a chat whose engine is there and at work is not started a second time.
    await w.page(`{ const h = window.__mock.handlers, start = h.start_conversation; let run = 2; h.stop_conversation = () => { run = 0; return null; }; h.start_conversation = (a) => { if (a.resume === "live2" && run) return "atWork:" + run; const s = start(a); if (s.sessionId === "live2") run = s.run; return s; };
      h.get_usage_limit = () => ({ warnCents: null, stopCents: 500, stopRequests: null, limitedByAdmin: false, canRaise: true, policyProblem: null });
      let kept = null; const view = () => ({ lines: [{ kind: "programs", count: 1, words: "1 program that starts with the chat", files: ["a.ts"] }], fingerprint: "f", choice: kept, changed: false, ask: kept === null }); h.folder_settings = view; h.choose_folder_settings = (a) => { kept = a.choice; return view(); }; } 1`);
    await runs(2); await w.over(2); await runs(2);
    // End goes to the engine of this chat.
    await wait(900); await button("End"); await wait(300);
    check(await w.page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === "end_command").map((c) => c.args))`) === JSON.stringify([{ id: "c1", run: 2 }]), `End was sent so: ${await w.page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === "end_command").map((c) => c.args))`)}`);
    await w.page("window.__mock.calls.length = 0; 1");
    await dots(w.tab, "Helpers"); await wait(1200);
    let how = await asked(); check(how === "stop,start live2", `the team switch opened the chat anew so: ${how}`);
    if (shots) await w.tab.screenshot({ path: `${shots}/several-restart-${width}.png` });
    const front = await w.page("window.__liosRun"); check(front === 3, `in front is ${front}, not the chat that was opened anew`);
    await runs(3); await w.emitTo(3, { kind: "usageWarning" }, { kind: "promptResult", id: "x", status: "limit", settled: true, error: null }); await wait(500);
    await button("Raise the limit for this chat"); await wait(1200);
    how = await asked(); check(how === "stop,start live2", `after the limit was raised the chat was opened so: ${how}`);
    await runs(4); await w.tab.click(`js/document.querySelector("[data-testid=folder-trust] button")`); await wait(1200);
    const yes = await w.page(`JSON.stringify([...document.querySelectorAll("[data-testid=folder-question] .dialog-actions button")].map((b) => b.textContent))`);
    await button(JSON.parse(yes).at(-1)); await wait(1200);
    how = await asked(); check(how === "stop,start null", `after the folder was trusted the chat was opened so: ${how}`);
    check((await w.news()) === "", `something is told of a chat nobody left: "${await w.news()}"`);
    await w.over(1); check((await w.news()).includes("Alpha"), `the chat beside was lost on the way: "${await w.news()}"`);
  } catch (e) { wrong.push(String(e).slice(0, 300)); } finally { await w.tab.close(); }
  return wrong;
}
/** A chat beside is pressed in the moment its engine ends: it opens from its file instead of standing there dead. */
export async function severalGone(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const w = await begin(browser, { port, width, height, name: "several-gone" });
  try {
    await w.page(`{ const h = window.__mock.handlers, start = h.start_conversation; window.__starts = []; h.bring_front = () => { throw new Error("That chat is no longer open."); }; h.start_conversation = (a) => { window.__starts.push(a.resume); return start(a); }; } 1`);
    await w.row("Alpha: price"); await wait(600);
    check(await w.page("window.__starts.join()") === "live1", `opened from its file: ${await w.page("window.__starts.join()")}`);
    check(!(await w.page("document.body.innerText")).includes("could not be brought back"), "the person is told of a fault although the chat is there");
    // One that was done a moment ago: the host still holds its engine, this window has let it go.
    await w.page(`{ const h = window.__mock.handlers, start = h.start_conversation; window.__late = 0; window.__mock.calls.length = 0; h.start_conversation = (a) => (a.resume === "s2" && ++window.__late < 3 ? "atWork:77" : start(a)); } 1`);
    await w.row("Fix the report"); await wait(900);
    const asked = await w.page(`window.__mock.calls.filter((c) => c.cmd === "start_conversation" || c.cmd === "let_go").map((c) => c.args.resume ?? c.args.run).join()`);
    check(asked === "s2,77,s2,77,s2", `a chat that is just done was opened so: ${asked}`);
    check(!/at work already|Could not reopen/.test(await w.page("document.body.innerText")), "the person is told of a fault although the chat opens");
  } catch (e) { wrong.push(String(e).slice(0, 300)); } finally { await w.tab.close(); }
  return [...wrong, ...await openedAnew(browser, { port, width, height, shots })];
}
/** The app was ended while a chat worked beside: the next start says so until somebody looks. The icon carries the number of open questions, and moves when nobody looks at the window. */
export async function severalAway(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const w = await begin(browser, { port, width, height, name: "several-away" });
  const icon = (cmd) => w.page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd.endsWith("${cmd}")).map((c) => c.args.value ?? null))`).then(JSON.parse);
  try {
    await w.page(`document.hasFocus = () => false; window.__TAURI_INTERNALS__.metadata = { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } }; 1`); // the frame of the real window
    await w.emitTo(1, { kind: "dialog", id: "dA", dialog: { type: "approval", tool: "bash", detail: "Allow tool: bash\nCommand: ls", options: ["Approve", "Deny"], toolCallId: null, card: { undoable: false } } });
    check((await icon("set_badge_count")).at(-1) === 1, `the icon carries ${JSON.stringify(await icon("set_badge_count"))}`);
    check((await icon("request_user_attention")).length > 0, "the icon does not move for a question nobody sees");
    // Another copy of the app on this computer writes into the same store (24 Dec 2026: words of our own trials stood in the owner's app): its folder is not in this list.
    await w.page(`addEventListener("pagehide", () => localStorage.setItem("lios.news", JSON.stringify([{ projectId: "00179699903c", sessionId: "foreign", title: "SLOW two LONG", how: "stopped" }, ...JSON.parse(localStorage.getItem("lios.news") ?? "[]")]))); 1`);
    await w.page(`location.reload(); 1`); await wait(1500); await w.tab.waitForSelector(".chat-row", { timeout: 15000 }); await wait(900);
    const said = await w.page(`document.querySelector(".chat-news")?.innerText ?? ""`);
    check(!said.includes("SLOW two") && !(await w.page(`document.body.innerText.includes("SLOW two") || (localStorage.getItem("lios.news") ?? "").includes("SLOW two")`)), `news of a folder that is not in the list is said, or stays: "${said}"`);
    check(/Alpha|Beta/.test(said) && /stop/i.test(said), `after the next start it says: "${said}"`);
    const home = JSON.parse(await w.page(`JSON.stringify([...document.querySelectorAll(".home-row")].slice(0, 2).map((r) => r.closest("ul").getAttribute("aria-label") + ": " + r.innerText))`));
    check(home.length === 2 && home.every((r) => r.startsWith("While you were away") && r.includes("Stopped")), `Home begins with ${JSON.stringify(home)}`);
    if (shots) await w.tab.screenshot({ path: `${shots}/several-away-${width}.png` });
  } catch (e) { wrong.push(String(e).slice(0, 300)); } finally { await w.page("localStorage.clear(); 1").catch(() => {}); await w.tab.close(); }
  return wrong;
}
/** The window was loaded anew while two chats worked: it asks the host once, before it opens anything, and says which chats were cut off. */
export async function severalAnew(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `several-anew-${width}`, url: `http://127.0.0.1:${port}/?mock&several=2`, viewport: { width, height }, first: true, before: `window.__order = []; window.__mockHandlers = { chats_at_work: async () => { window.__order.push("asked"); await new Promise((r) => setTimeout(r, 400)); window.__order.push("answered");
    return { most: 2, ended: [{ run: 1, projectId: "p1", sessionId: "s2", working: true, waits: false }, { run: 2, projectId: "p1", sessionId: "s1", working: false, waits: false }] }; } };` }), page = (e) => tab.evaluate(e);
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`{ const h = window.__mock.handlers, start = h.start_conversation; h.start_conversation = (a) => { window.__order.push("start"); return start(a); }; } 1`);
    await tab.click(`js/[...document.querySelectorAll(".chat-row .item-main")].find((b) => b.textContent.includes("Summarise"))`); await wait(1500);
    const order = await page("window.__order.join()");
    check(order.startsWith("asked,answered") && order.split("asked").length === 2, `the host was asked, answered and started in this order: ${order}`);
    const said = await page(`document.querySelector(".chat-news")?.innerText ?? ""`);
    check(said.includes("Fix the report") && !said.includes("Summarise"), `it says of the chats that were cut off: "${said}"`);
    if (shots) await tab.screenshot({ path: `${shots}/several-anew-${width}.png` });
  } catch (e) { wrong.push(String(e).slice(0, 300)); } finally { await tab.close(); }
  return wrong;
}
export async function several(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `several-${width}`, url: `http://127.0.0.1:${port}/?mock&several=2`, viewport: { width, height } });
  const page = (e) => tab.evaluate(e), shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/several-${name}-${width}.png` }); };
  const emitTo = async (run, ...all) => { for (const m of all) await page(`window.__mock.emitTo(${run}, ${JSON.stringify(m)}); 1`); await wait(350); };
  const seen = () => page(`document.querySelector("main .chat-open:not([hidden]) [data-testid=transcript]")?.textContent ?? ""`); // innerText loses the space where a line of an answer ends (copied text keeps it)
  const sent = () => page(`JSON.stringify(window.__sent)`).then(JSON.parse);
  const news = () => page(`document.querySelector(".chat-news")?.innerText ?? ""`);
  const done = async (run) => { await page(`window.__end[${run}]?.(); 1`); await emitTo(run, { kind: "promptResult", id: null, status: "completed", settled: true, error: null }); };
  const send = async (words, box = BOX) => { await tab.fill(box, words); await tab.press("Enter", { selector: box }); await wait(400); };
  const newChat = async () => { await tab.click(`js/document.querySelector("header [aria-label='New chat'], [aria-label='New chat']")`); await wait(700); };
  const runNow = () => page("window.__liosRun");
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`{ const h = window.__mock.handlers; window.__sent = []; window.__end = {}; h.send_prompt = (a) => { window.__sent.push([a.run, a.message]); return new Promise((r) => { window.__end[a.run] = () => r({ status: "completed", text: null }); }); };
      const answer = h.answer_dialog; window.__answers = []; h.answer_dialog = (a) => { window.__answers.push([a.run, a.id]); return answer?.(a) ?? null; };
      const stop = h.abort_prompt; window.__stops = []; h.abort_prompt = (a) => { window.__stops.push(a.run); return stop?.(a) ?? null; }; } 1`);
    await newChat(); const A = await runNow(); await send("Alpha: price the portfolio");
    await emitTo(A, { kind: "agentStart" }, { kind: "assistantDelta", messageId: "a1", text: "ALPHA answer begins." });
    // 1. A second chat beside the first.
    await newChat(); const B = await runNow();
    check(B !== A, "the second chat did not start while the first works");
    check(!(await seen()).includes("ALPHA"), "lines of the first chat stand in the second");
    await send("Beta: write the letter"); await emitTo(B, { kind: "agentStart" }, { kind: "assistantDelta", messageId: "b1", text: "BETA answer begins." });
    await emitTo(A, { kind: "assistantDelta", messageId: "a1", text: " ALPHA goes on unseen." });
    check((await seen()).includes("BETA") && !(await seen()).includes("ALPHA"), `the first chat speaks into the second: ${(await seen()).slice(0, 120)}`);
    check(JSON.stringify(await sent()) === JSON.stringify([[A, "Alpha: price the portfolio"], [B, "Beta: write the letter"]]), `a message went to the wrong chat: ${JSON.stringify(await sent())}`);
    await shot("1-two-at-work");
    // Neither has a file yet: both stand in the list by their first words, marked, and pressing one brings it.
    const openList = async () => { if (!(await tab.count(".side-foot"))) { await tab.click("[data-testid=list-button]"); await wait(400); } }, closeList = async () => { if (width < 900 && await tab.count(".side-foot")) { await tab.click("[aria-label='Hide this pane']"); await wait(400); } };
    const rows = () => page(`JSON.stringify([...document.querySelectorAll(".chat-row")].slice(0, 3).map((r) => [r.querySelector(".item-main .ellipsis").textContent, !!r.querySelector(".chat-mark, .chat-needs"), r.querySelector(".row-more").disabled]))`).then(JSON.parse);
    await openList(); let listed = await rows();
    check(JSON.stringify(listed.slice(0, 2)) === JSON.stringify([["Beta: write the letter", true, true], ["Alpha: price the portfolio", true, true]]), `the list does not show both chats at work: ${JSON.stringify(listed)}`);
    await shot("1b-listed");
    await tab.click(`js/[...document.querySelectorAll(".chat-row .item-main")].find((b) => b.textContent.includes("Alpha: price"))`); await wait(700);
    check(await runNow() === A, "pressing the other chat in the list does not bring it"); 
    await openList(); await tab.click(`js/[...document.querySelectorAll(".chat-row .item-main")].find((b) => b.textContent.includes("Beta: write"))`); await wait(700);
    check(await runNow() === B, "pressing the first one again does not bring it"); await closeList();
    // 2. The one beside asks: it is said, no key answers it, and the way there leads to its card.
    await emitTo(A, { kind: "dialog", id: "dA", dialog: { type: "approval", tool: "bash", detail: "Allow tool: bash\nCommand: python3 price_all.py --write results.csv", options: ["Approve", "Approve bash for this session", "Deny"], toolCallId: "t1", card: { undoable: false } } });
    check((await news()).includes("Needs you"), `nobody says that the other chat asks: "${await news()}"`);
    await tab.press("Enter"); check(await page("window.__answers.length") === 0, "a key answered a card of a chat that is not on the screen");
    await shot("2-the-other-asks");
    await tab.click(".chat-news .news-asks"); await wait(700);
    check(await runNow() === A && (await seen()).includes("ALPHA goes on unseen"), `the way to the question does not bring that chat with all it said meanwhile: chat ${await runNow()} of ${A}, ${(await seen()).slice(-200)}`);
    await tab.still(".chat-open :is(.dialog, .k-question)"); await tab.click("text/Deny"); await wait(400);
    check(await page("JSON.stringify(window.__answers)") === JSON.stringify([[A, "dA"]]), `the answer went elsewhere: ${await page("JSON.stringify(window.__answers)")}`);
    // 3. Both places are taken: a third message can be sent, waits, and says so.
    await newChat();
    const NEW = "main textarea[aria-label=Message]";
    check((await page(`document.querySelector("main").innerText`)).includes("as many as this computer can carry"), "at the limit nobody says why");
    await shot("3-full");
    await page(`{ const t = [...document.querySelectorAll("textarea[aria-label=Message]")].find((e) => e.offsetParent); t.id = "free-box"; } 1`);
    await send("Gamma: plan the week", "#free-box");
    check(await tab.count("[data-testid=waits-for-room]") === 1 && (await sent()).length === 2, "the third message was sent, or does not say that it waits");
    await shot("4-waits");
    // Taken back, it stands in the box again.
    await tab.click("text/Take it back"); await wait(300);
    check(await tab.value("#free-box") === "Gamma: plan the week", `taken back, the words are not in the box: "${await tab.value("#free-box")}"`);
    await tab.press("Enter", { selector: "#free-box" }); await wait(300);
    // 4. B is done unseen: it is told, and the message that waited goes to a chat of its own. Whoever looks at it sees it begin.
    await done(B); await wait(1500);
    const all = await sent(), C = all.at(-1)[0];
    check(all.length === 3 && C !== A && C !== B && all[2][1] === "Gamma: plan the week", `the waiting message did not go to a chat of its own: ${JSON.stringify(all)}`);
    check(await runNow() === C && (await seen()).includes("Gamma"), "the chat that waited is not on the screen, though the person was looking at it");
    check((await news()).includes("Done"), `nobody says that a chat is done: "${await news()}"`);
    await shot("5-done-and-started");
    // 5. Stop stops the chat on the screen and no other.
    const front = await runNow(); await page(`window.__stops.length = 0; 1`);
    await emitTo(front, { kind: "agentStart" }); await tab.click(`js/[...document.querySelectorAll("[data-stop], button[aria-label^=Stop]")].find((b) => b.offsetParent)`).catch((e) => wrong.push(`no Stop: ${String(e).slice(0, 80)}`)); await wait(400);
    check((await page("JSON.stringify([...new Set(window.__stops)])")) === JSON.stringify([front]), `Stop reached ${await page("JSON.stringify(window.__stops)")} and not only ${front}`);
    await shot("6-stopped");
    // 6. The list marks each chat at work.
    if (!(await tab.count(".side-foot"))) { await tab.click("[data-testid=list-button]"); await wait(400); }
    listed = await rows();
    check(listed.length === 3 && listed[1][0] === "Chat 2" && !listed[1][1] && !listed[1][2] && listed[2][0].startsWith("Alpha") && listed[2][1], `the entry of the chat that is done did not take its place: ${JSON.stringify(listed)}`);
    check((await page(`[...document.querySelectorAll(".chat-row")].filter((r) => /Beta: write|Chat 2/.test(r.textContent)).length`)) === 1, "the chat that is done stands there twice");
    await shot("7-list");
  } catch (e) { wrong.push(String(e).slice(0, 300)); await shot("broke").catch(() => {}); } finally { await tab.close?.(); }
  return wrong;
}
/** The window is hidden (closed, LiOS works on) and the chat in front is done: that is news, also at the next start, for LiOS ends by itself then. With the window open it is none. */
export async function severalHidden(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const w = await begin(browser, { port, width, height, name: "several-hidden" });
  try {
    await w.over(2); check(await w.news() === "", `somebody looks at it, and it is news: "${await w.news()}"`);
    await w.row("Alpha: price"); await w.page(`Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); 1`);
    await w.over(1);
    await w.page(`location.reload(); 1`); await wait(1500); await w.tab.waitForSelector(".chat-row", { timeout: 15000 }); await wait(900);
    const home = JSON.parse(await w.page(`JSON.stringify([...document.querySelectorAll(".home-row")].map((r) => r.closest("ul").getAttribute("aria-label") + ": " + r.innerText))`)).filter((r) => r.startsWith("While you were away"));
    check(home.length === 1 && home[0].includes("Alpha") && home[0].includes("Done"), `after the next start Home says ${JSON.stringify(home)}`);
    if (shots) await w.tab.screenshot({ path: `${shots}/several-hidden-${width}.png` });
  } catch (e) { wrong.push(String(e).slice(0, 300)); } finally { await w.page("localStorage.clear(); 1").catch(() => {}); await w.tab.close(); }
  return wrong;
}
