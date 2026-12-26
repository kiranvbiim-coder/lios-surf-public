// The chat on screen is looked after: an AI that stops says so and comes back in the same chat, files are not put back while it writes, and an own endpoint can be
// saved while a chat is open. Runs in the browser copy of the window (`npm run check:window care`); returns what was wrong.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]";

export async function chatCare(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `care-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const calls = async (cmd) => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => c.args))`));
  const emit = async (...all) => { for (const m of all) await page(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(250); };
  const started = async () => (await calls("start_conversation")).map((a) => a.resume ?? null);
  const row = (words) => tab.click(`js/[...document.querySelectorAll(".chat-row .item-main")].find((b) => b.textContent.includes(${JSON.stringify(words)}))`);
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/care-${name}-${width}-${theme}.png` }); };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    // The host as it is: settings are refused while a chat runs, and a chat opened again has its words.
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); { const h = window.__mock.handlers, own = h.start_conversation; window.__runs = false;
      h.start_conversation = (a) => { window.__runs = true; return { ...own(a), history: a.resume ? [{ role: "user", text: "said earlier" }] : [] }; };
      h.stop_conversation = () => { window.__runs = false; window.__mock.emit({ kind: "closed" }); return null; };
      h.history_view = () => ({ enabled: true, reason: null, steps: ["b", "a"].map((id, n) => ({ id, time: 1766000000 - n * 60, label: "changed the report", kind: "assistant", files: [{ path: "report.md", change: "changed" }], moreFiles: 0 })) });
      h.save_settings = () => (window.__runs ? Promise.reject("Stop the engine before changing settings.") : null);
      h.send_prompt = () => new Promise((_, no) => { window.__die = () => no("The engine has ended."); }); } 1`);
    await row("Summarise"); await wait(900);
    const chat = (await started()).at(-1);

    // The AI stops in the middle of an answer.
    await tab.fill(BOX, "work on this"); await tab.press("Enter", { selector: BOX }); await wait(200); await emit({ kind: "agentStart" }, { kind: "assistantDelta", messageId: "m1", text: "Half an ans" });
    await page(`window.__runs = false; window.__mock.emit({ kind: "closed" }); window.__die(); 1`); await wait(400);
    check((await tab.text("[data-testid=transcript]")).includes("The AI stopped"), "the AI ended and nothing says so"); await shot("stopped");
    const before = (await started()).length;
    await tab.fill(BOX, "h"); await wait(700);
    const next = (await started()).slice(before);
    check(next.length === 1 && next[0] === chat, `typing after it stopped opened ${JSON.stringify(next)} instead of the same chat`);
    check((await tab.value(BOX)) === "h", `the first letter is gone: "${await tab.value(BOX)}"`);
    check(!(await tab.text("[data-testid=transcript]")).includes("The AI stopped"), "the line stays though the chat is open again");
    await tab.fill(BOX, "");
    await emit({ kind: "closed" }); const asked = (await started()).length; await tab.click("text/Open this chat again"); await wait(700);
    check((await started()).slice(asked).join() === chat, "Open this chat again does not open it");
    // The AI takes too long to start: one try, no new chat in its place, and the same one is opened again.
    await page(`{ const h = window.__mock.handlers; window.__was = h.start_conversation; h.start_conversation = () => { throw "The AI did not start within two minutes. This computer may be very busy just now. Your chat is safe."; }; } 1`);
    await emit({ kind: "closed" }); const slow = (await started()).length; await tab.click("text/Open this chat again"); await wait(700);
    check((await started()).slice(slow).join() === chat, `after a slow start ${JSON.stringify((await started()).slice(slow))} was opened: one try of the same chat was meant`);
    const said = await page("document.body.innerText"); check(said.includes("did not start within two minutes") && !said.includes("Started a new one"), "a slow start is not said, or a new chat stands there"); await shot("slow-start");
    await page(`window.__mock.handlers.start_conversation = window.__was; 1`); const later = (await started()).length; await tab.fill(BOX, "h"); await wait(700);
    check((await started()).slice(later).join() === chat, `typing after a slow start opened ${JSON.stringify((await started()).slice(later))}`); await tab.fill(BOX, "");
    // Leaving a chat ourselves is no accident.
    await row("Fix the report"); await wait(900);
    check(!(await tab.text("[data-testid=transcript]")).includes("The AI stopped"), "another chat was opened and the window says that the AI stopped");
    await row("Summarise"); await wait(900);

    check((await page(`document.querySelectorAll(".chat-row .running, .chat-row [data-testid=running]").length`)) === 0 && (await tab.count("[data-testid=working]")) === 0, "a chat that was opened again still looks busy");

    // An own endpoint, saved while a chat is open (in the dark pass its AI had ended; opening the account brings it back): the same chat goes on.
    if (theme === "dark") await emit({ kind: "closed" });
    await tab.click(`js/[...document.querySelectorAll("button")].find((b) => ["Change", "Choose a model"].includes(b.textContent.trim()) || b.getAttribute("aria-label")?.startsWith("Change"))`); await wait(500);
    await tab.click(`js/[...document.querySelectorAll("button")].find((b) => b.textContent.includes("own endpoint"))`); await wait(300);
    const fields = [["https://api.example.com/v1", 0], ["my-model", 1]];
    for (const [text, n] of fields) await page(`(() => { const el = document.querySelectorAll("[data-testid=settings] input")[${n}]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event("input", { bubbles: true })); })(); 1`);
    check(await page(`(() => { const e = document.querySelector("[data-testid=key-warning]"); const r = e?.getBoundingClientRect(); return !!r && r.height > 0 && /the AI is not given it.*spending limit/.test(e.textContent); })()`), "nothing beside the key says who gets it and that the AI can use the endpoint"); await shot("own-key");
    await wait(500); const until = (await started()).length;
    await tab.click("[data-testid=settings] [type=submit], form.settings button:not([type=button])"); await wait(1000);
    const form = await page(`document.querySelector("[data-testid=settings]")?.innerText ?? ""`);
    check(!form.includes("Stop the engine"), "an own endpoint cannot be saved while a chat is open"); await shot("endpoint");
    check((await calls("save_settings")).length >= 1 && (await started()).slice(until).join() === chat, `after saving the endpoint ${JSON.stringify((await started()).slice(until))} was opened instead of the same chat`);
    check(!(await tab.text("[data-testid=transcript]")).includes("The AI stopped"), "saving the endpoint says that the AI stopped");
    await tab.clickIfThere(":is(.sp > header button:last-child, .stage[data-on] .k-page > .k-head button)"); await wait(200);

    // Files cannot be put back while the AI writes.
    await tab.fill(BOX, "write files"); await tab.press("Enter", { selector: BOX }); await wait(200); await emit({ kind: "agentStart" });
    if (width >= 900) {
      await tab.click("[data-testid=files-button]"); await wait(300);
      await tab.click(`js/[...document.querySelectorAll("[role=tab], button")].find((b) => b.textContent.trim() === "History")`); await wait(500);
      const back = await page(`(() => { const all = [...document.querySelectorAll("[data-testid=history-pane] button")].filter((b) => b.textContent.includes("Go back")); return all.length + "/" + all.filter((b) => b.disabled).length; })()`);
      check(back !== "0/0" && back.split("/")[0] === back.split("/")[1], `files can be put back while the AI writes: ${back}`); await shot("history");
    }
  } catch (e) { wrong.push(`the check itself failed: ${String(e).slice(0, 300)}`); } finally { await tab.close(); }
  return wrong;
}
