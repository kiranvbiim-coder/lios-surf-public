// A chat is on the screen before its engine: its text from the file, a message sent early, another chat pressed meanwhile, and a chat that cannot be read.
// Runs in the browser copy of the window, whose every start takes SLOW ms; `early(browser, { port, width, height, theme, shots })` returns what was wrong, [] when all held.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SLOW = 2500;
const BOX = "textarea[aria-label=Message]";

export async function early(browser, { port = 1420, width = 1100, height = 700, theme = "light", shots, app } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  let tab;
  const page = (expression) => tab.evaluate(expression);
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/early-${name}-${width}-${theme}.png`, silent: true }); };
  const open = async (more) => {
    tab = await browser.open({ name: `early-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock&slow=${SLOW}&${more}`, ...(app ? { app } : {}), viewport: { width, height } });
    await tab.waitForSelector(BOX, { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); 1`);
  };
  const calls = async (...names) => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => ${JSON.stringify(names)}.includes(c.cmd)).map((c) => [c.cmd, c.args.resume ?? c.args.message ?? null]))`));
  const words = () => page(`document.querySelector('[data-testid="transcript"]').innerText`);
  const seen = () => page(`[...document.querySelectorAll("main .scroll")].filter((e) => e.offsetParent).map((e) => e.innerText).join("|")`);
  const times = (text, needle) => text.split(needle).length - 1;
  const row = async (title) => { await page(`document.querySelector("[data-now]")?.removeAttribute("data-now"); [...document.querySelectorAll(".chat-row .item-main")].find((b) => b.textContent.includes(${JSON.stringify(title)})).setAttribute("data-now", ""); 1`); await tab.click("[data-now]"); };
  const send = async (text) => { await tab.fill(BOX, text); await tab.press("Enter", { selector: BOX }); await wait(150); };
  const started = () => tab.until("the chat to be open", () => page(`!document.querySelector('[data-testid="starting-line"]')`), SLOW + 3000);
  try {
    // At launch: the text, its place and the box, all before the engine.
    await open("last=s2&long=30");
    // Who is signed in only the engine knows: until then nothing is claimed, and then it stands there by itself (build 19 said "Not signed in" for good).
    const me = () => page(`document.querySelector("[data-testid=profile] .profile-name")?.innerText.replace(/\\s+/g, " ") ?? "no profile"`), hasList = (await me()) !== "no profile", first = await me();
    if (!hasList) console.log(`  the profile, ${width}: NOT PROVEN here, the list is away at this width`);
    check(!hasList || first === "Your profile Settings", `before the engine the profile claims: ${first}`);
    await page(`{ const h = window.__mock.handlers, cards = h.account_cards; h.account_cards = async (a) => { await cards(a); return [{ id: "exa", title: "Exa", connected: true, group: "popular" }, { id: "openai-codex", title: "Sign in with ChatGPT", connected: true, group: "popular" }]; }; h.account_list = () => [{ id: 1, label: "Asha", detail: "", active: true, key: false }]; } 1`);
    await tab.until("the chat's text", async () => (await words()).includes("two digits swapped"));
    check(await page(`!!document.querySelector('[data-testid="starting-line"]')`), "the text came only when the engine was ready");
    check(await page(`document.querySelector(".chat-row .active")?.textContent.includes("Fix the report")`), "the chat being opened is not marked in the list");
    check(await page(`(() => { const s = document.querySelector(".chat-open .scroll"); return s.scrollHeight - s.scrollTop - s.clientHeight < 5; })()`), "it does not stand at its newest line");
    await shot("1-text-first");
    await page(`{ const s = document.querySelector(".chat-open .scroll"); s.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true })); s.scrollTop = 400; window.__node = document.querySelector('[data-testid="transcript"] table'); } 1`);
    await wait(100);
    await started(); await wait(200);
    check(!hasList || (await me()) === "Asha ChatGPT", `the engine is there, and the profile says: ${await me()}`); // not the key of a search service either
    check(Math.abs(await page(`document.querySelector(".chat-open .scroll").scrollTop`) - 400) < 2, `the place in the chat moved to ${await page(`document.querySelector(".chat-open .scroll").scrollTop`)}`);
    check(await page(`window.__node.isConnected`), "the lines were drawn again");
    check(times(await words(), "two digits swapped") === 1, "a line stands twice");
    await tab.close();

    // A message sent early goes once, to this chat.
    await open("last=s2");
    await tab.until("the chat's text", async () => (await words()).includes("two digits swapped"));
    await send("And the notes?");
    check((await calls("send_prompt")).length === 0, "it was sent before the chat was open");
    check((await words()).includes("And the notes?") && await tab.value(BOX) === "", "the message does not stand in the chat");
    check((await tab.text('[data-testid="starting-line"]')).includes("goes by itself"), "the line does not say that it goes by itself");
    await send("a second thought");
    check(await tab.value(BOX) === "a second thought", "what is written after it left the box");
    await shot("2-sent-early");
    await started(); await wait(400);
    check(JSON.stringify(await calls("start_conversation", "send_prompt")) === JSON.stringify([["start_conversation", "s2"], ["send_prompt", "And the notes?"]]), `it did not go once to its chat: ${JSON.stringify(await calls("start_conversation", "send_prompt"))}`);
    check(times(await words(), "And the notes?") === 1 && await tab.value(BOX) === "a second thought", "after it went the chat or the box is wrong");
    await shot("3-gone");
    await tab.close();

    // Others pressed while the first starts: they wait their turn and the last one wins; the message goes once, to the first, and its answer is not cut off.
    await open("last=s2");
    await tab.until("the chat's text", async () => (await words()).includes("two digits swapped"));
    await send("only for the report");
    await page(`{ const h = window.__mock.handlers; h.send_prompt = () => new Promise((r) => { window.__end = () => r({ status: "completed", text: null }); }); } 1`);
    await tab.click("text/New chat"); await wait(50);
    await row("Summarise"); await wait(300);
    check((await seen()).includes("a report and its notes") && !(await seen()).includes("only for the report"), "the pressed chat's text is not on the screen at once");
    await shot("4-pressed-meanwhile");
    await wait(SLOW + 500);
    check(JSON.stringify(await calls("start_conversation", "send_prompt")) === JSON.stringify([["start_conversation", "s2"], ["send_prompt", "only for the report"]]), `the message did not go once to the first chat, or its answer was cut off: ${JSON.stringify(await calls("start_conversation", "send_prompt"))}`);
    check((await seen()).includes("a report and its notes") && (await tab.text("main .read-bar")).includes("Another chat is working"), "the pressed chat is not beside the working one");
    await tab.click("text/Go to it"); await wait(200);
    check(times(await seen(), "only for the report") === 1, "the first chat does not show its message once");
    await tab.close();

    // Without a message the last one pressed opens when the first is open, and stays where it was being read.
    await open("last=s1&long=30");
    await tab.until("the chat's text", async () => (await words()).includes("a report and its notes"));
    await tab.click("text/New chat"); await wait(50); await row("Fix the report"); await wait(300);
    await page(`{ const s = document.querySelector('[data-testid="reading-scroll"]'); s.scrollTop = 400; } 1`);
    check((await calls("start_conversation")).length === 1, "the second start did not wait for the first");
    await tab.until("the second chat to be open", async () => (await calls("start_conversation")).length === 2 && await page(`!document.querySelector('[data-testid="starting-line"]')`), 2 * SLOW + 3000);
    await wait(200);
    check(JSON.stringify(await calls("start_conversation")) === JSON.stringify([["start_conversation", "s1"], ["start_conversation", "s2"]]), `not the last one pressed: ${JSON.stringify(await calls("start_conversation"))}`);
    check(Math.abs(await page(`document.querySelector(".chat-open .scroll").scrollTop`) - 400) < 2 && (await seen()).includes("two digits swapped"), "the place it was read at is lost");

    // A new chat is there at once; one pressed while another opens keeps what is written in it.
    await tab.click("text/New chat"); await wait(100);
    check(await page(`(() => { const h = document.querySelector("[data-testid=empty-state][data-on]"); return !!h && !h.inert && h.offsetHeight > 100 && /Good\\s/.test(h.innerText); })()`), "a new chat shows nothing until its engine is ready");
    await wait(1100); await shot("5-new-chat");
    check(await page(`(() => { const l = document.querySelector('[data-testid="starting-line"]'); if (!l) return true; const r = l.getBoundingClientRect(), e = document.elementFromPoint(r.left + 4, r.top + r.height / 2), f = document.elementFromPoint(r.left + Math.min(r.width, 160), r.top + r.height / 2); return l.contains(e) && l.contains(f); })()`), "the line that says the chat is starting is covered");
    await send("first words"); await started(); await wait(400);
    check(JSON.stringify((await calls("start_conversation", "send_prompt")).slice(-2)) === JSON.stringify([["start_conversation", null], ["send_prompt", "first words"]]), "a new chat's early message did not go to it");
    await row("Summarise"); await wait(200); await tab.click("text/New chat"); await wait(100);
    await tab.fill(BOX, "half a thought"); await shot("6-new-chat-next");
    await tab.until("the new chat", async () => (await calls("start_conversation")).at(-1)[1] === null && (await calls("start_conversation")).length === 5 && await page(`!document.querySelector('[data-testid="starting-line"]')`), 2 * SLOW + 3000);
    check(await tab.value(BOX) === "half a thought" && await page(`document.activeElement?.getAttribute("aria-label")`) === "Message", "what was written in the new chat, or the cursor, is gone");
    check(await page(`window.__mock.refused.length`) === 0, `asked an engine that is not open: ${await page(`window.__mock.refused.join()`)}`);
    await tab.close();

    // A chat that can be neither read nor opened: it stays in front, says so, and the message goes nowhere but back into the box. No new chat takes its place.
    await open("last=s2&gone=s2");
    await wait(600);
    check((await words()).includes("Opening the chat"), "nothing says that the chat is being opened");
    await shot("7-unreadable");
    await send("are you there?");
    await tab.until("the chat that would not open says so", async () => (await words()).includes("could not be opened"), 2 * SLOW + 3000);
    check((await calls("start_conversation")).every((c) => c[1] !== null), "a new chat was opened in its place");
    check((await calls("send_prompt")).length === 0 && await tab.value(BOX) === "are you there?", "the message went to a chat it was not written for");
    await shot("8-not-opened");
  } catch (e) { wrong.push(`stopped: ${e}`); await shot("stopped"); }
  finally { await tab?.close(); }
  return wrong;
}
