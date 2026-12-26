// A message with a key in it is held back by the host: the window asks how it goes on, and nothing the person wrote is lost.
// Runs in the browser copy of the window (`npm run check:window -- keyinmessage`); returns what was wrong.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]", ASK = "[data-testid=key-in-message]", KEY = ["sk", "synthetic0not1a2real3key4"].join("-");

export async function keyInMessage(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots } = {}) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `keyask-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const sent = async (cmd) => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => c.args.message))`));
  const press = (words) => tab.click(`js/[...document.querySelectorAll("${ASK} button")].find((b) => b.textContent.includes(${JSON.stringify(words)}))`);
  const write = async (text) => { await tab.fill(BOX, text); await tab.press("Enter", { selector: BOX }); await wait(400); };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    // The host as it is: a message with a key goes only after the person's yes, once.
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); { const h = window.__mock.handlers; let yes = null;
      const gate = (a) => { if (!a.message.includes(${JSON.stringify(KEY)}) || yes === a.message) { yes = null; return null; } throw "This message holds what looks like a key or a login, so it was not sent."; };
      h.send_with_its_key = (a) => { yes = a.message; return null; };
      h.send_prompt = async (a) => { gate(a); return { status: "completed", text: null }; };
      h.queue_message = async (a) => gate(a); } 1`);
    await tab.click(`js/[...document.querySelectorAll(".chat-row .item-main")].find((b) => b.textContent.includes("Summarise"))`); await wait(900);
    const words = `Use ${KEY} for the report`, chat = () => tab.text("[data-testid=transcript]");

    await write(words);
    check((await tab.count(ASK)) === 1, "a message with a key was held and nobody is asked");
    check(!(await chat()).includes(KEY), "the message stands in the chat although it was not sent");
    if (shots) await tab.screenshot({ path: `${shots}/keyask-${width}-${theme}.png` });
    check(await page(`(() => { const r = document.querySelector("${ASK}").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && [...document.querySelectorAll("${ASK} button")].every((b) => { const q = b.getBoundingClientRect(); return q.right <= innerWidth && q.height > 0; }); })()`), "the question does not fit");
    await press("Back to the message"); await wait(300);
    check((await tab.value(BOX)) === words && (await tab.count(ASK)) === 0, `back to the message: the box says "${await tab.value(BOX)}"`);

    await write(words); await press("Send without the key"); await wait(400);
    check((await sent("send_prompt")).at(-1) === "Use [a key was here] for the report", `without the key went "${(await sent("send_prompt")).at(-1)}"`);
    check((await tab.count(ASK)) === 0 && (await tab.value(BOX)) === "" && !(await chat()).includes(KEY), "after sending without the key something of it is still there");

    await write(words); await press("Send it all the same"); await wait(400);
    check((await sent("send_with_its_key")).join() === words && (await sent("send_prompt")).at(-1) === words && (await tab.count(ASK)) === 0, "sent all the same did not go out as it was written");
    check((await chat()).includes("for the report"), "what was sent does not stand in the chat");

    // While the AI works a message waits in the queue: the same question.
    await page(`window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
    await write("work on this"); await page(`window.__mock.emit({ kind: "agentStart" }); 1`); await wait(200);
    await write(words);
    check((await tab.count(ASK)) === 1, "a waiting message with a key was held and nobody is asked");
    if (await tab.count(ASK)) { await press("Send without the key"); await wait(400); check((await sent("queue_message")).at(-1) === "Use [a key was here] for the report", "the waiting message without the key did not go"); }
  } catch (e) { wrong.push(`stopped: ${e.message ?? e}`); }
  await tab.close?.();
  return wrong;
}
