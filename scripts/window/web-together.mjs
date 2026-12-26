// Searches, pages read and browser steps that follow each other are one block; an answer that rests on the web shows its sources. Run by run-checks.mjs (`web`).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]", BLOCK = "[data-testid=step-block]";
const start = (id, name, args) => ({ kind: "toolStart", id, name, intent: null, view: { args } });
const end = (id, name, text, details, more = {}) => ({ kind: "toolEnd", id, name, isError: false, view: { result: { content: [{ type: "text", text }], details, isError: false } }, ...more });
const found = (id, word, extra = []) => end(id, "web_search", `found ${word}`, { response: { provider: "x", sources: [1, 2, 3].map((k) => ({ title: `${word} source ${k}`, url: `https://www.example.com/${word}/${k}`, snippet: `What it says about ${word}.` })).concat(extra), citations: [], searchQueries: [] } });
const QUESTIONS = ["copper price today", "why copper is rising this week", "copper stocks in the three large warehouses of the exchange", "strike at the largest mine", "forecast of banks for next year"], WORDS = ["copper", "rising", "stocks", "strike", "forecast"];
const PAGES = ["https://www.example.org/markets/metals/weekly-report", "https://news.example.net/mines/strike", "https://data.example.com/series/copper"];

export async function webTogether(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: "web-together", url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  try {
    const page = (script) => tab.evaluate(script), shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/web-${name}-${width}.png` }); };
    const emit = async (...all) => { for (const m of all) await page(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(150); };
    const block = (n) => page(`(() => { const b = document.querySelectorAll("${BLOCK}")[${n}]; if (!b) return null; const steps = [...b.parentElement.querySelectorAll(":scope > .stepblock-steps > .stepview")]; return { kind: b.dataset.kind, state: b.dataset.state, title: b.querySelector(".stepblock-title").textContent, counts: [...b.querySelectorAll(".stepblock-count")].map((c) => c.textContent).join(", "), about: b.querySelector(".stepblock-about")?.textContent ?? "", open: b.querySelector("button").getAttribute("aria-expanded"), clock: b.querySelectorAll(".step-clock").length, steps: steps.map((s) => s.dataset.state), says: steps.map((s) => s.textContent) }; })()`);
    const ask = async (text) => { await tab.fill(BOX, text); await tab.press("Enter", { selector: BOX }); await wait(250); await emit({ kind: "agentStart" }); };
    const over = async (id, text) => { await emit({ kind: "assistantDelta", messageId: id, text }, { kind: "promptResult", id: null, status: "completed", settled: true, error: null }); await page(`window.__end({ status: "completed", text: null }); 1`); await wait(1100); };
    /** Scrolled there as a hand does it: a wheel tells the chat that it is read further up. */
    const reach = async (what) => { await page(`(() => { const e = ${what}, box = e.closest(".scroll"); box.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true })); box.scrollTo({ top: box.scrollTop + e.getBoundingClientRect().top - box.getBoundingClientRect().top - 60, behavior: "instant" }); return 1; })()`); await wait(300); return `js/${what}`; };
    const fits = async (when) => check(await page(`document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(".stepblock, .sources")].every((e) => e.scrollWidth <= e.clientWidth + 1)`), `${when}: something is wider than its place`);

    await tab.waitForText("New chat", { timeout: 15000 });
    // Every step shows what it did unless the person chose short (expandAll.ts): a block of searches comes open. What a closed one says is looked at in short.
    await tab.click("button.new-chat"); await wait(600);
    await emit({ kind: "agentStart" }, ...["one", "two", "three"].map((query, n) => start(`d${n}`, "web_search", { query }))); await wait(600);
    check((await block(0))?.open === "true", `a block of searches does not show its work: ${JSON.stringify(await block(0))}`); await shot("shown");
    await page(`localStorage.setItem("lios.expand", "0"); location.reload(); 1`); await wait(1500); await tab.waitForText("New chat", { timeout: 15000 });
    await page(`{ const h = window.__mock.handlers; window.__opened = []; h.open_link = (a) => { window.__opened.push(a.url); }; h.send_prompt = () => new Promise((r) => { window.__end = r; }); } 1`);
    await tab.click("button.new-chat"); await wait(600);

    // The first browser step on a computer: the browser itself is fetched, and the step says so until it is there.
    await page(`window.__mock.handlers.browser_is_here = () => !!window.__fetched; 1`);
    await ask("Look at the page"); await emit(start("b0", "eval", { language: "js", title: "Open the page", code: `const tab = await browser.open({ name: "prices", url: "https://www.example.org" });` })); await wait(400);
    const coming = () => page(`[...document.querySelectorAll(".stepview [role=status]")].some((e) => e.textContent.includes("The browser is being fetched") && e.getClientRects().length > 0)`);
    check(await coming(), "nothing says that the browser is being fetched"); await fits("fetching"); await shot("fetching");
    await page("window.__fetched = true; 1"); await wait(2300); check(!(await coming()), "the browser is there and it is still said to be fetched");
    await emit(end("b0", "eval", "opened")); await over("b0a", "Opened."); await tab.click("button.new-chat"); await wait(600);

    // Five questions and three pages at the same time; the second question is slow, the fourth is refused and the second page does not open (as the engine tells it: tests/replay/tool-web-parallel).
    await ask("What does copper cost, and why?");
    await emit(...QUESTIONS.map((query, n) => start(`s${n}`, "web_search", { query })), ...PAGES.map((path, n) => start(`p${n}`, "read", { path })));
    await wait(1200);
    let [s, p] = [await block(0), await block(1)];
    check((await tab.count(BLOCK)) === 2 && s?.title === "Searching the web: 5 questions" && p?.title === "Reading 3 web pages", `running: ${s?.title} / ${p?.title}`);
    check(s?.counts === "0 of 5 finished" && s.open === "false" && s.steps.length === 0 && s.clock === 1 && s.state === "running", `running, closed: ${JSON.stringify(s)}`);
    check(QUESTIONS.every((q) => s?.about.includes(q)) && p?.about.includes("www.example.org/markets/metals/weekly-report"), `the block names what is asked: ${s?.about} / ${p?.about}`);
    await fits("running"); await shot("running");
    await emit(found("s4", WORDS[4]), found("s0", WORDS[0], [{ title: "Script", url: "javascript:window.__ran=1" }, { title: "File", url: "file:///etc/passwd" }]), end("s3", "web_search", "The search service refused this question.", { error: "refused", response: { provider: "x", sources: [] } }), found("s2", WORDS[2]));
    await emit(end("p0", "read", "# The weekly metals report\n\nCopper rose.", { finalUrl: PAGES[0], method: "local" }), end("p1", "read", "URL: x", { finalUrl: PAGES[1], method: "failed" }), end("p2", "read", "no heading here", { finalUrl: PAGES[2], method: "local" }));
    [s, p] = [await block(0), await block(1)];
    check(s?.counts === "4 of 5 finished, 1 did not work" && s.state === "running" && s.steps.join() === "failed" && s.says[0].includes("refused"), `one slow, one failed, closed: ${JSON.stringify(s)}`);
    check(p?.title === "Read 3 web pages" && p.counts === "1 did not work" && p.state === "some" && p.steps.join() === "failed" && p.says[0].includes("This page did not open."), `pages: ${JSON.stringify(p)}`);
    await shot("one-failed");

    // Opened: every question has its own light and its own result, in the order they were asked.
    await tab.click(await reach(`document.querySelectorAll("${BLOCK} > button")[0]`)); await wait(250);
    s = await block(0);
    check(s?.open === "true" && s.steps.join() === "done,running,done,failed,done" && s.clock === 0 && s.says.every((t, n) => t.includes(QUESTIONS[n])), `opened: ${JSON.stringify(s)}`);
    const third = `document.querySelector("${BLOCK}").parentElement.querySelectorAll(".stepview > .tv-card > .tv-head")[2]`;
    await tab.click(await reach(third)); await wait(200);
    s = await block(0);
    check(s?.says[2].includes("stocks source 1") && !/(copper|forecast|rising) source/.test(s.says[2]), `the third question holds its own result: ${s?.says[2].slice(0, 200)}`);
    await fits("opened"); await shot("opened");
    await page(`document.querySelector("${BLOCK}").parentElement.querySelectorAll(".stepview")[2].__same = 1`);
    await emit(found("s1", WORDS[1]));
    s = await block(0);
    check(s?.title === "Searched the web: 5 questions" && s.counts === "1 did not work" && s.state === "some" && s.steps.join() === "done,done,done,failed,done", `all over: ${JSON.stringify(s)}`);
    check(await page(`(() => { const x = document.querySelector("${BLOCK}").parentElement.querySelectorAll(".stepview")[2]; return !!x.__same && x.querySelector(".tv-head").getAttribute("aria-expanded") === "true"; })()`), "the question somebody opened was drawn anew when another one ended");
    await tab.focus(`${BLOCK} > button`); await tab.press("Enter"); await wait(200); check((await block(0))?.open === "false", "Enter does not close the block");

    // The sources under the answer.
    check((await tab.count("[data-testid=sources]")) === 0, "sources stand there before there is an answer");
    await over("m1", `Copper costs more than last week, [as the forecast says](https://www.example.com/forecast/2). A strike and low stocks lifted the price.`);
    const list = () => page(`[...document.querySelectorAll("[data-testid=sources]")].at(-1) ? [...[...document.querySelectorAll("[data-testid=sources]")].at(-1).querySelectorAll("li")].map((l) => (l.querySelector(".source-n")?.textContent ?? "-") + " " + l.querySelector(".source-t").textContent + " @ " + (l.querySelector(".source-site")?.textContent ?? "") + " | " + (l.querySelector("a")?.getAttribute("href") ?? "")) : []`);
    let sources = await list();
    check(sources.length === 3 && sources[0] === "- forecast source 2 @ example.com | https://www.example.com/forecast/2" && sources[1] === `- The weekly metals report @ example.org | ${PAGES[0]}` && sources[2] === `- data.example.com/series/copper @  | ${PAGES[2]}`, `sources: ${JSON.stringify(sources)}`);
    await fits("sources"); await shot("sources");
    await tab.click(await reach("document.querySelector('.sources-more')")); await wait(200);
    const also = await page(`[...document.querySelectorAll("[data-testid=also-found] li")].map((l) => l.textContent + " | " + l.querySelector("a").getAttribute("href"))`);
    check((await tab.text(".sources-more")) === "Also found: 11 pages" && also.length === 11 && also.every((x) => / \| https:\/\//.test(x)) && !also.some((x) => /strike|Script|File|forecast source 2/.test(x)), `also found: ${JSON.stringify(also)}`);
    await fits("also found");
    await shot("all-sources");
    await tab.click(await reach("document.querySelector('.sources-more')")); await wait(200); check((await tab.count("[data-testid=also-found]")) === 0, "what was also found does not fold again");
    await tab.click(await reach("document.querySelectorAll('[data-testid=sources] a')[1]")); await tab.focus("js/document.querySelectorAll('[data-testid=sources] a')[0]"); await tab.press("Enter"); await wait(150);
    const [opened, ran] = JSON.parse(await page(`JSON.stringify([window.__opened, window.__ran ?? null, location.search])`));
    check(opened.join() === `${PAGES[0]},https://www.example.com/forecast/2` && ran === null, `a source is opened by the host: ${opened}`);

    // One search or two are steps as before; when a third one comes, what somebody opened stays open.
    await ask("And zinc?");
    const blocks = await tab.count(BLOCK);
    await emit(start("z0", "web_search", { query: "zinc price" }), found("z0", "zinc"));
    await tab.click(await reach(`[...document.querySelectorAll(".stepview > .tv-card > .tv-head")].at(-1)`)); await wait(200);
    await page(`window.__z = [...document.querySelectorAll(".stepview")].at(-1); 1`);
    await emit(start("z1", "web_search", { query: "zinc stocks" }), found("z1", "zinc"));
    check((await tab.count(BLOCK)) === blocks, "two searches are drawn as a block");
    // Read a little further up: the chat does not follow its end, and what is read stays where it is.
    await page(`(() => { const b = __z.closest(".scroll"); b.dispatchEvent(new WheelEvent("wheel", { deltaY: -140, bubbles: true })); b.scrollTo({ top: b.scrollTop - 140, behavior: "instant" }); return 1; })()`); await wait(700);
    const top = () => page(`__z.getBoundingClientRect().top`), stood = await top();
    await emit(start("z2", "web_search", { query: "zinc mines" }), found("z2", "zinc")); await wait(300);
    check(Math.abs((await top()) - stood) < 2, `the step that is read moved by ${Math.round((await top()) - stood)} points when the block began`);
    check(await page(`[...document.querySelectorAll(".stepview")].at(-3) === __z && __z.isConnected && __z.textContent.includes("zinc source 1")`), "a third search drew anew what was being read");
    // Shut and opened by hand the header stays under the hand, and the first step comes right under it.
    const head = `[...document.querySelectorAll("${BLOCK} > button")].at(-1)`, under = async () => { await tab.click(await reach(head)); await wait(250); return page(`${head}.getBoundingClientRect().top`); }, again = await under();
    await tab.press("Enter", { selector: `js/${head}` }); await wait(250);
    check(Math.abs((await page(`${head}.getBoundingClientRect().top`)) - again) < 2, `the header left the hand: ${again}, ${await page(`${head}.getBoundingClientRect().top`)}`);
    let z = await block(blocks);
    check(z?.open === "true" && z.steps.length === 3, `a third search shut what was being read: ${JSON.stringify(z)}`);
    // A Suite's own source keeps its place and its form in front of the web's; the same page is named once.
    await emit(start("f", "read", { path: "report.txt" }), end("f", "read", "x", undefined, { sources: [{ name: "Year report 2026", asOf: "2026-12-31", url: "https://example.com/report" }] }));
    await over("m2", "Zinc stands still [2].");
    sources = await list();
    check(sources.length === 1 && sources[0].startsWith("1 Year report 2026 · 31 Dec 2026") && (await page(`[...document.querySelectorAll(".sources-more")].at(-1).textContent`)) === "Also found: 3 pages", `a Suite's source and the web's: ${JSON.stringify(sources)}`);

    // The step opens itself when it failed: that is nobody's press, and the block is shut when it begins.
    await ask("And tin?");
    const tin = await tab.count(BLOCK);
    await emit(start("t0", "web_search", { query: "tin price" }), found("t0", "tin"), start("t1", "web_search", { query: "tin stocks" })); await wait(1200);
    await emit(end("t1", "web_search", "refused", { error: "refused", response: { provider: "x", sources: [] } }), start("t2", "web_search", { query: "tin mines" }), found("t2", "tin"));
    check((await block(tin))?.open === "false", `a step that opened by itself opened the whole block: ${JSON.stringify(await block(tin))}`);
    await over("m4", "Tin rose.");

    // A job in the browser: its pictures stay in sight while the block is shut, the newest large.
    await ask("Look at the price page");
    const code = (what) => `const tab = await browser.open({ name: "prices", url: "https://example.com" });\nawait tab.${what};\nawait tab.screenshot();`, at = await tab.count(BLOCK);
    /** A picture as large as a page, with its number on it. */
    const picture = (n) => page(`(() => { const c = document.createElement("canvas"); c.width = 1000; c.height = 620; const g = c.getContext("2d"); g.fillStyle = ["#234", "#342", "#423"][${n}]; g.fillRect(0, 0, 1000, 620); g.fillStyle = "#fff"; g.font = "300px sans-serif"; g.fillText("${n + 1}", 420, 400); return c.toDataURL("image/png").split(",")[1]; })()`), made = [await picture(0), await picture(1), await picture(2)];
    for (const [n, title] of ["Open the page", "Show all prices", "Pick this week"].entries()) await emit(start(`b${n}`, "eval", { language: "js", title, code: code(`click("${n}")`) }), end(`b${n}`, "eval", `step ${n}`, undefined, { images: [{ mimeType: "image/png", data: made[n] }] }));
    await wait(300);
    const job = await block(at);
    check(job?.title === "Used the browser: 3 steps" && job.about === "Open the page · Show all prices · Pick this week" && job.steps.length === 0, `the browser job: ${JSON.stringify(job)}`);
    const [large, ...small] = JSON.parse(await page(`JSON.stringify([...document.querySelectorAll(".stepblock-pictures img")].map((i) => [i.src.split(",")[1], Math.round(i.getBoundingClientRect().width)]))`));
    check(large?.[0] === made[2] && large[1] > 250 && small.length === 2 && small[0][0] === made[1] && small[1][0] === made[0] && small.every(([, w]) => w > 60 && w <= 112), `the newest picture large, those before it small: ${[large, ...small].map((x) => x?.[1])}`);
    await fits("pictures"); await shot("browser");
    await tab.click(await reach(`[...document.querySelectorAll("${BLOCK} > button")].at(-1)`)); await wait(250);
    check((await block(at))?.steps.length === 3 && (await tab.count(".stepblock-pictures")) === 0 && (await page(`[...document.querySelectorAll(".stepblock")].at(-1).querySelectorAll(".stepview img").length`)) === 3, "opened, every step has its own picture");
    await over("m3", "Here is the page.");
  } catch (e) { wrong.push(String(e)); } finally { await tab.close(); }
  return wrong;
}
