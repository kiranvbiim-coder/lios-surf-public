// A folder that brings its own settings: they are off, the person is told, looks, and can switch them on (`npm run check:window folder`). Real mouse.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function folder(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `folder-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  /** Pressed with the mouse as a person does; a click made by a script reaches what lies under something else. */
  const pressRow = async (i) => { await page(`document.querySelector("[data-now]")?.removeAttribute("data-now"); [...document.querySelectorAll(".chat-row .item-main")][${i}].setAttribute("data-now", ""); 1`); await tab.click("[data-now]"); };
  const page = (expression) => tab.evaluate(expression);
  const calls = async (cmd) => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => c.args))`));
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/folder-${name}-${width}-${theme}.png` }); };
  const press = async (words, after = 400) => {
    const at = JSON.parse(await page(`(() => { const e = [...document.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(words)}); if (!e) return "null"; const r = e.getBoundingClientRect(); return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2]); })()`));
    if (!at) return check(false, `no button "${words}"`);
    await tab.view.click(at[0], at[1]); await wait(after);
  };
  const line = () => page(`document.querySelector("[data-testid=folder-trust]")?.textContent ?? ""`);
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); 1`);
    await tab.click("text/New chat"); await wait(900);
    check(await line() === "", "a folder that brings nothing is spoken about");
    // A first look that fails says so and offers to look again; it does not stay under the next look.
    await page(`window.__mock.handlers.folder_settings = () => { throw "That folder could not be looked at."; }; 1`);
    await pressRow(1); await wait(900);
    const alerts = () => page(`[...document.querySelectorAll(".banner[role=alert]")].map((e) => e.textContent).join(" ")`);
    check(/could not be looked at/.test(await alerts()), "a first look that failed is not told");
    await shot("failed");
    await page(`window.__mock.handlers.folder_settings = () => ({ lines: [], fingerprint: "", choice: null, changed: false, ask: false }); 1`);
    await press("Try again");
    check(await alerts() === "", "Try again leaves the failure standing");
    await pressRow(0); await wait(900);
    await page(`{ let kept = { choice: null, ask: true, changed: false }; const lines = [{ kind: "programs", count: 2, words: "2 programs that start with the chat", files: [".omp/extensions/a.ts", ".omp/extensions/b.ts"] }, { kind: "rules", count: 1, words: "1 rule that lets commands run unasked", files: [".omp/config.yml"] }];
      const view = () => ({ lines, fingerprint: "f1", ...kept }); window.__mock.handlers.folder_settings = view;
      window.__mock.handlers.choose_folder_settings = (a) => { if (window.__changed) { window.__changed = false; throw "Something in this folder changed while you were reading. Look at the list again, then choose."; } kept = { choice: a.choice, ask: false, changed: false }; return view(); }; } 1`);
    await pressRow(1); await wait(1200);
    check(/brings its own settings. They are off/.test(await line()), `not told: "${await line()}"`); await shot("told");
    await press("Look and decide"); await shot("list");
    await wait(400);
    const said = await tab.text("[data-testid=folder-question]");
    check(/2 programs that start with the chat/.test(said) && /1 rule that lets commands run unasked/.test(said), "the list does not say what the folder brings");
    check(await page(`document.activeElement?.textContent`) === "Open without them", "the keyboard does not stand on the safe answer");
    await press("Open without them");
    check((await calls("choose_folder_settings")).at(-1)?.choice === "without" && /Opened without/.test(await line()), "no to the folder is not kept or not said");
    const before = (await calls("start_conversation")).length;
    // The press that opened the list, made once more: it was not meant for the answer.
    await press("Switch them on");
    const yes = JSON.parse(await page(`(() => { const r = [...document.querySelectorAll("button")].find((b) => b.textContent === "Open with them from now on").getBoundingClientRect(); return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2]); })()`));
    await tab.click("[data-testid=folder-question] [aria-label=Close]"); await wait(400); await press("Switch them on", 120); await tab.view.click(yes[0], yes[1]); await wait(60);
    check((await calls("choose_folder_settings")).filter((c) => c.choice === "trust").length === 0, "a press in the list's first moment switched the folder on");
    await wait(700); await page(`window.__changed = true; 1`); await press("Open with them from now on");
    check(/changed while you were reading/.test(await tab.text("[data-testid=folder-question]")) && (await calls("start_conversation")).length === before, "a folder that changed meanwhile is switched on");
    await press("Open with them from now on"); await wait(900);
    const last = (await calls("choose_folder_settings")).at(-1);
    check(last?.choice === "trust" && last.fingerprint === "f1" && last.press?.trusted === true && last.press.shownForMs >= 600, "yes to the folder is not sent with what was looked at");
    check((await calls("start_conversation")).length === before + 1, "the chat is not opened again with the folder's settings");
    check(!/They are off|Opened without/.test(await line()), "a trusted folder is still called off");
    await tab.click("text/New chat"); await wait(1200);
    check(/own settings are on/.test(await line()), `in an empty chat the choice cannot be taken back: "${await line()}"`); await shot("on");
    await press("Change"); await wait(700); await press("Open without them"); await wait(700);
    check((await calls("choose_folder_settings")).at(-1)?.choice === "without" && /Opened without/.test(await line()), "the yes cannot be taken back");
  } finally { await tab.close?.(); }
  return wrong;
}
