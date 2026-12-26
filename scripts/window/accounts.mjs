// Several accounts of a provider, the models that take over, and saved sets: what each screen shows and what each press asks of the app, in light and
// dark at the three widths. Runs like the other checks (see run-checks.mjs); returns what was wrong, [] when all held.
import { accountsPage } from "./places.mjs";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const LONG = "a.very.long.name.of.a.person.at.the.finance.department@subsidiary.of.a.large.company.example.test";

/** In the page: two providers signed in, one with three accounts, with everything the app is asked kept in `__told`. */
export const WORLD = `{ const h = window.__mock.handlers; const now = Date.now(); window.__told = []; window.__settings = {};
  const tell = (name, answer) => { h[name] = (a) => { window.__told.push([name, JSON.parse(JSON.stringify(a ?? {}))]); return answer(a); }; };
  tell("look_for_models", () => null);
  window.__people = [{ id: 11, label: "work@example.test", detail: "Acme Research", active: true, key: false }, { id: 12, label: "home@example.test", detail: "", active: false, key: false }, { id: 13, label: ${JSON.stringify(LONG)}, detail: "Team plan of a company with a long name", active: false, key: false }];
  window.__kept = {};
  h.account_cards = () => [{ id: "openai-codex", title: "Sign in with ChatGPT", connected: false, group: "popular" }, { id: "anthropic", title: "Sign in with Claude", connected: window.__people.length > 0, group: "popular" }, { id: "google", title: "Gemini API key", connected: true, group: "key" }];
  h.account_list = (a) => a.providerId === "anthropic" ? window.__people : [];
  h.account_kept = () => window.__kept;
  h.list_models = () => [{ provider: "anthropic", id: "opus", name: "Claude Opus 5.6", reasoning: true }, { provider: "anthropic", id: "haiku", name: "Claude Haiku 5", reasoning: true }, { provider: "google", id: "gemini", name: "Gemini 4 Pro", reasoning: true }, { provider: "openrouter", id: "gemini", name: "Gemini 4 Pro", reasoning: true }];
  const view = h.session_view; h.session_view = () => ({ ...view(), model: window.__model ?? { provider: "anthropic", id: "opus", name: "Claude Opus 5.6" } });
  tell("account_keep", (a) => { window.__kept = a.account === null ? {} : { [a.provider]: a.account }; return null; });
  tell("account_login", () => null);
  tell("account_usage", () => [
    { provider: "anthropic", account: null, who: "work@example.test", signInAgain: false, limits: [{ label: "5 hours", leftPercent: 0, resetsAt: now + 5400000, usedUp: true }, { label: "7 days", leftPercent: 18, resetsAt: now + 260000000, usedUp: false }] },
    { provider: "anthropic", account: null, who: "home@example.test", signInAgain: false, limits: [{ label: "5 hours", leftPercent: 74, resetsAt: now + 9000000, usedUp: false }, { label: "7 days", leftPercent: 91, resetsAt: now + 360000000, usedUp: false }] },
    { provider: "anthropic", account: null, who: ${JSON.stringify(LONG)}, signInAgain: true, limits: [] }]);
  h.account_resets = () => [{ provider: "anthropic", account: 11, who: "work@example.test", ready: 1, expiresAt: new Date(now + 900000000).toISOString() }];
  tell("account_use_reset", () => null);
  h.setting_overrides = () => JSON.parse(JSON.stringify(window.__settings));
  tell("change_setting", (a) => { if (a.value === null) delete window.__settings[a.key]; else window.__settings[a.key] = a.value; return null; });
  tell("choose_model", (a) => { window.__model = { provider: a.provider, id: a.modelId, name: a.modelId }; return null; });
} 1`;

