// Which steps show their details, and links inside a step, checked in the browser copy of the window (scripts/window/replay.mjs says how to run one).
// From an omp eval cell: `(await import(".../scripts/window/steps-open.mjs")).stepsOpen(browser, { port: 1441 })`; returns what was wrong, [] when all held.
// `shot(tab, name)` is called at the moments worth a picture.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function stepsOpen(browser, { port = 1420, name = "steps-open", shot } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name, url: `http://127.0.0.1:${port}/?mock`, viewport: { width: 1100, height: 700 } });
  try {
    await tab.waitForText("New chat", { timeout: 15000 });
    await tab.evaluate(`{ localStorage.removeItem("lios.expand"); const h = window.__mock.handlers; h.send_prompt = () => new Promise(() => {}); window.__opened = []; h.open_link = (a) => { window.__opened.push(a.url); }; window.__left = []; window.open = (u) => { window.__left.push(String(u)); return null; }; } 1`);
    await tab.press("Control+t"); // all is shown by itself now; Ctrl+T, as Ctrl+O, makes it short
    await tab.click("button.new-chat");
    await wait(600);
    await tab.fill("textarea[aria-label=Message]", "Work through the files");
    await tab.press("Enter", { selector: "textarea[aria-label=Message]" });
    await wait(200);
    const emit = async (...all) => { for (const m of all) await tab.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(120); };
    const start = (id, tool, args) => ({ kind: "toolStart", id, name: tool, intent: null, view: { args } });
    const end = (id, tool, text, isError = false, details) => ({ kind: "toolEnd", id, name: tool, isError, view: { result: { content: [{ type: "text", text }], details, isError } } });
    const shown = () => tab.evaluate(`[...document.querySelectorAll(".stepview > .tv-card > button.tv-head")].map((b) => b.getAttribute("aria-expanded") === "true" ? "o" : "c").join("")`);
    const head = async (n) => { const it = `js/document.querySelectorAll(".stepview > .tv-card > button.tv-head")[${n}]`; await tab.click(it); await tab.focus(it); };
    const is = async (want, what) => { const got = await shown(); check(got === want, `${what}: wanted ${want}, saw ${got}`); };
    const read = (id) => start(id, "read", { path: `${id}.txt` });

    await emit({ kind: "agentStart" }, read("a"), read("b"), read("c"), start("d", "bash", { command: "ls" }), read("e"));
    await is("cccoc", "a quick kind waits before it opens; a command is open at once");
    await wait(1100);
    await is("ooooo", "open while running long");
    // With the mouse, not a script's click(): a real press is heard by both switches of a step one after the other.
    const mouse = (n) => tab.click(`xpath/(//div[contains(@class,"stepview")]/div[contains(@class,"tv-card")]/button[contains(@class,"tv-head")])[${n + 1}]`);
    await mouse(2); await wait(150);
    await is("oocoo", "a real press closes a step");
    await mouse(2); await wait(150);
    await is("ooooo", "and the next one opens it");
    await head(1); // The person closes b and d, after c was closed and opened again.
    await head(3);
    await tab.evaluate(`document.querySelectorAll(".stepview > .tv-card > button.tv-head")[2].focus(); 1`); // WebKit leaves the keyboard where it was when a button is pressed by mouse
    await emit(end("a", "read", "1:x"), end("b", "read", "1:x"), end("c", "read", "1:x"), end("d", "bash", "x"), end("e", "read", "no such file", true));
    await is("ccoco", "running to done: a closes by itself, b and d stay closed, c stays open, e failed and stays open");
    check(await tab.evaluate(`document.activeElement === document.querySelectorAll(".stepview > .tv-card > button.tv-head")[2]`), "the keyboard left the step when steps ended");
    await emit(read("f"));
    await wait(1100);
    await head(5);
    await emit(end("f", "read", "refused", true));
    await is("ccococ", "a step the person closed stays closed when it fails");

    const ctrlO = async () => { await tab.evaluate(`document.activeElement.blur(); 1`); await tab.press("Control+o"); await wait(150); };
    await ctrlO();
    await is("oooooo", "Ctrl+O opens all, over what was closed by hand");
    await emit(read("g"), end("g", "read", "1:x"));
    await is("ooooooo", "a new step follows an opened chat");
    await ctrlO();
    await is("ccccccc", "Ctrl+O again closes all");
    await emit(start("h", "bash", { command: "make" }));
    await head(0);
    await is("occcccco", "after closing all, one opened by hand is open and new work shows again");

    // Ten quick reads in a row: none opens, and each adds only its own row.
    await tab.evaluate(`(() => { window.__opens = 0; new MutationObserver((all) => { for (const m of all) if (m.type === "attributes" && m.target.getAttribute("aria-expanded") === "true") window.__opens++; else for (const n of m.addedNodes) if (n.querySelector?.('.tv-head[aria-expanded="true"]')) window.__opens++; }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-expanded"] }); })()`);
    for (let n = 0; n < 10; n++) {
      await emit(read(`quick${n}`));
      if (n === 5) await shot?.(tab, "quick-reads-running");
      await emit(end(`quick${n}`, "read", "1:x\n2:y"));
    }
    check((await tab.evaluate(`window.__opens`)) === 0, `quick reads opened ${await tab.evaluate(`window.__opens`)} times`);
    await shot?.(tab, "quick-reads-done");

    // Reading higher up: nothing the newest steps do may move the text.
    await ctrlO(); await ctrlO(); await ctrlO();
    const rows = Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n");
    await emit(end("h", "bash", rows), start("i", "read", { path: "i.txt" }));
    await wait(500);
    const where = () => tab.evaluate(`(() => { let s = document.querySelector(".stepview"); while (s && !(s.scrollHeight > s.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement; window.__scroller = s; return JSON.stringify([Math.round(window.__scroller.scrollTop), Math.round(document.querySelector(".stepview").getBoundingClientRect().top), window.__scroller.scrollHeight - window.__scroller.scrollTop - window.__scroller.clientHeight < 36]); })()`);
    const bottom = JSON.parse(await where());
    check(bottom[2], `the chat did not follow its newest step: ${bottom}`);
    await emit(end("i", "read", rows, true));
    await wait(500);
    check(JSON.parse(await where())[2], "the chat did not follow a step that opened because it failed");
    await emit(start("slow", "grep", { pattern: "x", path: "a" }));
    await wait(1600);
    check((await shown()).endsWith("o") && JSON.parse(await where())[2], "the chat did not follow a step that opened after a second");
    await emit(end("slow", "grep", "none"));
    for (let n = 0; n < 8; n++) await emit(start(`q${n}`, "bash", { command: "ls" }), end(`q${n}`, "bash", rows));
    await wait(700);
    check(JSON.parse(await where())[2], "the chat lost its newest line when steps came quickly");
    // At once, as a wheel does it: `scrollTop = 40` alone glides there (.scroll is smooth), and a slow computer is still on its way when the place is read.
    await tab.evaluate(`window.__scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -4000, bubbles: true })); window.__scroller.scrollTo({ top: 40, behavior: "instant" }); 1`);
    await wait(500);
    const before = await where();
    check(JSON.parse(before)[0] === 40, `the chat was moved away from where the person had scrolled to: 40 became ${before}`);
    await emit(start("j", "read", { path: "j.txt" }), end("j", "read", rows, true), start("k", "bash", { command: "x" }), end("k", "bash", rows));
    await wait(500);
    check((await where()) === before, `the text moved while reading higher up: ${before} became ${await where()}`);

    // Links: only the host opens one, and only a web address. A click, the middle button and Enter.
    await emit(start("w", "web_search", { query: "rates" }), end("w", "web_search", "found", false, { response: { provider: "x", sources: [{ title: "Web", url: "https://example.com/a" }, { title: "Script", url: "javascript:window.__ran=1" }, { title: "File", url: "file:///etc/passwd" }], citations: [], searchQueries: [] } }));
    if ((await tab.evaluate(`[...document.querySelectorAll(".stepview > .tv-card > button.tv-head")].at(-1).getAttribute("aria-expanded")`)) !== "true") await tab.click(`js/[...document.querySelectorAll(".stepview > .tv-card > button.tv-head")].at(-1)`);
    await wait(150);
    const links = await tab.count(".stepview a[href]");
    check(links >= 1, "the search step shows no links to press");
    const stood = await shown();
    for (let i = 0; i < links; i++) {
      await tab.evaluate(`document.querySelectorAll(".stepview a[href]")[${i}].scrollIntoView({ block: "center" }); 1`);
      const asked = () => tab.evaluate(`window.__opened.length`);
      const web = await tab.evaluate(`document.querySelectorAll(".stepview a[href]")[${i}].getAttribute("href").startsWith("https:")`);
      for (const [how, press] of [["a click", () => tab.click(`xpath/(//*[@data-testid="step"]//a[@href])[${i + 1}]`)], ["the middle button", () => tab.click(`xpath/(//*[@data-testid="step"]//a[@href])[${i + 1}]`, { button: "middle" })]]) {
        const n = await asked();
        await press();
        await wait(100);
        check((await asked()) === n + (web ? 1 : 0), `link ${i}: ${how} asked the host ${(await asked()) - n} times`);
      }
      await tab.evaluate(`document.querySelectorAll(".stepview a[href]")[${i}].focus(); 1`);
      await tab.press("Enter");
    }
    await wait(150);
    await is(stood, "a press on a link leaves the steps as they are");
    const [opened, left, ran, url] = JSON.parse(await tab.evaluate(`JSON.stringify([window.__opened, window.__left, window.__ran ?? null, location.pathname + location.search])`));
    check(opened.length >= 2 && opened.every((u) => u === "https://example.com/a"), `the host was asked to open ${JSON.stringify(opened)}`);
    check(left.length === 0 && ran === null && url === "/?mock", `the window followed a link: ${JSON.stringify([left, ran, url])}`);
  } finally { await tab.close(); }
  return wrong;
}
