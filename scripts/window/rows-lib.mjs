// What the checks of the rows of docs/design/SHELL-MAP.md share (rows*.mjs): a window with practice data, a press by mouse or by keys, and what the host was asked for.
import { HEADING } from "./places.mjs";

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const BOX = "textarea[aria-label=Message]", HANDS = ["mouse", "keys"];

/** The system round the page, as Tauri gives it and mock.ts leaves it out: its choosers answer what `choose` laid ready, and `tell` says what the system says. What the page does with it is its own. */
const SYSTEM = `{ let real; const heard = new Map(); window.__chosen = []; window.__askedFor = []; window.__fileAsked = 0; localStorage.setItem("lios.opened", "1");
  addEventListener("click", (e) => { if (e.target.matches?.("input[type=file]")) { window.__fileAsked++; e.preventDefault(); } }, true); // the system's chooser of pictures would stand over everything
  window.__tell = (event, payload) => { const all = heard.get(event) ?? []; for (const f of all) f({ event, id: 0, payload }); return all.length; };
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, get: () => real, set: (v) => { const cbs = new Map(), own = v.invoke.bind(v), give = v.transformCallback.bind(v);
    v.metadata = { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } };
    v.transformCallback = (cb, once) => { const id = give(cb, once); cbs.set(id, cb); return id; };
    v.invoke = (cmd, args = {}, o) => { if (cmd === "plugin:event|listen") heard.set(args.event, [...(heard.get(args.event) ?? []), cbs.get(args.handler)]); const back = own(cmd, args, o); if (/^plugin:dialog.(open|save)$/.test(cmd)) { window.__askedFor.push(args.options ?? args); return back.then(() => window.__chosen.shift() ?? null); } return back; };
    real = v; } });
}`;