export async function accounts(browser, { port = 1420, width = 900, height = 700, theme = "light", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `accounts-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (script) => tab.evaluate(script);
  const told = async (name) => JSON.parse(await page(`JSON.stringify(window.__told.filter((t) => t[0] === ${JSON.stringify(name)}).map(([, { run, ...asked }]) => asked))`));
  const shot = async (name) => {
    check(await page(`{ const b = document.querySelector(".sp-body"); b ? b.scrollWidth <= b.clientWidth + 1 : true }`), `${name}: something is wider than the window`);
    if (shots) await tab.screenshot({ path: `${shots}/accounts-${name}-${width}-${theme}.png`, silent: true });
  };
  /** A box by the words of its label. */
  const field = (label) => `js/[...document.querySelectorAll("label")].find((l) => l.textContent.trim() === ${JSON.stringify(label)})?.control`;
  const menu = (label) => `[role=combobox][aria-label^=${JSON.stringify(`${label}:`)}]`;
  const choose = async (label, value) => { await tab.click(menu(label)); await tab.waitForSelector(".k-list"); await page(`document.querySelector('.k-option[data-id=${JSON.stringify(value)}]').scrollIntoView({ block: "nearest" }); 1`); await wait(60); await tab.click(`.k-option[data-id=${JSON.stringify(value)}]`); await wait(200); };
  const flip = async (label) => { await tab.click(`button[aria-label=${JSON.stringify(label)}]`); await wait(250); };
  const open = async (words) => { await tab.click(`text/${words}`); await wait(400); }; // a part that closes stands there for 180 ms more, and would be counted
  /** In a large window the whole of a tab is seen without scrolling. In a small one the page scrolls, as the sheet of the account did: then what one came for stands in view at once (`first`),
   *  everything else is reached by scrolling and by the keyboard (Option+Tab, the way WebKit has to go to every control), in view and with nothing over it, and nothing is cut at the end. */
  const fits = async (what, first = [], /** More than one large window can hold, since everything of today's page stands on it. */ long = false) => {
    if (width >= 1500 && !long) check(await page(`{ const b = document.querySelector(".sp-body"); b.scrollHeight <= b.clientHeight + 1 }`), `${what} does not fit the window (${await page(`{ const b = document.querySelector(".sp-body"); b.scrollHeight + " in " + b.clientHeight }`)})`);
    const IN = `const b = document.querySelector(".sp-body"), v = b.getBoundingClientRect(), whole = (e) => { const r = e.getBoundingClientRect(); return r.top >= v.top - 1 && r.bottom <= v.bottom + 1; }, free = (e) => { const r = e.getClientRects()[0], top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!top && (e.contains(top) || top.closest("label")?.control === e); }, name = (e) => (e.getAttribute("aria-label") || e.innerText || e.labels?.[0]?.innerText || e.tagName).trim().slice(0, 40), all = [...b.querySelectorAll("button, input, select, textarea, a[href], summary")].filter((e) => e.getClientRects().length && !e.disabled && e.tabIndex >= 0 && !(e.type === "radio" && !e.checked && b.querySelector('input[type=radio][name="' + e.name + '"]:checked'))); `;
    const ask = async (body) => JSON.parse(await page(`JSON.stringify((() => { ${IN} ${body} })())`));
    await page(`document.querySelector(".sp-body").scrollTop = 0; 1`);
    for (const selector of first) check(await ask(`const e = document.querySelector(${JSON.stringify(selector)}); return !!e && whole(e) && free(e);`), `${what}: ${selector} is not in view at once`);
    const names = await ask("return all.map(name);"), met = new Set();
    await ask("all[0].focus(); return 1;");
    for (let i = 0; i < names.length + 2; i++) {
      const at = await ask("const i = all.indexOf(document.activeElement); return i < 0 ? null : { i, whole: whole(all[i]), free: free(all[i]) };"); if (!at || met.has(at.i)) break;
      met.add(at.i); check(at.whole && at.free, `${what}: with the keyboard on ${names[at.i]} it is out of view or under something`); await tab.press("Alt+Tab"); await wait(20);
    }
    check(met.size === names.length, `${what}: the keyboard never comes to ${names.filter((_, i) => !met.has(i)).join(" | ")}`);
    await page(`document.querySelector(".sp-body").scrollTop = 1e6; 1`); await wait(60);
    check(await ask("const last = b.firstElementChild.lastElementChild; return last.getBoundingClientRect().bottom <= v.bottom + 1 && (!all.length || (whole(all.at(-1)) && free(all.at(-1))));"), `${what}: the end of the page is cut`);
    await page(`document.querySelector(".sp-body").scrollTop = 0; 1`);
  };
  const said = () => page(`document.querySelector("[data-testid=models-said]")?.innerText ?? ""`);
  const setting = async (key) => JSON.parse(await page(`JSON.stringify(window.__settings[${JSON.stringify(key)}] ?? null)`));
  const top = (selector) => page(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: "start" }); 1`);
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); ${WORLD}`);
    await tab.click("button.new-chat"); await wait(700);

    // Nobody signed in: only the ways to sign in.
    await page(`window.__all = window.__people; window.__people = []; const own = window.__mock.handlers.account_cards; window.__cards = own; window.__mock.handlers.account_cards = () => own().map((c) => ({ ...c, connected: false })); 1`);
    await accountsPage(tab); await tab.waitForSelector("[data-testid=card-anthropic]");
    check(await tab.count("[data-testid=check-left]") === 0 && await tab.count(".accounts") === 0, "with nobody signed in there is something about accounts"); await wait(900); await fits("signing in", ["[data-testid=card-anthropic]", "[data-testid=card-anthropic] button"], true);
    await shot("1-nobody");
    await tab.press("Escape"); await wait(200);
    await page(`window.__people = window.__all; window.__mock.handlers.account_cards = window.__cards; { const own = window.__mock.handlers.account_usage; window.__mock.handlers.account_usage = (a) => new Promise((r) => { window.__answer = () => r(own(a)); }); } 1`);

    // Three accounts of one provider.
    await accountsPage(tab); await tab.waitForSelector("[data-testid=accounts-anthropic]"); await wait(200);
    const list = await tab.text("[data-testid=accounts-anthropic]");
    for (const words of ["Choose by itself", "work@example.test", "in use now", "home@example.test", LONG]) check(list.includes(words), `the list of accounts does not say ${words}`);
    await tab.waitForText("Asking what is left"); await shot("2-asking");
    await page("window.__answer(); 1"); await tab.waitForText("Used up, new"); await wait(200);
    const left = await tab.text("[data-testid=accounts-anthropic]");
    check(/74% left, new \S/.test(left), "what is left does not say 74% left and when it is new");
    for (const words of ["18% left, new", "no longer accepts this sign-in", "Use a saved reset (1)"]) check(left.includes(words), `what is left does not say ${words}`);
    await wait(900); await fits("three accounts", ["[data-testid=accounts-anthropic] li, [data-testid=accounts-anthropic] label"], true); await shot("3-left");
    await open("Other providers (sign in with a key)");
    check((await tab.text("[data-testid=account]")).includes("Uses a key set on this computer") && await page(`document.querySelector("[data-testid=card-google] button") === null`), "a key from outside has a button, or does not say where it is removed");
    await page(`document.querySelector(".sp-body").scrollTop = 1e6; 1`); await shot("4-key-outside"); await open("Other providers (sign in with a key)");
    await tab.click("text/home@example.test"); await wait(300);
    check((await told("account_keep")).length === 1 && (await told("account_keep"))[0].account === 12, "choosing an account does not ask for that account");
    check(await page(`[...document.querySelectorAll("[data-testid=accounts-anthropic] input[type=radio]")].map((r) => r.checked).join()`) === "false,false,true,false", "the chosen account is not the picked one");
    await tab.focus("[data-testid=accounts-anthropic] input[type=radio]:checked"); await tab.press("ArrowUp"); await wait(300); await page("1");
    check((await told("account_keep")).at(-1)?.account === 11, "the arrow key does not go to the account above");
    await tab.click("text/Choose by itself"); await wait(300);
    check((await told("account_keep")).at(-1)?.account === null, "the chat cannot be let choose by itself again");
    await page(`{ const own = window.__mock.handlers.account_keep; window.__keep = own; window.__mock.handlers.account_keep = () => { throw "Wait until this answer is finished, then choose the account."; }; } 1`);
    await tab.click("text/home@example.test"); await tab.waitForText("Wait until this answer is finished"); await page(`document.querySelector(".sp-body").scrollTop = 1e6; 1`); await shot("5-refused");
    check(await page(`document.querySelector("[data-testid=accounts-anthropic] input[type=radio]").checked`), "a refused choice looks as if it had been made");
    await page(`window.__mock.handlers.account_keep = window.__keep; 1`);

    // While the account is changed the list says so and waits; the message box does not.
    await page(`window.__mock.handlers.account_keep = () => new Promise((r) => { window.__kept_done = () => r(null); }); 1`);
    await tab.click("text/home@example.test"); await wait(200);
    check((await tab.text("[data-testid=account]")).includes("Changing the account…"), "nothing says that the account is being changed");
    check(await page(`[...document.querySelectorAll("[data-testid=accounts-anthropic] input[type=radio]")].every((r) => r.disabled) && !document.querySelector("textarea[aria-label=Message]")?.disabled`), "while the account is changed the list takes presses, or the message box is held");
    await page(`window.__kept_done(); 1`); await wait(300);
    check(!(await tab.text("[data-testid=account]")).includes("Changing the account…"), "the word of changing stays after it is over");
    // The chat goes on with another account while the window stands open, and the choice cannot be read: both are shown.
    await page(`window.__mock.handlers.account_keep = window.__keep; window.__mock.handlers.account_kept = () => { throw "The accounts you chose for your chats could not be read."; }; window.__mock.emit({ kind: "note", tone: "info", source: "account", text: "The account you chose could not answer; the chat goes on with another one", replaces: true }); 1`); await wait(400);
    check((await tab.text("[data-testid=account]")).includes("could not be read") && (await tab.count("[data-testid=accounts-anthropic] input[type=radio]")) === 4, "a choice that cannot be read is not said, or the list is gone");
    await page(`window.__mock.handlers.account_kept = () => window.__kept; window.__mock.emit({ kind: "note", tone: "info", source: "account", text: "This chat keeps to the account you chose", replaces: true }); 1`); await wait(400);
    check(!(await tab.text("[data-testid=account]")).includes("could not be read"), "the failure stays after it was read again");

    // A reset is spent only by a press meant for it: the keyboard stands on "Keep it".
    const ASK = "[data-testid=reset-ask]", OFFER = "text/Use a saved reset (1)", spent = async () => (await told("account_use_reset")).length, on = () => page(`document.activeElement.innerText.trim()`);
    await tab.click(OFFER); await tab.waitForSelector(ASK); await wait(100);
    check((await tab.text(ASK)).includes("Use the saved reset of work@example.test? Its limits start fresh now, and the reset is gone. Unused, it lapses "), `the question reads ${await tab.text(ASK)}`);
    check((await on()) === "Keep it", `the keyboard stands on ${await on()}`); await top(ASK); await shot("6-reset-question");
    await tab.press("Enter"); await wait(150); check((await spent()) === 0 && (await tab.count(ASK)) === 0 && (await on()) === "Use a saved reset (1)", `Enter on Keep it: used ${await spent()}, the keyboard is on ${await on()}`);
    await tab.press("Enter"); await tab.waitForSelector(ASK); await tab.press("Escape"); await wait(150);
    check((await spent()) === 0 && (await tab.count(ASK)) === 0 && (await tab.count(".sp")) === 1 && (await on()) === "Use a saved reset (1)", "Escape uses a reset, closes more than the question, or loses the keyboard");
    // The provider does not answer in time: the reset may be gone. It is said, and not offered again before the figures were read anew.
    await page(`window.__use = window.__mock.handlers.account_use_reset; window.__mock.handlers.account_use_reset = (a) => { window.__use(a); throw "The provider did not answer in time. The reset may have been used: check what is left before you try again."; }; 1`);
    await tab.click(OFFER); await tab.waitForSelector(ASK); await tab.click("text/Use the reset"); await tab.waitForText("may have been used");
    check((await spent()) === 1 && (await tab.count("[data-reset-of]")) === 0, `after no answer: ${await spent()} used, offered again ${await tab.count("[data-reset-of]")} times`);
    await tab.press("Escape"); await wait(400); await accountsPage(tab); await tab.waitForSelector("[data-testid=accounts-anthropic]"); await wait(300);
    check((await tab.count("[data-reset-of]")) === 0, "the page opened again offers the reset from old figures");
    await page("window.__answer(); 1"); await tab.waitForText("Use a saved reset (1)");
    await page(`window.__mock.handlers.account_use_reset = window.__use; 1`);
    await tab.click(OFFER); await tab.waitForSelector(ASK); await tab.click("text/Use the reset"); await wait(200);
    check(JSON.stringify((await told("account_use_reset")).at(-1)) === JSON.stringify({ provider: "anthropic", account: 11 }) && (await spent()) === 2, "the reset of another account was used, or none");
    await page("window.__answer(); 1"); await wait(200);
    await flip("Hide names and amounts");
    check(!(await tab.text("[data-testid=account]")).includes("example.test") && (await tab.text("[data-testid=account]")).includes("Account 3"), "a name is shown while names are hidden");
    await top("[data-testid=account]"); await shot("7-hidden");
    await flip("Hide names and amounts");
    await tab.click("text/Add another account"); await wait(200);
    check(JSON.stringify(await told("account_login")) === JSON.stringify([{ providerId: "anthropic" }]), "adding an account does not start the sign-in of that provider");

    // The models. The window keeps its size from tab to tab.
    const tall = () => page(`document.querySelector(".sp").getBoundingClientRect().height`), height0 = await tall();
    // The other tabs, with the keyboard: the arrow goes to the next one.
    await tab.focus(".sp [role=tab][aria-selected=true]"); await tab.press("ArrowRight"); await tab.waitForSelector("[data-testid=models-page]"); await fits("the models"); await shot("8-models"); check(await tall() === height0, `the window changes its height from tab to tab: ${height0} to ${await tall()}`);
    await tab.click(menu("Main model")); await tab.waitForSelector(".k-list"); await wait(200);
    check(await page(`(() => { const l = document.querySelector(".k-list").getBoundingClientRect(), h = [...document.querySelectorAll(".sp button")].find((e) => e.textContent.trim().startsWith("Who goes on"))?.getBoundingClientRect(); return !h || l.bottom <= h.top || l.top >= h.bottom || l.right <= h.left || l.left >= h.right; })()`), "the open list of models lies over Who goes on");
    await tab.press("Escape"); await wait(100);
    await tab.focus(".sp [role=tab][aria-selected=true]"); await tab.press("ArrowRight"); await tab.waitForSelector("[data-testid=order-page]"); await wait(150); await fits("the order"); await shot("9-order-new");
    check((await tab.text(".chain")).includes("Claude Opus 5.6") && await tab.count(".chain li") === 1, "the list of models that take over is not empty at first");
    await tab.focus(menu("Add a model")); await tab.press("ArrowDown"); await tab.waitForSelector(".k-list"); await wait(150); check(await tab.count(".k-option") === 3, "the list of models that can be added is not open, or holds the first one"); await shot("10-list-open");
    await tab.press("Escape"); await wait(100); check(await tab.count(".k-list") === 0 && await tab.count(".sp") === 1, "Escape in a list closes the window under it");
    await choose("Add a model", "google/gemini"); await choose("Add a model", "anthropic/haiku");
    check(JSON.stringify(await setting("retry.fallbackChains")) === '{"default":["google/gemini","anthropic/haiku"]}', `the models that take over were saved as ${JSON.stringify(await setting("retry.fallbackChains"))}`);
    check((await said()).includes("holds at once, in the open chat too"), `nothing says when the list applies: ${await said()}`);
    await tab.focus("button[aria-label='Move Claude Haiku 5 up']"); await tab.press("Enter"); await wait(250);
    check((await setting("retry.fallbackChains")).default.join() === "anthropic/haiku,google/gemini", "the order cannot be changed with the keyboard");
    await page(`window.__settings["retry.fallbackChains"]["x/*"] = ["y/*"]; 1`);
    await tab.click("button[aria-label^='Remove Gemini']"); await wait(250);
    { const all = await setting("retry.fallbackChains"); check(all.default.join() === "anthropic/haiku" && all["x/*"]?.join() === "y/*", "a list made elsewhere was lost by a change here"); }
    await page(`window.__settings["retry.fallbackChains"].default.push("gone/model-that-is-not-here-any-more-and-has-a-long-name"); 1`);
    await choose("Add a model", "openrouter/gemini");
    check((await tab.text(".chain")).includes("Gemini 4 Pro through OpenRouter") && !(await tab.text(".chain")).includes("openrouter/"), "an entry of the order is shown by its id");
    await fits("the order"); await shot("11-order");
    // By dragging too (row V-04): the last entry over the one before it, and back. The test window has no hand that drags, so these are made pointer events.
    const was = (await setting("retry.fallbackChains")).default.join();
    const dragged = async (from, to) => { await page(`{ const all = [...document.querySelectorAll(".chain [data-can-drag]")], a = all[${from}], b = all[${to}].getBoundingClientRect(), r = a.getBoundingClientRect(), at = (type, y) => a.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 7, clientX: r.left + 10, clientY: y })); at("pointerdown", r.top + 5); window.__at = at; window.__to = b.top + 5; } 1`); await wait(60); await page("window.__at('pointermove', window.__to); 1"); await wait(80); };
    await dragged(1, 0); check((await tab.count(".chain [data-falls]")) === 1, "nothing shows where the model would fall"); await page("window.__at('pointerup', window.__to); 1"); await wait(250);
    check((await setting("retry.fallbackChains")).default.join() === was.split(",").reverse().join(), `dragging did not change the order: ${(await setting("retry.fallbackChains")).default.join()}`);
    await dragged(1, 0); await page("window.__at('pointerup', window.__to); 1"); await wait(250); check((await setting("retry.fallbackChains")).default.join() === was, "dragging back did not bring the old order");
    await open("When it changes"); check(await page(`document.querySelector("button[aria-label='Return to the first model']").getAttribute("aria-checked")`) === "true", "the return to the first model is shown as off while it is on"); await fits("the rules"); await shot("12-rules");
    await flip("Change before a limit is reached");
    await tab.fill(field("Percent left"), "25"); await tab.press("Enter"); await wait(250);
    check(await setting("retry.usageAwareFallback") === true && await setting("retry.usageReservePct") === 25, "changing early was not saved");
    await tab.fill(field("Percent left"), "abc"); await tab.press("Enter"); await wait(200);
    check(await tab.value(field("Percent left")) === "25" && await setting("retry.usageReservePct") === 25, "a wrong figure was kept");
    await flip("Return to the first model");
    check(await setting("retry.fallbackRevertPolicy") === "never", "staying with the second model was not saved");
    await open("Models"); await tab.waitForSelector("[data-testid=models-page]"); await open("Other kinds of work"); await choose("Model for Fast", "anthropic/haiku");
    check(JSON.stringify(await setting("modelRoles")) === '{"smol":"anthropic/haiku"}', "the model for fast work was not saved");
    await fits("the kinds of work"); await shot("13-roles");

    // A list for every model of a provider, written in the settings file: shown as it is, and the one that is used.
    const before = await setting("retry.fallbackChains");
    await page(`window.__settings["retry.fallbackChains"] = { "anthropic/*": ["google/gemini"] }; 1`);
    await open("When one can't answer"); await tab.waitForSelector("[data-testid=order-page]"); await wait(200);
    check((await tab.text(".chain")).includes("All Claude models") && (await tab.text(".chain")).includes("Gemini 4 Pro through Google"), "the list for all Claude models is not the one shown");
    await shot("14-all-of-a-provider");
    await choose("Add a model", "openrouter/gemini");
    check(JSON.stringify(await setting("retry.fallbackChains")) === '{"anthropic/*":["google/gemini","openrouter/gemini"]}', `the list for all Claude models was saved as ${JSON.stringify(await setting("retry.fallbackChains"))}`);
    await page(`window.__settings["retry.fallbackChains"] = ${JSON.stringify(before)}; 1`);

    // Nothing asks for models by itself: only this press does.
    await open("Models"); await tab.waitForSelector("[data-testid=models-page]");
    check((await told("look_for_models")).length === 0, "the lists of models were asked for without a press");
    await tab.click("text/Look for new models"); await wait(300);
    check((await told("look_for_models")).length === 1 && (await said()).includes("up to date"), "the press does not ask for new models, or nothing says how it went");
    await fits("the press for new models"); await shot("14b-new-models");

    // Sets.
    await open("Models"); await tab.waitForSelector("[data-testid=models-page]"); await open("Saved sets");
    await tab.fill(field("Name of the set"), "2 bad"); await tab.press("Enter"); await wait(200);
    check((await said()).includes("Begin with a letter"), "a name that cannot be saved is not refused in words");
    await tab.fill(field("Name of the set"), "Finance"); await tab.press("Enter"); await wait(300);
    check(JSON.stringify((await setting("modelPresets"))?.Finance) === '{"modelRoles":{"smol":"anthropic/haiku","default":"anthropic/opus"}}', `the set was saved as ${JSON.stringify(await setting("modelPresets"))}`);
    await page(`window.__settings.modelPresets.Cheap = { modelRoles: { default: "anthropic/haiku" } }; 1`);
    await choose("Main model", "google/gemini");
    await tab.click("button[aria-label='Use the set Cheap']"); await wait(300);
    check((await told("choose_model")).at(-1)?.modelId === "haiku" && await setting("modelRoles") === null, "using a set does not put its models in place");
    await fits("the sets"); await shot("15-sets");
    await tab.click("button[aria-label='Remove the set Cheap']"); await wait(150);
    check((await setting("modelPresets")).Cheap !== undefined, "a set is removed without the question");
    await tab.click("text/Remove Cheap"); await wait(250);
    check((await setting("modelPresets")).Cheap === undefined && (await setting("modelPresets")).Finance !== undefined, "removing a set removed another one, or none");
    await page(`window.__mock.handlers.change_setting = () => { throw "The setting could not be saved."; }; 1`);
    await open("Other kinds of work"); await choose("Model for Thinking", "google/gemini"); check((await said()).includes("could not be saved"), "a change that failed says nothing");
    await page(`document.querySelector(".sp-body").scrollTop = 1e6; 1`); await shot("16-failed");
    await tab.press("Escape"); await wait(200);
    check(await tab.count(".sp") === 0, "Escape does not close the window");

    // The chat says a wait and a change.
    await page(`window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
    await tab.fill("textarea[aria-label=Message]", "Compare the two offers"); await tab.press("Enter", { selector: "textarea[aria-label=Message]" }); await wait(200);
    for (const m of [{ kind: "agentStart" }, { kind: "note", tone: "info", source: "account", text: "Went on with another of your Claude accounts", detail: "This happens when the account before it is at its limit or was refused, when it has less left, or when you chose another one.", replaces: false }, { kind: "note", tone: "info", source: "model", text: `anthropic/opus is at its limit until @${Date.now() + 5820000}. google/gemini goes on.`, detail: "Request failed: usage limit reached", replaces: false }, { kind: "working", key: "retry", text: "Retrying (1/10)", reason: "Claude account usage limit reached", waitMs: 6000000 }]) await page(`window.__mock.emit(${JSON.stringify(m)}); 1`);
    await wait(400);
    check(/Waiting until (tomorrow )?\d\d:\d\d/.test(await tab.text("body")), "a long wait does not say until when");
    check((await tab.text("body")).includes("Went on with another of your"), "another account is not said in the chat");
    check(/Claude Opus 5\.6 is at its limit until (tomorrow )?\d\d:\d\d\. Gemini 4 Pro through Google goes on\./.test(await tab.text("[data-source=model]")), `the change of model reads: ${await tab.text("[data-source=model]")}`);
    await page(`window.__mock.handlers.account_moved = () => ({ provider: "anthropic", from: 11, to: 12, at: Date.now() }); 1`);
    await tab.click("[data-source=account] summary"); await tab.waitForText("work@example.test could not answer. home@example.test goes on."); await page("window.__answer(); 1"); await tab.waitForText("Its 5 hour limit is used up, new");
    await tab.click("[data-source=model] summary"); await tab.waitForText("Asking which account is at its limit"); await page("window.__answer(); 1"); await wait(300);
    { const why = await tab.text("[data-source=model] [role=status]"); check(!why.includes("Asking") && /limit|used up/i.test(why), `Why says ${why}`); } await shot("17-chat");
    await tab.click(`js/[...document.querySelectorAll("[data-source=model] button")].at(-1)`); await tab.waitForSelector("[data-testid=order-page]");
  } catch (e) { wrong.push(`stopped: ${e}`); if (shots) await tab.screenshot({ path: `${shots}/accounts-stopped-${width}-${theme}.png` }).catch(() => {}); }
  finally { await tab.close(); }
  return wrong;
}
