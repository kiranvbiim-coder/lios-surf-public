// "What it changed, step by step" under a run that is over (src/RunTimeline.tsx): what opens and closes it, what it says, and the way back that stands only where the save point of that very run is known.
import { rig, wait } from "./rows-lib.mjs";

const LINE = "[data-testid=run-timeline]", HEAD = `${LINE} > .k-fold > .k-fold-head`;
const start = (id, name, args) => ({ kind: "toolStart", id, name, intent: null, view: { args } }), end = (id, name, details = {}, text = "ok") => ({ kind: "toolEnd", id, name, isError: false, view: { result: { content: [{ type: "text", text }], details, isError: false } } });
const LETTER = ["w1", "write", { path: "letter.md", content: "Dear Priya,\nthe meeting is on Friday.\nQuinn\n" }], NOTES = ["e1", "edit", { path: "/tmp/alpha/notes.md", input: "x" }, { path: "notes.md", op: "update", diff: "-1|Thursday\n+1|Friday\n+2|10:00" }], AGAIN = ["e2", "edit", { path: "letter.md", input: "x" }, { path: "letter.md", op: "update", diff: "-3|Quinn\n+3|Kind regards, Quinn" }];
const READ = ["r1", "read", { path: "notes.md" }];
const step = ([id, name, args, details]) => [start(id, name, args), end(id, name, details)];
const saved = ([toolId, text, args, details = {}]) => ({ role: "tool", text, toolId, view: { args, result: { content: [{ type: "text", text: "ok" }], details, isError: false } } });

