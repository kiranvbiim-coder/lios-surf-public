// "Plan first" beside the message box and `/tan`, a job in a copy of this chat beside it. The host half is made up (src/fixtures/mock.ts, `&several=2`).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = ".chat-open textarea[aria-label=Message]", CHIP = "[data-testid=control-chip]", STRIP = "[data-testid=plan-first]";

export async function planFirst(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const open = async (more) => {
    const tab = await browser.open({ name: `plan-first-${width}`, url: `http://127.0.0.1:${port}/?mock${more}`, viewport: { width, height } }), page = (e) => tab.evaluate(e);
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`{ const h = window.__mock.handlers; window.__sent = []; window.__end = {}; h.send_prompt = (a) => { window.__sent.push([a.run, a.message]); return new Promise((r) => { window.__end[a.run] = () => r({ status: "completed", text: null }); }); }; } 1`);
    const emitTo = async (run, ...all) => { for (const m of all) await page(`window.__mock.emitTo(${run}, ${JSON.stringify(m)}); 1`); await wait(300); };
    const say = async (words) => { await tab.fill(BOX, words); await tab.press("Enter", { selector: BOX }); await wait(400); };
    const over = async (run) => { await page(`window.__end[${run}]?.(); 1`); await emitTo(run, { kind: "promptResult", id: null, status: "completed", settled: true, error: null }); await wait(400); };
    const pick = async (words) => { await tab.click(CHIP); await wait(250); await tab.click(`js/[...document.querySelectorAll("[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox]")].find((e) => e.textContent.startsWith(${JSON.stringify(words)}))`); await wait(400); };
    return { tab, page, emitTo, say, over, pick, sent: async () => JSON.parse(await page("JSON.stringify(window.__sent)")), box: () => page(`document.querySelector(${JSON.stringify(BOX)}).value`), chat: () => page(`[...document.querySelectorAll("main .scroll")].filter((e) => e.offsetParent).map((e) => e.innerText).join("|")`) };
  };
  let w;
  try {
    w = await open("&several=2&last"); await w.page(`window.__mock.handlers.copy_beside = () => "s2"; 1`); // a copy that has a past, as every real one
    await w.tab.click(`js/document.querySelector("[aria-label='New chat']")`); await wait(800);
    await w.pick("Plan first");
    check(/^Plan first/.test(await w.tab.text(CHIP)), `the button beside the box says "${await w.tab.text(CHIP)}"`);
    check((await w.tab.count(STRIP)) === 1 && !(await w.tab.text(STRIP)).includes("Do it"), "a new chat has no plan yet to say yes to, or no line says that it only plans");
    await w.say("Tidy the folder"); await w.emitTo(1, { kind: "agentStart" }, { kind: "assistantDelta", messageId: "m1", text: "1. Sort the files. 2. Name them." });
    check(await w.page(`[...document.querySelectorAll(${JSON.stringify(`${STRIP} button`)})].find((b) => b.textContent === "Do it")?.disabled === true`), "Do it can be pressed while the plan is still being written");
    await w.over(1);
    if (shots) await w.tab.screenshot({ path: `${shots}/plan-first-${width}.png` });
    await w.tab.click(`js/[...document.querySelectorAll(${JSON.stringify(`${STRIP} button`)})].find((b) => b.textContent === "Do it")`); await wait(500);
    check((await w.page("window.__planFirst")) === false && (await w.sent()).at(-1)?.[1] === "Do it.", `Do it: planning is ${await w.page("window.__planFirst")}, sent ${JSON.stringify(await w.sent())}`);
    check((await w.tab.count(STRIP)) === 0, "the line stays after Do it"); await w.over(1);
    await w.pick("Plan first"); await w.tab.click(`js/[...document.querySelectorAll(${JSON.stringify(`${STRIP} button`)})].find((b) => b.textContent === "Stop planning")`); await wait(400);
    check((await w.page("window.__planFirst")) === false && (await w.sent()).length === 2 && (await w.tab.count(STRIP)) === 0, "Stop planning sends something, or does not stop it");

    // The job beside this chat, begun while this one works: the copy gets the words, this chat stays in front and goes on.
    await w.say("Price the bond"); await w.emitTo(1, { kind: "agentStart" });
    await w.say("/tan"); check((await w.box()).startsWith("/tan") && (await w.sent()).length === 3, "/tan alone does not wait for the words");
    await w.say("/tan write the letter"); await wait(900);
    const sent = await w.sent();
    check(sent.length === 4 && sent[3][0] === 2 && sent[3][1] === "write the letter", `the copy was not given the words: ${JSON.stringify(sent)}`);
    check((await w.chat()).includes("Price the bond") && (await w.chat()).includes("A copy of this chat works on that") && (await w.box()) === "", "the chat in front was left, or does not say where the job is");
    const held = JSON.parse(await w.page(`localStorage.getItem("lios.at-work") ?? "[]"`)).map((c) => `${c.sessionId} ${c.title}`);
    check(held.length === 2 && held.includes("s2 write the letter"), `at work are ${JSON.stringify(held)}, not the chat and its copy under its own number and name`);
    if (shots) await w.tab.screenshot({ path: `${shots}/tan-${width}.png` });
    // Full: nothing begins, and the words come back.
    await w.say("/tan one more"); await wait(500);
    check((await w.sent()).length === 4 && (await w.box()) === "/tan one more" && (await w.page("document.body.innerText")).includes("As many chats are at work"), `with every place taken: the box has "${await w.box()}"`);
    await w.over(2); const news = await w.page(`document.querySelector(".chat-news")?.innerText ?? ""`); check(/^Done/.test(news.trim()) && news.includes("write the letter"), `the job that is done is called: "${news}"`);
    await w.tab.close?.();
    // Nothing said yet, and a copy that cannot be made: it is said, once, and the words are not lost.
    w = await open("&several=2"); await w.tab.click(`js/document.querySelector("[aria-label='New chat']")`); await wait(800);
    await w.say("/tan write the letter"); check((await w.box()) === "/tan write the letter" && (await w.page("document.body.innerText")).includes("nothing to copy"), `in a new chat: the box has "${await w.box()}"`);
    await w.say("Price the bond"); await w.emitTo(1, { kind: "agentStart" }, { kind: "assistantDelta", messageId: "m1", text: "It is worth 957." }); await w.over(1);
    await w.page(`window.__mock.handlers.copy_beside = () => { throw "The copy could not be written."; }; 1`); await w.say("/tan write the letter"); await wait(600);
    check((await w.box()) === "/tan write the letter" && (await w.chat()).includes("The copy could not be written.") && (await w.sent()).length === 1, `a copy that cannot be made: the box has "${await w.box()}"`);
  } catch (e) { wrong.push(String(e).slice(0, 300)); } finally { await w?.tab.close?.(); }
  return wrong;
}