/** Runs `parts(rig)` in one window; returns what was wrong, [] when all held. A line that is wrong begins with the number of its section and the function. */
export async function rig(browser, { port = 1420, width = 1300, height = 850, theme = "dark", shots, name, before, /** More of the address, "&os=windows". */ more = "", /** A window in which nothing was said yet and no folder may be there. */ empty = false }, parts) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `${name}-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock${more}`, viewport: { width, height }, before: `${SYSTEM};${before ?? ""}` });
  const page = (script) => tab.evaluate(script);
  const calls = async (cmd) => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => ({ ...c.args, onEvent: undefined })))`));
  const forget = () => page(`window.__mock.calls.length = 0; 1`);
  const emit = async (...all) => { for (const m of all) await page(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(250); };
  const host = (words) => page(`Object.assign(window.__mock.handlers, ${words}); 1`);
  const button = (words, inside = "body") => `js/[...document.querySelectorAll(${JSON.stringify(inside)} + " button")].filter((b) => b.getClientRects().length).find((b) => (b.getAttribute("aria-label") ?? b.textContent).trim() === ${JSON.stringify(words)})`;
  /** The first thing to press whose name begins so. */
  const begins = (words, inside = "body") => `js/[...document.querySelectorAll(${JSON.stringify(inside)} + " :is(button, summary, [role=option], label)")].filter((b) => b.getClientRects().length).find((b) => (b.getAttribute("aria-label") ?? b.textContent).trim().startsWith(${JSON.stringify(words)}))`;
  /** `key`: what presses it by hand of the keyboard; a tick and a switch take the space bar. */
  const press = async (how, at, key = "Enter") => { if (how === "mouse") await tab.click(at); else { await tab.focus(at); if (!(await tab.inPage(at, "return document.activeElement === el;"))) throw new Error(`the keyboard does not come to ${at}`); await tab.press(key, { selector: at }); } await wait(350); };
  /** Pressed by each hand; every time the host is asked for `cmd` once, with what `want` says. `first`: what stands before each press. */
  const asks = async (name, at, cmd, want = {}, { first, key, hands = HANDS } = {}) => {
    for (const how of hands) {
      try {
        await first?.(how); await forget(); await press(how, typeof at === "function" ? at(how) : at, key);
        const got = await calls(cmd), wanted = typeof want === "function" ? want(how) : want, mine = cmd === "engine_command" ? got.filter((c) => c.name === wanted.name) : got;
        check(mine.length === 1 && Object.entries(wanted).every(([k, v]) => JSON.stringify(mine[0][k]) === JSON.stringify(v)), `${name} by ${how}: ${cmd} was asked ${JSON.stringify(got)}, not once ${JSON.stringify(wanted)}`);
      } catch (e) { wrong.push(`${name} by ${how}: stopped: ${String(e).slice(0, 200)}`); }
    }
  };
  /** The next choices of the system's own windows (a folder, a file, a place to save); null is Cancel. */
  const choose = (...answers) => page(`window.__chosen = ${JSON.stringify(answers)}; window.__askedFor = []; 1`);
  /** What the system tells the window: files dropped on it, a sign-in that is done. */
  const tell = async (event, payload) => { const heard = await page(`window.__tell(${JSON.stringify(event)}, ${JSON.stringify(payload)})`); await wait(350); return heard; };
  const says = async (words, inside = "body") => ((await tab.text(inside)) ?? "").replace(/\s+/g, " ").includes(words);
  /** A list of the browser itself: WebKit opens it outside the page and then nothing answers any more (the space bar opens it too), so only letters are pressed here. */
  const letter = async (at, keys) => { await tab.focus(at); for (const k of keys) await tab.press(k, { selector: at }); await wait(300); };
  /** A list of the kit: opened and chosen from, by each hand. A long one is searched first. */
  const pick = async (how, at, id) => {
    const option = `.k-option[data-id=${JSON.stringify(id)}]`;
    if (how === "mouse") await tab.click(at); else { await tab.focus(at); await tab.press("ArrowDown", { selector: at }); }
    await wait(150); const long = (await tab.count(".k-pop .k-find")) > 0; if (long) { await tab.fill(".k-pop .k-find", id); await wait(150); }
    if (how === "mouse") await tab.click(option);
    else { for (let i = 0; i < 80 && !(await page(`!!document.querySelector(${JSON.stringify(option)})?.matches(".on")`)); i++) await tab.press("ArrowDown"); await tab.press("Enter"); }
    await wait(300);
  };
  const covered = () => page(`!!document.querySelector(${JSON.stringify(BOX)})?.closest("[inert]")`);
  /** The page or tab is put away, so the message box is free. */
  const free = async () => { for (let i = 0; i < 3 && ((await tab.count(".stage[data-on] .k-page, .sp")) || (await covered())); i++) { await tab.press("Escape"); await wait(450); } if (await covered()) { await page(`document.activeElement?.blur(); 1`); await tab.press("Meta+Alt+b"); await wait(450); } };
  const type = async (words) => { await free(); await tab.fill(BOX, words); await wait(150); if (words.startsWith("/")) await tab.press("Escape", { selector: BOX }); await tab.press("Enter", { selector: BOX }); await wait(700); };
  const heading = () => page(HEADING);
  const chosen = (inside) => page(`document.querySelector(${JSON.stringify(inside)} + " [role=tab][aria-selected=true]")?.textContent.trim() ?? null`);
  const toChat = async () => { await free(); await tab.click(".chat-row .item-main"); await wait(700); await free(); await forget(); };
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/rows-${name}-${width}.png` }); };
  const part = async (name, go) => { try { await go(); } catch (e) { if (shots) await tab.screenshot({ path: `${shots}/stopped-${name.replace(/\W+/g, "-")}-${width}.png` }).catch(() => {}); wrong.push(`${name}: stopped: ${String(e).slice(0, 220)}`); await free().catch(() => {}); } };
  let bell; const long = new Promise((_, no) => { bell = setTimeout(() => no(new Error("the window did not answer for eight minutes")), 480000); });
  try {
    await tab.waitForSelector(empty ? BOX : ".chat-row", { timeout: 15000 }); await wait(500);
    // Chats that were written in: in an empty one New chat only takes the keyboard.
    await page(`(() => { const h = window.__mock.handlers, start = h.start_conversation; h.start_conversation = (a) => ({ ...start(a), history: a.resume ? [{ role: "user", text: "Sort my notes" }, { role: "assistant", text: "They are sorted." }] : [] }); })(); 1`);
    await Promise.race([long, parts({ tab, page, calls, forget, emit, host, button, begins, press, asks, choose, tell, says, letter, pick, covered, free, type, heading, chosen, toChat, shot, part, check, wrong, width })]);
  } catch (e) { wrong.push(`stopped: ${String(e).slice(0, 300)}`); } finally { clearTimeout(bell); await tab.close(); }
  return [...wrong];
}
