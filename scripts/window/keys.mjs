// The message box by real key presses (rows I1 to I13, G31, G35 of docs/design/PARITY-TABLE.md): lists for / and @, sending, queueing, taking back, clearing,
// stopping, retrying, earlier messages, and the model and thinking keys. Pasting a picture is the one event made by hand: the test has no clipboard.
// Runs in the browser copy of the window (`npm run check:window keys`); returns what was wrong, each line starting with its row.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]";
const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

export async function keys(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `keys-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const shot = async (name) => { await wait(200); if (shots) await tab.screenshot({ path: `${shots}/keys-${name}-${width}-${theme}.png` }); };
  const asked = async (cmd) => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => c.args))`));
  const forget = () => page(`window.__mock.calls.length = 0; 1`);
  const value = () => tab.value(BOX);
  const press = async (key) => { await tab.press(key, { selector: BOX }); await wait(200); };
  const type = async (text) => { await tab.fill(BOX, text); await wait(250); };
  const engine = async (name) => (await asked("engine_command")).filter((a) => a.name === name);
  const menu = () => page(`document.querySelector("[role=listbox]")?.innerText ?? ""`);
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); localStorage.removeItem("lios.history"); 1`);
    await tab.click("button.new-chat"); await wait(900);

    await type("/"); await shot("1-commands");
    check((await menu()).includes("/compact"), "I4/G35: / does not list the commands");
    await type("/comp"); await press("Tab");
    check((await value()) === "/compact ", `I4: Tab did not take the command: ${await value()}`);
    await type("/"); const first = await page(`document.querySelector("[role=option][aria-selected=true]")?.innerText`); await press("ArrowDown");
    check(await page(`document.querySelector("[role=option][aria-selected=true]")?.innerText`) !== first, "I4: the arrow does not move in the list");
    await press("Escape"); check((await menu()) === "" && (await value()) === "/", "I4: Escape does not close the list and keep the text"); await type("");

    await tab.view.type("look at @rep"); await wait(500); await shot("2-files");
    check((await menu()).includes("@report.txt"), "I3: @ does not list the files"); await press("Enter");
    check((await value()) === "look at @report.txt ", `I3: Enter did not take the file: ${await value()}`); await type("");

    await tab.press("Enter", { selector: "[aria-label='Add an image or a file']" }); await wait(150); await shot("3-attach");
    check((await page(`document.querySelector(".attach-menu")?.innerText ?? ""`)).includes("Add a file"), "I1: the + menu offers no file");
    await tab.press("Escape", { selector: ".attach-menu [role=menuitem]" }); await wait(100);
    check(await tab.count(".attach-menu") === 0, "I1: Escape does not close the + menu");
    await tab.focus(BOX);
    await page(`(() => { const bytes = Uint8Array.from(atob("${DOT}"), (c) => c.charCodeAt(0)); const data = new DataTransfer(); data.items.add(new File([bytes], "shot.png", { type: "image/png" })); const e = new ClipboardEvent("paste", { bubbles: true, cancelable: true }); Object.defineProperty(e, "clipboardData", { value: data }); document.querySelector("${BOX}").dispatchEvent(e); })()`); await wait(400);
    check(await tab.count(".thumb img") === 1, "I2/G30: a pasted picture is not shown"); await type("What is this?"); await shot("4-pasted"); await forget(); await press("Enter");
    check((await asked("send_prompt"))[0]?.images?.length === 1, "I2/G30: the pasted picture was not sent"); await wait(400);
    const sent = () => page(`[...document.querySelectorAll(".sent-pictures img")].filter((i) => i.complete && i.naturalWidth > 0 && i.getClientRects().length > 0).length`);
    check(await sent() === 1, "P-FIX-17-7: the picture that was sent is not seen in the chat");
    // A large photo without a word: made small enough, sent alone, and seen.
    await page(`(async () => { const c = document.createElement("canvas"); c.width = 2600; c.height = 1500; const p = c.getContext("2d"), d = p.createImageData(c.width, c.height); for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : Math.random() * 256;
      p.putImageData(d, 0, 0); const b = await new Promise((r) => c.toBlob(r, "image/png")); window.__large = b.size; const data = new DataTransfer(); data.items.add(new File([b], "large photo.png", { type: "image/png" }));
      document.querySelector(${JSON.stringify(BOX)}).dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); })()`);
    await tab.waitForSelector(".thumb img", { timeout: 15000 }); await forget(); await press("Enter"); await wait(600);
    const alone = (await asked("send_prompt"))[0], size = (alone?.images?.[0]?.data.length ?? 0) * 0.75;
    check(await page("window.__large") > 5 * 1024 * 1024, "the test's own picture is not large");
    check(alone?.message === "" && alone.images[0].mimeType === "image/jpeg" && size > 10000 && size <= 5 * 1024 * 1024, `P-FIX-17-7: a large picture alone was not made smaller and sent: ${alone?.images?.[0]?.mimeType} ${size}`);
    check(await sent() === 2, "P-FIX-17-7: the picture sent alone is not seen in the chat"); await shot("4b-sent");

    await forget(); await type("."); await press("Enter"); await wait(300);
    check((await engine("resume")).length === 1 && (await asked("send_prompt")).length === 0 && (await tab.text("[data-testid=transcript]")).includes('You sent only ".": the AI goes on'), "P-FIX-17-12: a lone dot does not make the AI go on, or nothing says so");
    await page(`window.__mock.handlers.send_prompt = () => new Promise((r) => { window.__end = () => r({ status: "completed", text: null }); }); 1`);
    await type("a longer job"); await press("Shift+Enter"); check((await value()) === "a longer job\n", "I5: Shift+Enter does not start a new line");
    await type("a longer job"); await press("Enter"); await page(`window.__mock.emit({ kind: "agentStart" }); 1`); await wait(200); await forget();
    await type("steer it"); await press("Enter"); check((await asked("queue_message")).at(-1)?.mode === "steer" && (await value()) === "", "I5: Enter while busy does not steer");
    for (const key of ["Meta+Enter", "Control+Enter", "Control+q"]) { await forget(); await type(`later by ${key}`); await press(key); check((await asked("queue_message")).at(-1)?.mode === "followUp", `I6: ${key} does not queue the message for later`); }
    await shot("5-busy");
    // The status, while the AI works: a page of the window, nothing goes to the AI.
    await forget(); await type("/status"); await press("Enter"); await wait(300);
    const status = await page(`document.querySelector("[data-testid=status-now]")?.innerText ?? ""`); await shot("5b-status");
    check(/The AI works for \d+:\d\d/.test(status) && (await asked("queue_message")).length === 0 && (await asked("send_prompt")).length === 0, `P-FIX-17-11: /status while the AI works: ${JSON.stringify(status)}`);
    await tab.press("Escape"); await wait(200); check(await tab.count("[data-testid=status-now]") === 0 && (await asked("abort_prompt")).length === 0, "P-FIX-17-11: Escape does not close the status, or it stops the AI");
    await page(`window.__mock.state.view.queuedMessages = { steering: [], followUp: ["the first", "the newest"] }; window.__mock.emit({ kind: "queue", steering: [], followUp: ["the first", "the newest"] }); window.__mock.emit({ kind: "sessionChanged", model: null, thinkingLevel: null, title: null, refresh: true }); 1`); await wait(400);
    for (const key of ["Alt+ArrowUp", "Shift+ArrowUp"]) { await forget(); await type(""); await press(key); await wait(200); check((await engine("remove_queued_message"))[0]?.params?.message === "the newest" && (await value()) === "the newest", `I7: ${key} does not take the newest waiting message back`); }
    await page(`window.__mock.state.view.queuedMessages = { steering: [], followUp: [] }; 1`);
    await forget(); await press("Control+c"); check((await value()) === "" && (await asked("abort_prompt")).length === 0, "I8: Control+C with a text does not only clear it");
    await press("Control+c"); check((await asked("abort_prompt")).length === 1, "I8: Control+C with an empty box does not stop the turn");
    await forget(); await press("Escape"); check((await asked("abort_prompt")).length === 1, "I9: Escape does not stop the turn");
    await forget(); await press("F5"); check((await asked("abort_prompt")).length > 0, "I10: F5 while busy does not stop the request to try it again");
    await page(`window.__end(); window.__mock.emit({ kind: "promptResult", id: null, status: "aborted", settled: true, error: null }); 1`); await wait(500);
    check((await asked("send_prompt")).at(-1)?.message === "/retry", "I10: F5 while busy does not go on with the turn once it is stopped");
    await page(`window.__end(); window.__mock.emit({ kind: "promptResult", id: null, status: "aborted", settled: true, error: null }); 1`); await wait(500);
    check(await page(`[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Try again")`), "a stopped turn offers no Try again");
    await forget(); await press("Alt+r"); check((await asked("send_prompt")).map((a) => a.message).join() === "/retry", "I10: Alt+R does not go on with the last turn");
    await page(`window.__end(); window.__mock.emit({ kind: "promptResult", id: null, status: "completed", settled: true, error: null }); 1`); await wait(500);

    await type(""); await press("ArrowUp"); const newest = await value(); check(newest.length > 0, "I11: the up arrow does not bring back an earlier message");
    await press("ArrowDown"); check((await value()) === "", "I11: the down arrow does not go back to the empty box");
    await press("Control+r"); await wait(200); await tab.view.type("longer"); await wait(200); await shot("6-history");
    await tab.press("Enter"); await wait(300); check((await value()) === "a longer job", `I11: Control+R does not find an earlier message: ${await value()}`);
    await type(""); await forget(); await press("Shift+Tab"); check((await asked("set_thinking_level"))[0]?.level === "high", "I12: Shift+Tab does not take the next thinking level");
    await forget(); await press("Control+p"); check((await engine("cycle_model")).length === 1, "I12: Control+P does not take the next model");
    await forget(); await page(`window.__was = window.__mock.handlers.list_models; window.__mock.handlers.list_models = () => [{ provider: "one", id: "first", name: "First" }, { provider: window.__mock.state.view.model.provider, id: window.__mock.state.view.model.id, name: "Now" }]; 1`);
    await press("Control+Shift+P"); await wait(200); check(JSON.stringify((await engine("set_model"))[0] ?? {}).includes('"first"') && (await engine("cycle_model")).length === 0 && (await asked("choose_model")).length === 0, `I13: Control+Shift+P does not take the model before, for this chat only: ${JSON.stringify(await engine("set_model"))}`); await page("window.__mock.handlers.list_models = window.__was; 1");
    // A long chat: the keys move it while the keyboard stays in the box.
    await page(`window.__mock.emit({ kind: "assistantDelta", messageId: "long", text: Array.from({ length: 120 }, (_, i) => "Line " + i).join("\\n\\n") }); 1`); await wait(700);
    const at = () => page(`document.querySelector("[data-testid=transcript]").closest(".scroll").scrollTop`), far = await at();
    await press("Alt+PageUp"); await wait(500); const up = await at(); check(up < far - 100, `I13: Alt+PageUp does not move the chat up: ${far} to ${up}`);
    await press("Alt+PageDown"); await wait(500); check((await at()) > up + 100, "I13: Alt+PageDown does not move the chat down");
    await press("Control+Home"); await wait(500); check((await at()) < 5, `I13: Control+Home does not go to the start of the chat: ${await at()}`);
    await press("Control+End"); await wait(500); check((await at()) >= far - 5, `I13: Control+End does not go to the end: ${await at()} of ${far}`);
    check(await page(`document.activeElement === document.querySelector("${BOX}")`), "I13: the keyboard left the message box");
    await press("Alt+m"); await wait(500); check(await page(`document.querySelector(".sp h2")?.textContent === "AI and model"`), "I13: Alt+M does not open the models"); await shot("7-models"); await tab.press("Escape"); await tab.clickIfThere(".sp > header button:last-child"); await wait(300); await tab.focus(BOX);
    await press("Escape"); await press("Escape"); await wait(500); await shot("8-rewind");
    check(await tab.count("[role=dialog]") === 1, "I9: Escape twice does not open Rewind");
  } catch (e) { wrong.push(`stopped: ${e}`); await shot("stopped"); }
  finally { await tab.close(); }
  return wrong;
}
