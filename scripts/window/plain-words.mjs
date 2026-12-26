// What goes wrong seldom is said in plain words too, and there is a way on: a folder that is gone, an AI that does not start, a licence that has ended,
// a Suite directory out of reach, an update and an import that fail. The host's answers are made up here, in its own raw words where it has none better.
import { rig, wait } from "./rows-lib.mjs";

const PAGE = ":is(.sp, .stage .k-page)";
/** Nothing of a computer's own language: codes, paths of the source, names of errors. */
const RAW = /os error|errno|ENOENT|ECONN|No such file|Error:|panicked|0x[0-9a-f]{4}|stderr|undefined|\[object|\{"|\bomp\b|spawn/i;

export const plainWords = (browser, at) => rig(browser, { ...at, name: "plainwords" }, async (r) => {
  const { tab, page, calls, forget, emit, host, button, press, choose, type, heading, toChat, shot, part, check } = r;
  /** The sentence stands on the screen, nothing raw stands beside it, and what leads on can be seen and pressed. */
  const said = async (name, inside, words, on) => {
    const text = (await page(`[...document.querySelectorAll(${JSON.stringify(inside)})].filter((e) => e.getClientRects().length).map((e) => e.innerText).join("\\n")`)).replace(/\s+/g, " ");
    check(words.test(text), `${name}: says ${JSON.stringify(text.slice(0, 300))}`);
    check(!RAW.test(text), `${name}: raw words on the screen: ${JSON.stringify(RAW.exec(text)?.[0])} in ${JSON.stringify(text.slice(0, 300))}`);
    check(await page(`(() => { const all = [...document.querySelectorAll(${JSON.stringify(`${inside}, ${inside} *`)})].filter((e) => e.getClientRects().length && ${words}.test((e.innerText ?? "").replace(/\\s+/g, " "))), e = all.at(-1); if (!e) return false; const b = e.getBoundingClientRect(), o = document.elementFromPoint(b.left + b.width / 2, b.top + Math.min(b.height / 2, 60)); return !!o && (e.contains(o) || o.contains(e)); })()`), `${name}: the sentence is there and out of sight`);
    const all = (await page(`document.body.innerText`)).replace(/\s+/g, " "), raw = RAW.exec(all); check(!raw, `${name}: raw words elsewhere in the window: ${JSON.stringify(raw && all.slice(Math.max(0, raw.index - 60), raw.index + 60))}`);
    for (const label of on) check(await page(`[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === ${JSON.stringify(label)} && b.getClientRects().length > 0 && !b.disabled)`), `${name}: no way on, "${label}" is not there`);
    await shot(`plain-${name.replaceAll(" ", "-")}`);
  };
  const suites = async () => { if ((await heading()) !== "Suites") await type("/modules"); await wait(500); check((await heading()) === "Suites", `/modules opens ${await heading()}`); };
  /** The page anew, so that it asks the host again. Closed by its own button: Escape twice means another thing in the chat. */
  const away = async () => { if (await tab.count("[aria-label='Close Settings']")) await press("mouse", "[aria-label='Close Settings']"); await wait(300); };
  const again = async () => { await away(); await suites(); };
  await toChat();

  await part("licence of LiOS ended", async () => {
    // As the host says it when it refuses a change (govern.rs); a unit test holds these words to the host's.
    await emit({ kind: "decision", suiteId: "", tool: "write", outcome: "refused", text: "Your LiOS-Surf licence has ended, so everything is read-only: nothing was changed. You can still read and ask questions. To make changes again, add a new licence in Suites." });
    await said("licence of LiOS ended", "[data-testid=transcript]", /licence has ended.*nothing was changed.*add a new licence in Suites/, []);
    await suites(); await choose("/tmp/new.lios-licence"); await host(`{ import_licence: () => ({ product: "lios-pi", licensee: "Priya", notAfter: "2027-12-31" }) }`); await forget();
    await press("mouse", button("Add a licence file…", PAGE));
    check((await calls("import_licence")).map((c) => c.path).join() === "/tmp/new.lios-licence", "licence of LiOS ended: a new licence cannot be added on the page Suites");
    await said("licence added", PAGE, /Licence for lios-pi accepted: Priya, valid to 2027-12-31/, []);
  });

  await part("licence of a Suite ended", async () => {
    await page(`{ const h = window.__mock.handlers, own = h.list_modules(); window.__own = own; h.list_modules = () => ({ ...own, modules: [{ ...own.modules[0], licensed: true, licenceBlocked: true, licence: { state: "expired", daysAgo: 40 } }] }); } 1`);
    await again();
    // It stands in the card of the Suite, which in a small window is read by scrolling; nothing was pressed that it would answer.
    await page(`document.querySelector("[data-testid=module-finance] .k-notice, [data-testid=module-finance]").scrollIntoView({ block: "center" }); 1`); await wait(200);
    await said("licence of a Suite ended", "[data-testid=module-finance]", /Your LiOS Finance licence ended on \d+ \w+\..*add a new licence/, ["Add licence file…"]);
    await page(`window.__mock.handlers.list_modules = () => window.__own; 1`);
  });

  await part("import failed", async () => {
    await again(); await choose("/tmp/broken.lios-licence"); await host(`{ import_licence: () => { throw "expected value at line 1 column 1 {\\"kind\\":3}"; } }`);
    await press("mouse", button("Add a licence file…", PAGE));
    await said("import failed", PAGE, /That could not be added\. Nothing was changed\. Check the file and try again\./, ["Add a licence file…"]);
    await choose("/tmp/gone.lios-licence"); await host(`{ import_licence: () => { throw "the licence file cannot be read: No such file or directory (os error 2)"; } }`);
    await press("mouse", button("Add a licence file…", PAGE));
    await said("import of a file that is gone", PAGE, /That folder or file isn't there any more\. Choose another one\./, ["Add a licence file…"]);
  });

  await part("a Suite that cannot be checked", async () => {
    await host(`{ verify_module_files: () => { throw "Error: EACCES errno 13"; }, check_module_servers: () => { throw "spawn ENOENT"; } }`); await again();
    await press("mouse", button("Verify files", "[data-testid=module-finance]")); await said("files not checked", PAGE, /The files of this Suite could not be checked\. Nothing was changed\. Try again\./, ["Verify files"]);
    await press("mouse", button("Check it works", "[data-testid=module-finance]")); await said("Suite not checked", PAGE, /This Suite could not be checked\. Nothing was changed\. Try again\./, ["Check it works"]);
    await page(`window.__mock.handlers.list_modules = () => { throw "Error: errno 5"; }; 1`); await again();
    await said("Suites not read", PAGE, /Which Suites you have could not be read\./, ["Try again"]); await page(`window.__mock.handlers.list_modules = () => window.__own; 1`);
  });

  await part("directory not reachable", async () => {
    await page(`window.__offers = window.__mock.handlers.list_available_suites(); window.__mock.handlers.list_available_suites = () => ({ offline: true, suites: [] }); 1`); await again();
    await said("directory not reachable", "[data-testid=directory]", /Couldn't reach the Suite directory\. Check your internet connection and try again\./, ["Try again"]);
    await page(`window.__mock.handlers.list_available_suites = () => window.__offers; 1`); await press("mouse", button("Try again", "[data-testid=directory]"));
    check((await tab.count("[data-testid=suite-card-finance]")) === 1, "directory not reachable: Try again does not bring the Suites");
  });

  await part("update failed", async () => {
    await page(`{ const h = window.__mock.handlers, one = window.__offers.suites[0]; h.list_available_suites = () => ({ offline: false, suites: [{ ...one, status: "update", installedVersion: "0.0.9" }] }); h.update_suite = () => { throw "tar: ECONNRESET errno 54"; }; } 1`); await again();
    await press("mouse", button("Update LiOS Finance")); await wait(300);
    await said("update failed", "[data-testid=suite-card-finance]", /Couldn't update LiOS Finance\. Nothing was changed; the version you have still works\. Try again\./, ["Try again"]);
    await forget(); await press("mouse", button("Try again", "[data-testid=suite-card-finance]")); check((await calls("update_suite")).length === 1, "update failed: Try again does not try");
  });

  await part("folder missing", async () => {
    // Chosen anew: the folder went away between the choice and the press.
    await away(); await choose("/tmp/gone"); await host(`{ add_project: () => { throw "Cannot open that folder: No such file or directory (os error 2)"; } }`);
    // The folder of a chat: the host does not start an AI that has nowhere to work.
    await page(`window.__start = window.__mock.handlers.start_conversation; window.__mock.handlers.start_conversation = () => { throw "The folder of this chat isn't there any more. If it is on another drive, connect it and try again. If it was moved, choose it again."; }; 1`);
    if (!(await tab.count(".chat-row"))) { await press("mouse", "[data-testid=list-button]"); }
    await tab.click("js/[...document.querySelectorAll('.chat-row .item-main')][1]"); await wait(900);
    await said("folder missing", "[data-testid=transcript]", /The folder of this chat isn't there any more\. If it is on another drive, connect it and try again\./, ["Try again", "Choose a folder…"]);
    check(!/start the AI/.test(await tab.text("[data-testid=transcript]")), "folder missing: it is said to be the AI");
    await forget(); await press("mouse", button("Choose a folder…", "[data-testid=transcript]")); await wait(300);
    check((await calls("add_project")).length === 1, "folder missing: Choose a folder does not ask for one");
    check(!RAW.test(await tab.text("body")), "folder missing: the choice of a folder that is gone is said in raw words");
  });

  await part("engine did not start", async () => {
    await page(`window.__mock.handlers.start_conversation = () => { throw "engine startup failed: closed (engine stderr: panicked at main.rs)"; }; 1`);
    await press("mouse", button("Try again", "[data-testid=transcript]")); await wait(600);
    await said("engine did not start", "[data-testid=transcript]", /LiOS-Surf couldn't start the AI\. Nothing was changed\./, ["Try again"]);
    await page(`window.__mock.handlers.start_conversation = window.__start; 1`); await press("mouse", button("Try again", "[data-testid=transcript]")); await wait(900);
    check((await page(`!/couldn't start the AI/.test(document.querySelector("[data-testid=transcript]").innerText)`)), "engine did not start: Try again does not open the chat");
  });
});
