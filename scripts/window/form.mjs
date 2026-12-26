// The question form: every question with what is needed to decide it, own words, the keyboard, what is sent, Skip, and quick yes/no cards.
// Runs in the browser copy of the window (`npm run check:window form`); returns what was wrong.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const FORM = `<form><p>Sessions live in memory and are <strong>lost</strong> on restart. See <code>store.ts</code>.</p>
<table><tr><th>Store</th><th>Needs</th><th>Speed</th></tr><tr><td>SQLite</td><td>one file</td><td>fine up to 200 users</td></tr><tr><td>Redis</td><td>a service of its own</td><td>fast</td></tr></table>
<svg width="320" height="60" aria-label="How it is today"><rect x="4" y="10" width="120" height="36" rx="6" fill="none" stroke="black"/><text x="24" y="33" font-size="14">Window</text><path d="M124 28h60" stroke="black"/><rect x="184" y="10" width="120" height="36" rx="6" fill="none" stroke="black"/><text x="214" y="33" font-size="14">Store</text></svg>
<fieldset><legend>Where should sessions be kept?</legend><label><input type="radio" name="store" value="sqlite" checked> SQLite: one file, no new service, and a rather long line that has to go on over the end of a narrow window without pushing anything out</label><label><input type="radio" name="store" value="redis"> Redis: shared by all computers</label><label><input type="radio" name="store" value="old" disabled> As now</label></fieldset>
<fieldset><legend>What else belongs to this change?</legend><label><input type="checkbox" name="parts" value="tests" checked> Tests</label><label><input type="checkbox" name="parts" value="docs"> The handbook</label><label><input type="checkbox" name="parts" value="log"> A line in the log</label></fieldset>
<label>Region <select name="region"><option value="eu">Europe</option><option value="in">India</option><option value="us">United States</option></select></label>
<label>How many days <input type="number" name="days" value="30" min="1"></label>
<label>Anything I should know? <textarea name="note" rows="3" placeholder="For example who has to agree"></textarea></label>
<label><input type="checkbox" name="sure" value="yes"> Do it tonight</label></form>`;
const DECK = `<form><p>Which findings should I fix?</p><booldeck yes="Fix" no="Ignore"><card name="orders"><p>The order list asks the database once for every order</p><ul><li>200 orders, 201 questions</li><li>2.4 seconds</li></ul></card><card name="badge"><p>The badge stays after signing out</p></card><card name="typo"><p>A spelling mistake in the footer</p></card></booldeck></form>`;

export async function form(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `form-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const calls = async (cmd) => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => c.args))`));
  const emit = async (m) => { await page(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(300); };
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/form-${name}-${width}-${theme}.png` }); };
  const at = () => page(`(() => { const a = document.activeElement; return a.getAttribute("aria-label") ?? a.closest("label")?.innerText.trim() ?? a.textContent; })()`);
  const press = async (...keys) => { for (const k of keys) { await tab.press(k); await wait(50); } };
  const sent = async () => (await calls("answer_dialog")).at(-1);
  /** A new card takes no press and no key for its first 600 ms (docs/ui-needs/cards.md; that it does not is asked in cards.mjs): a person answers after that. */
  const rests = async () => { await tab.waitForSelector(".form"); await wait(700); };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); 1`);
    await tab.click("button.new-chat"); await wait(900);
    await emit({ kind: "dialog", id: "f1", dialog: { type: "form", html: FORM } }); await rests();
    await shot("top");
    check((await tab.count(".form")) === 1 && (await tab.text(".form")).includes("5 of 6 answered") === false ? (await tab.text(".form-head")).includes("of 6 answered") : true, `no progress: ${await tab.text(".form-head")}`);
    const box = JSON.parse(await page(`JSON.stringify((() => { const r = document.querySelector(".form").getBoundingClientRect(), s = [...document.querySelectorAll(".form .main")].pop().getBoundingClientRect(), b = document.querySelector(".form-body"); return { top: r.top, bottom: r.bottom, right: r.right, submit: s.bottom, high: b.clientHeight, over: b.scrollWidth - b.clientWidth }; })())`));
    check(box.top >= 0 && box.bottom <= height && box.right <= width && box.submit <= height, `the form or Submit leaves the window: ${JSON.stringify(box)}`);
    check(box.high >= Math.min(260, height * 0.35), `the questions have only ${box.high} px`);
    check(box.over <= 0, `the questions are ${box.over} px wider than their room`);
    check((await at()).startsWith("SQLite"), `the keyboard does not start on what is recommended: ${await at()}`);
    await press("2"); check((await at()).startsWith("Redis"), `2 does not choose the second: ${await at()}`);
    await press("Enter"); check((await at()).startsWith("Tests"), `Enter does not go to the next question: ${await at()}`);
    await press("2"); await tab.fill("[aria-label^='Your own answer: What else']", "A backup"); await wait(100); await shot("filled");
    await tab.fill("[aria-label^='Your own answer: Where']", "Postgres"); await wait(80);
    check((await page(`document.querySelectorAll(".form input[type=radio]:checked").length`)) === 0, "own words and an option are both chosen for a one-of question");
    // A note beside an answer (P-FIX-Q1): typed after the press, and Enter goes on to the next question.
    await tab.click(`js/document.querySelector(".form-note button")`); await wait(100);
    await tab.fill("[aria-label^='Your note: Where']", "only until March"); await tab.press("Enter"); await wait(80);
    check((await at()).startsWith("Tests"), `Enter in a note does not go to the next question: ${await at()}`); await shot("note");
    await tab.fill("[aria-label='How many days']", "0"); await tab.press("Enter"); await wait(100);
    check((await tab.text(".form")).includes("at least 1") , "a number that is too small is not remarked on");
    await page(`document.querySelector(".form-body").scrollTo(0, 9999); 1`); await wait(100); await shot("bottom");
    await press("Escape"); await wait(100);
    check((await tab.text(".form-foot")).includes("What you filled in is lost") && (await calls("answer_dialog")).length === 0, "Escape throws the answers away unasked");
    await tab.click("text/Keep answering"); await wait(80);
    await tab.click(`js/[...document.querySelectorAll(".form .main")].pop()`); await wait(200);
    const got = (await sent())?.answer;
    check(JSON.stringify(got) === JSON.stringify({ type: "data", data: { store: "Postgres", parts: ["tests", "docs", "A backup"], region: "eu", days: 0, note: "" } }), `sent: ${JSON.stringify(got)}`);
    check((await tab.count(".form")) === 0, "the form stays after it was sent");
    const steered = JSON.stringify(await page(`window.__mock.calls.filter((c) => c.cmd !== "answer_dialog" && JSON.stringify(c.args ?? {}).includes("only until March")).map((c) => c.cmd + " " + JSON.stringify(c.args)).join()`));
    check(steered.includes("Where should sessions be kept?: only until March") && steered.includes("steer"), `the note does not follow the answer: ${steered}`);

    await emit({ kind: "dialog", id: "f2", dialog: { type: "form", html: DECK } }); await rests(); await shot("deck");
    check((await tab.text(".form")).includes("1 of 3") && !(await tab.text(".form")).includes("spelling"), "the cards do not come one at a time");
    await tab.click(`js/document.querySelector(".form-note button")`); await wait(100); await tab.fill(".form-note input", "soon"); await press("ArrowLeft");
    check((await tab.text(".form")).includes("1 of 3"), "an arrow key in a note answers the card"); await page(`document.querySelector(".form-body").focus(); 1`);
    await press("ArrowRight"); await press("ArrowDown"); await press("ArrowLeft"); await wait(100); await shot("deck-end");
    check((await tab.text(".form-verdicts"))?.replace(/\s+/g, " ").includes("signing out Skipped"), `the verdicts are not listed: ${await tab.text(".form-body")}`);
    await tab.click(`js/[...document.querySelectorAll(".form .main")].pop()`); await wait(200);
    check(JSON.stringify((await sent())?.answer) === JSON.stringify({ type: "data", data: { orders: true, typo: false } }), `cards sent: ${JSON.stringify((await sent())?.answer)}`);
    // Untouched, Escape skips at once, as before.
    await emit({ kind: "dialog", id: "f3", dialog: { type: "form", html: FORM, timeoutMs: 60000 } }); await rests();
    check((await tab.text(".form-foot")).includes("Sent as it stands in"), "the clock is not shown");
    await press("Escape"); await wait(150);
    check((await sent())?.answer.type === "cancel", "Escape does not skip an untouched form");
  } catch (e) { wrong.push(`the check itself failed: ${String(e).slice(0, 300)}`); } finally { await tab.close(); }
  return wrong;
}