export const timeLine = (browser, at) => rig(browser, { ...at, name: "time-line" }, async ({ tab, page, calls, forget, emit, host, press, part, check, shot, toChat }) => {
  const lines = () => tab.count(LINE), nth = (n) => `js/document.querySelectorAll(${JSON.stringify(HEAD)})[${n}]`, said = (n) => page(`(document.querySelectorAll(${JSON.stringify(LINE)})[${n}]?.innerText ?? "").replace(/\\s+/g, " ").trim()`);
  const inLine = (n, words) => `js/[...document.querySelectorAll(${JSON.stringify(LINE)})[${n}].querySelectorAll("button")].find((b) => b.innerText.replace(/\\s+/g, " ").trim().startsWith(${JSON.stringify(words)}))`, there = (at) => page(`!!(${at.slice(3)})`);
  const isOpen = (n) => page(`document.querySelectorAll(${JSON.stringify(HEAD)})[${n}]?.getAttribute("aria-expanded") === "true"`), hasKeys = (n) => page(`document.activeElement === document.querySelectorAll(${JSON.stringify(HEAD)})[${n}]`);
  await host(`{ history_view: () => ({ enabled: true, reason: null, steps: window.__steps }), history_go_back: () => ({ enabled: true, reason: null, steps: window.__steps }), send_prompt: () => new Promise((r) => { window.__over = () => r({ status: "completed", text: null }); }) }`);
  await page(`window.__steps = [{ id: "a0", time: 1700000000, label: "The folder as it was when the history began", kind: "start", files: [], moreFiles: 0 }]; 1`);
  const ask = async (words) => { await tab.fill(".chat-open textarea[aria-label=Message]", words); await tab.press("Enter", { selector: ".chat-open textarea[aria-label=Message]" }); await wait(400); await emit({ kind: "agentStart" }); await wait(1100); }; // the saved steps know whole seconds: a run within one is of no certain place
  /** The host saves a step when a run is over; `saves` is what it holds. */
  const over = async (saves, status = "completed") => {
    if (saves) await page(`window.__steps = [{ time: Math.floor(Date.now() / 1000), kind: "assistant", moreFiles: 0, ...${JSON.stringify(saves)} }, ...window.__steps]; 1`);
    await emit({ kind: "agentEnd" }, { kind: "promptResult", id: "1", status, settled: true, error: null }); await page("window.__over?.(); 1"); await wait(900);
  };
  /** How far the end of what was opened last, the innermost, lies behind the message box. */
  const hidden = (n) => page(`Math.round([...document.querySelectorAll(${JSON.stringify(LINE)})[${n}].querySelectorAll(".k-fold-head[aria-expanded=true]")].at(-1).parentElement.getBoundingClientRect().bottom - document.querySelector(".chat-open .dock").getBoundingClientRect().top)`);
  await toChat();

  await part("a run at work", async () => {
    await ask("Write to Priya about the meeting"); await emit(...step(READ), ...step(LETTER), ...step(NOTES), { kind: "assistantDelta", messageId: "m1", text: "The letter is written." });
    check((await lines()) === 0, "a run that is still at work has the line");
    await over({ id: "a1", label: "Write to Priya about the meeting", files: [{ path: "letter.md", change: "added" }, { path: "notes.md", change: "changed" }, { path: "log.csv", change: "added" }] });
    check((await lines()) === 1 && (await said(0)) === "What it changed, step by step", `after it there are ${await lines()} lines: "${await said(0)}"`);
  });
  await part("opened and closed", async () => {
    for (const how of ["mouse", "keys"]) {
      await press(how, nth(0)); check(await isOpen(0), `by ${how} it does not open`);
      const words = await said(0);
      check(/Read a file ?notes\.md.*Wrote a file ?letter\.md ?new, 3 lines.*Changed a file ?notes\.md ?changed \+2 −1/.test(words), `opened by ${how} it says "${words}"`);
      check(/Also changed while it worked ?log\.csv ?new/.test(words), `what the save point knows besides is not said: "${words}"`);
      await press(how, inLine(0, "notes.md")); const view = await said(0);
      check(/Goes: ?Thursday/.test(view) && /New: ?Friday/.test(view), `the change by ${how} shows "${view}"`);
      await wait(500); check((await hidden(0)) <= 0, `the change opened by ${how} lies ${await hidden(0)} px behind the message box`); await shot(`time-line-${how}`);
      await press(how, nth(0)); await wait(300); check(!(await isOpen(0)) && (await said(0)) === "What it changed, step by step", `by ${how} it does not close: "${await said(0)}"`); check(await hasKeys(0), `closed by ${how}, the line does not have the keyboard`);
    }
  });
  await part("go back", async () => {
    await press("mouse", nth(0)); await wait(500); await forget();
    await press("keys", inLine(0, "Go back to before this")); check((await calls("history_go_back")).length === 0 && /Your files will be put back as they were at .* Your current files are saved first\./.test(await said(0)), `it does not ask first: "${await said(0)}"`); check(!(await said(0)).includes("What was changed after"), "the newest run says that later changes go back, and there are none"); await shot("time-line-asks");
    await press("mouse", inLine(0, "Cancel")); check((await calls("history_go_back")).length === 0 && (await there(inLine(0, "Go back to before this"))), "Cancel went back, or took the button away");
    await press("mouse", inLine(0, "Go back to before this")); await press("mouse", inLine(0, "Go back")); await wait(300);
    const got = await calls("history_go_back"); check(got.length === 1 && got[0].step === "a0" && got[0].projectId === "p1", `after the yes the host was asked ${JSON.stringify(got)}`); check(/Done\. Your files are as they were at/.test(await said(0)), `it does not say that it is done: "${await said(0)}"`);
    await press("mouse", nth(0));
  });
  await part("no change", async () => {
    await ask("What does it say?"); await emit(...step(["r2", "read", { path: "letter.md" }]), ...step(["b2", "bash", { command: "ls" }]), { kind: "assistantDelta", messageId: "m2", text: "It says Friday." }); check((await lines()) === 1, "the line of the run before goes while the next one works"); await over(null);
    check((await lines()) === 1, `a run that changed nothing has the line: ${await lines()}`);
  });
  await part("twice, and no save point", async () => {
    await ask("Make it kinder"); await emit(...step(["w3", "write", { path: "letter.md", content: "Dear Priya,\nFriday it is.\n" }]), ...step(AGAIN), { kind: "assistantDelta", messageId: "m3", text: "It is kinder." });
    await over({ id: "a3", label: "Another chat", files: [{ path: "letter.md", change: "changed" }] }); await wait(1500);
    await press("mouse", nth(1)); const words = await said(1);
    check(/Wrote a file ?letter\.md ?written, 2 lines.*Changed a file ?letter\.md ?changed \+1 −1/.test(words), `the file changed twice stands so: "${words}"`);
    check(!words.includes("Go back"), "a way back is offered though the save point is another chat's"); await wait(500); check((await hidden(1)) <= 0, `opened at the end of the chat, ${await hidden(1)} px of it lie behind the message box`); await shot("time-line-twice"); await press("mouse", nth(1));
  });
  await part("stopped", async () => {
    await ask("Do the rest"); await emit(...step(["w4", "write", { path: "rest.md", content: "one\n" }]), start("b4", "bash", { command: "sleep 90" })); await over(null, "aborted");
    check((await lines()) === 3, `a run that was stopped has no line: ${await lines()} in all`); await press("keys", nth(2)); check(/Wrote a file ?rest\.md ?written, 1 line(?!s)/.test(await said(2)), `stopped, it says "${await said(2)}"`); check(/Ran a command.* did not arrive/.test(await said(2)), `the step that was cut off is said so: "${await said(2)}"`); await wait(500); await shot("time-line-stopped"); await press("keys", nth(2));
  });
  await part("opened again", async () => {
    await press("mouse", nth(0)); await wait(500); const before = await said(0); await press("mouse", nth(0));
    const lines2 = [{ role: "user", text: "Sort my notes" }, { role: "assistant", text: "They are sorted." }, { role: "user", text: "Write to Priya about the meeting" }, saved(READ), saved(LETTER), saved(NOTES), { role: "assistant", text: "The letter is written." }];
    await page(`{ const h = window.__mock.handlers, begin = h.start_conversation; h.start_conversation = (a) => ({ ...begin(a), history: a.resume ? ${JSON.stringify(lines2)} : [] }); } 1`);
    const rows = () => page(`[...document.querySelectorAll(".chat-row .item-main")].map((e) => e.innerText.split("\\n")[0])`), all = await rows();
    const go = async (i) => { if (!(await page(`(() => { const e = document.querySelectorAll(".chat-row .item-main")[${i}]; return !!e && e.getClientRects().length > 0 && !e.closest("[inert]"); })()`))) { await tab.click("[data-testid=list-button]"); await wait(500); } await tab.click(`js/document.querySelectorAll(".chat-row .item-main")[${i}]`); await wait(1200); };
    await go(1); await press("mouse", nth(0)); await wait(500); const other = await said(0);
    check((await lines()) === 1 && /Wrote a file ?letter\.md ?written, 3 lines/.test(other), `the second of ${JSON.stringify(all)} says "${other}"`); check(!other.includes("Go back"), "another chat with the same steps is given this one's save point");
    await go(0); await press("mouse", nth(0)); await wait(500); const again = await said(0); check((await hidden(0)) <= 0, `in the chat opened again, ${await hidden(0)} px of it lie behind the message box`); await shot("time-line-again");
    check(again === before && again.includes("Go back to before this"), `opened again it says "${again}", before "${before}"`);
    await press("mouse", inLine(0, "Go back to before this")); await wait(900); check(/What was changed after it goes back too\. Your files will be put back/.test(await said(0)), `under an older run the question does not say that later changes go back too: "${await said(0)}"`);
    const under = await page(`Math.round([...document.querySelectorAll(${JSON.stringify(`${LINE} .k-actions button`)})].at(-1).getBoundingClientRect().bottom - document.querySelector(".chat-open .dock").getBoundingClientRect().top)`); check(under <= 0, `the answers of the question lie ${under} px behind the message box`); await shot("time-line-later"); await press("mouse", inLine(0, "Cancel"));
  });
});
