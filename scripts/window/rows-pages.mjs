// The rows of docs/design/SHELL-MAP.md, section 5: every page of the right side, and what each press on it asks of the host. By mouse and by keys.
import { rig, wait, HANDS } from "./rows-lib.mjs";
import { dots, profile, settingsList } from "./places.mjs";

const PAGE = ":is(.sp, .stage .k-page)";
/** Comes to a page by its typed command. */
const opener = (r) => async (words, title) => { if ((await r.heading()) !== title) await r.type(words); if ((await r.heading()) !== title) throw new Error(`${words} opens ${await r.heading()}, not ${title}`); await wait(300); };

export const settings = (browser, at) => rig(browser, { ...at, name: "rows-settings" }, async (r) => {
  const { tab, page, calls, forget, host, button, begins, press, asks, choose, says, pick, type, heading, free, toChat, shot, part, check } = r, open = opener(r);
  await toChat();
  await host(`{ about_info: () => ({ name: "LiOS-Surf", version: "0.9.9", buildNumber: "18", build: "abc1234" }), read_legal_notices: () => "MIT License. Copyright of the makers." }`);
  /** One of the pages of Settings, by its word in the list. */
  const go = async (part) => { if (!(await tab.count(".stage[data-on] .sp"))) await open("/settings", "Settings"); await settingsList(tab); await press("mouse", `.sp-word[data-part=${part}]`); await wait(300); };
  await part("5 Settings", async () => {
    for (const how of HANDS) {
      await free(); if (how === "keys") await tab.press("Meta+,"); else await dots(tab, "Settings"); await wait(500);
      check((await heading()) === "Settings", `5 Settings by ${how === "keys" ? "Cmd+," : "the menu of the chat"} opens ${await heading()}`);
      await press(how, ".sp-word[data-part=all]"); check((await tab.count("[data-testid=all-settings]")) === 1, `5 Settings, All settings by ${how}`);
      await settingsList(tab); await press(how, ".sp-word[data-part=safety]"); check((await tab.count("[data-testid=safety]")) === 1, `5 Settings, Safety by ${how}`);
    }
    await shot("settings");
    const MAY = "[role=combobox][aria-label^='What the AI may change']";
    await forget(); await press("mouse", MAY); await press("mouse", ".k-option[data-id=auto]"); check(JSON.stringify((await calls("set_autonomy")).map((c) => c.level)) === '["auto"]', `5 Settings, what the AI may change by mouse: ${JSON.stringify(await calls("set_autonomy"))}`);
    await wait(500); await forget(); await tab.press("ArrowDown", { selector: MAY }); await wait(200); await tab.press("ArrowDown"); await tab.press("Enter"); await wait(300); check(JSON.stringify((await calls("set_autonomy")).map((c) => c.level)) === '["auto"]', `5 Settings, what the AI may change by keys: ${JSON.stringify(await calls("set_autonomy"))}`);
    // Only talk: chosen, said under the box, and left again to asking.
    const chip = () => page(`document.querySelector("[data-testid=composer-bar] .may")?.getAttribute("aria-label") ?? "nothing"`);
    await page(`{ let mode = "project"; const h = window.__mock.handlers; h.set_permission_mode = (a) => { mode = a.mode; return null; }; h.get_permission_mode = () => mode; } 1`);
    await forget(); await press("mouse", MAY); await press("mouse", ".k-option[data-id=talk]"); await wait(300);
    check(JSON.stringify((await calls("set_permission_mode")).map((c) => c.mode)) === '["plan"]' && (await chip()) === "Read-only", `21.1 only talk: ${JSON.stringify(await calls("set_permission_mode"))} ${await chip()}`);
    await shot("only-talk");
    await forget(); await press("mouse", MAY); await press("mouse", ".k-option[data-id=ask]"); await wait(300);
    check(JSON.stringify((await calls("set_permission_mode")).map((c) => c.mode)) === '["project"]' && (await chip()) !== "Read-only", `21.1 only talk left: ${JSON.stringify(await calls("set_permission_mode"))}`);
    await settingsList(tab); await press("mouse", ".sp-word[data-part=look]");
  });
  await part("5 Settings, the look", async () => {
    await go("look");
    const root = (name) => page(`document.documentElement.getAttribute(${JSON.stringify(name)})`);
    for (const how of HANDS) {
      const DENSE = "[role=combobox][aria-label^='Space between lines']";
      if (how === "mouse") { await press("mouse", DENSE); await press("mouse", ".k-option[data-id=compact]"); } else { await tab.press("ArrowDown", { selector: DENSE }); await wait(150); await tab.press("End"); await tab.press("Enter"); await wait(200); }
      check((await root("data-density")) === "compact", `5 Settings, space between lines by ${how}: ${await root("data-density")}`);
      if (how === "mouse") { await press("mouse", DENSE); await press("mouse", ".k-option[data-id=calm]"); } else { await tab.press("ArrowDown", { selector: DENSE }); await wait(150); await tab.press("Home"); await tab.press("Enter"); await wait(200); }
      check((await root("data-density")) === null, `5 Settings, back to calm by ${how}: ${await root("data-density")}`);
      for (const [label, name, on] of [["More contrast", "data-contrast", "more"], ["Nothing see-through", "data-transparency", "reduced"]]) for (const want of [on, null]) { await press(how, `[role=switch][aria-label='${label}']`); check((await root(name)) === want, `5 Settings, ${label} by ${how}: ${await root(name)}, not ${want}`); }
    }
  });
  await part("5 Settings, the check of the setup, the support file, About", async () => {
    await go("folder");
    await asks("5 Settings, Check my setup", button("Check my setup", PAGE), "check_my_setup", { projectId: "p1" }); check((await tab.count("[data-testid=setup-lines] li")) === 5 && (await says("almost out of space", "[data-testid=setup-lines]")), "5 Settings, Check my setup: its answers are not shown");
    await go("help");
    await asks("5 Settings, Make a support file", button("Make a support file", PAGE), "make_support_bundle"); check(await says("Saved in your Downloads folder as LiOS-Surf-support-2026-01-01.zip.", PAGE), "5 Settings, support file: where it is, is not said");
    for (const how of HANDS) {
      check(await says("Version 0.9.9, build 18 (abc1234)", PAGE), `5 Settings, About: ${(await tab.text(PAGE)).slice(0, 120)}`);
      await press(how, button("Legal notices", PAGE)); check(await says("MIT License. Copyright of the makers.", "[data-testid=legal-notices]"), `5 Settings, Legal notices by ${how}`);
      await press(how, button("Hide legal notices", PAGE)); check((await tab.count("[data-testid=legal-notices]")) === 0, `5 Settings, Hide legal notices by ${how}`);
    }
  });
  await part("5 Settings, the usage limit", async () => {
    await go("usage");
    const field = (n) => `js/document.querySelectorAll("[data-testid=usage-limit] input")[${n}]`;
    await tab.fill(field(0), "abc"); await forget(); await press("mouse", button("Save", "[data-testid=usage-limit]")); check((await calls("set_usage_limit")).length === 0 && (await says("Use an amount from $0.01 to $1,000.", "[data-testid=usage-limit]")), "5 Settings, usage limit: a wrong amount is kept, or not refused in words");
    const fill = async () => { for (const [n, v] of ["1", "5", "20", "45"].entries()) await tab.fill(field(n), v); };
    await asks("5 Settings, usage limit, Save", button("Save", "[data-testid=usage-limit]"), "set_usage_limit", { projectId: "p1", warnCents: 100, stopCents: 500, stopRequests: 20, runMinutes: 45 }, { first: fill });
    check(await says("Saved. The stop applies to this chat", "[data-testid=usage-limit]"), "5 Settings, usage limit: nothing says that it is kept");
  });
  await part("5 All settings", async () => {
    await go("all");
    const counted = await page(`[...document.querySelectorAll(".settings-cats .count")].reduce((n, e) => n + Number(e.textContent), 0)`), all = await page(`Object.keys(window.__mock.handlers.setting_defs()).length`);
    check(counted === all && all >= 713, `5 All settings: ${counted} stand there, the engine has ${all}`); await shot("all-settings");
    const CHANGED = `js/[...document.querySelectorAll(".sp-body > label")].find((l) => l.textContent.startsWith("Changed only"))?.querySelector("input")`;
    const VIM = "[role=switch][aria-label='tui.vimMode']", KEY = { key: "tui.vimMode" };
    for (const how of HANDS) { const area = `js/document.querySelectorAll(".settings-cats .cat")[${how === "mouse" ? 2 : 3}]`; await press(how, area); check((await tab.inPage(area, `return el.className.includes("on") && document.querySelector(".settings-list h3").textContent === el.firstChild.textContent;`)), `5 All settings, an area by ${how} does not show its settings`); }
    await tab.fill("[aria-label='Search settings']", "vimMode"); await wait(300); check((await tab.count(".setting-row")) < 5 && (await tab.count(VIM)) === 1, `5 All settings, search: ${await tab.count(".setting-row")} rows`);
    await asks("5 All settings, a tick", VIM, "change_setting", { ...KEY, value: true }, { key: "Space", first: async () => { await tab.clickIfThere(button("Reset", PAGE)); await wait(250); } });
    await press("keys", CHANGED, "Space"); check((await tab.count(".setting-row")) === 1, "5 All settings, Changed only by keys"); await press("mouse", CHANGED);
    await asks("5 All settings, Reset", button("Reset", PAGE), "change_setting", { ...KEY, value: null }, { first: async () => { if (!(await page(`document.querySelector(${JSON.stringify(VIM)}).ariaChecked === "true"`))) await press("mouse", VIM); } });
    await tab.fill("[aria-label='Search settings']", "doubleEscapeAction"); await wait(300); await forget(); await pick("keys", "[role=combobox][aria-label^=doubleEscapeAction]", "none"); check((await calls("change_setting")).at(-1)?.value === "none", `5 All settings, a list by keys: ${JSON.stringify(await calls("change_setting"))}`);
    await tab.fill("[aria-label='Search settings']", "images.evictionStep"); await wait(300); await forget(); await tab.fill("input[aria-label='images.evictionStep']", "30"); await tab.press("Tab"); await wait(300); check((await calls("change_setting")).some((c) => c.key === "images.evictionStep" && c.value === 30), `5 All settings, a number: ${JSON.stringify(await calls("change_setting"))}`);
    await tab.fill("[aria-label='Search settings']", "live.apiKey"); await wait(300); check((await tab.count("[data-key='live.apiKey']")) === 1 && (await tab.count("[data-key='live.apiKey'] :is(input, textarea)")) === 0 && (await says("LiOS-Surf can't keep this key safely yet, so it can't be entered here.", "[data-key='live.apiKey']")), "5 All settings: a key has a box to be written in, or it isn't said why not"); await shot("no-key");
    await tab.fill("[aria-label='Search settings']", "Dictation"); await wait(300); check((await tab.count("[data-key='stt.enabled']")) === 1, "5 All settings: a setting is not found by the name that is shown");
    await tab.fill("[aria-label='Search settings']", "colorBlindMode"); await wait(300); check(await says("This has no effect in this window.", "[data-key='colorBlindMode']"), "5 All settings: a setting of the terminal does not say that it changes nothing here"); await shot("no-effect");
    { const SEARCH = "[aria-label='Search settings']", set = async () => (await calls("change_setting")).at(-1), NEW = "[data-key='tools.restrictedFolders'] .word-list input";
      await tab.fill(SEARCH, "restrictedFolders"); await wait(300); await tab.fill(NEW, "Documents"); await forget(); await tab.press("Enter", { selector: NEW }); await wait(200);
      check((await calls("change_setting")).length === 0 && (await says("Write the whole path of the folder", "[data-key='tools.restrictedFolders']")), "5 All settings, a list: a wrong folder is kept, or not refused in words"); await shot("list-wrong");
      await tab.fill(NEW, "/Users/me/secret notes"); await tab.press("Enter", { selector: NEW }); await wait(300); check(JSON.stringify((await set())?.value) === JSON.stringify(["/Users/me/secret notes"]) && (await tab.value(NEW)) === "" && (await page(`document.activeElement === document.querySelector(${JSON.stringify(NEW)})`)), `5 All settings, a list: a folder by Enter: ${JSON.stringify(await set())}`);
      await choose("/tmp/other"); await press("mouse", button("Choose a folder…", "[data-key='tools.restrictedFolders']")); check((await set())?.value?.length === 2 && (await page("window.__askedFor[0].directory")) === true, `5 All settings, a list: a chosen folder: ${JSON.stringify(await set())}`); await shot("list-folders");
      for (const [how, left] of [["mouse", 1], ["keys", 0]]) { await press(how, `[data-key='tools.restrictedFolders'] li [aria-label^=Take]`); check((await set())?.value?.length === left, `5 All settings, a list: taken out by ${how}: ${JSON.stringify(await set())}`); }
      await tab.fill(SEARCH, "bash.patterns"); await wait(300); const CMD = "[data-key='bash.patterns']"; for (const word of ["git push *", "rm *"]) { await tab.fill(`${CMD} .word-list input`, word); await press("mouse", button("Add", CMD)); }
      await pick("keys", `${CMD} [role=combobox]`, "deny"); check((await set())?.value?.[0]?.approval === "deny" && (await set())?.value?.[1]?.approval === "prompt", `5 All settings, a list of commands: ${JSON.stringify(await set())}`); await forget(); await press("mouse", `${CMD} [aria-label='Move rm * up']`); check((await calls("change_setting")).length === 0 && (await says('"rm *" (Ask me) would come before "git push *" (Never)', CMD)) && (await says("The first line that fits decides.", CMD)), "5 All settings, a list of commands: a looser line passes a stricter one without a word"); check(await page(`document.querySelector("${CMD} .p-asks").getBoundingClientRect().right <= document.querySelector("${CMD} .word-list").getBoundingClientRect().right + 1`), "5 All settings, a list of commands: the question is wider than the page"); await wait(600); check(await page(`{ const b = document.querySelector("${CMD} .p-asks .k-actions").getBoundingClientRect(), l = document.querySelector(".settings-list").getBoundingClientRect(); b.bottom <= l.bottom + 1 && b.top >= l.top }`), "5 All settings, a list of commands: the answers to the question are out of sight"); await shot("list-asks"); await press("keys", button("Move it up", CMD)); check((await set())?.value?.[0]?.match === "rm *", `5 All settings, a list: moved up: ${JSON.stringify(await set())}`); await shot("list-commands"); await forget(); await press("keys", `${CMD} [aria-label='Take git push * out']`); check((await calls("change_setting")).length === 0 && (await says("is set to Never", CMD)), "5 All settings, a list of commands: a Never goes without a word"); await press("mouse", button("Keep it", CMD));
      await press("mouse", button("Edit as text", CMD)); check(((await tab.value(`${CMD} textarea`)) ?? "").includes("git push"), "5 All settings, a list: its text is gone"); }
    // A key that an earlier version saved: no place to write one, the key itself is not shown, and Remove asks before it takes it away.
    const TOKEN = "[data-key='images.urls.credentials']"; await page(`{ const h = window.__mock.handlers, own = h.setting_overrides; h.setting_overrides = (a) => ({ ...own(a), "images.urls.credentials": { saved: true, names: ["imgur"] } }); } 1`); await free(); await go("all"); /* the host says for which services a key is there, never the key */ await tab.fill("[aria-label='Search settings']", "images.urls.credentials"); await wait(400);
    check((await says("Saved for imgur.", TOKEN)) && (await tab.count(`${TOKEN} :is(input, textarea)`)) === 0, `5 All settings: for which services keys are saved is not said, or there is a box to write one: ${await tab.text(TOKEN)}`);
    await forget(); await press("mouse", button("Remove", TOKEN)); await wait(200); check((await calls("change_setting")).length === 0 && (await says("cannot be brought back", TOKEN)), "5 All settings: Remove takes a key away without asking"); await shot("take-key");
    await press("keys", button("Keep it", TOKEN)); check((await tab.count(`${TOKEN} .p-asks`)) === 0, "5 All settings: Keep it leaves the question open"); await press("mouse", button("Remove", TOKEN)); await press("mouse", button("Take it away", TOKEN)); await wait(200); check((await calls("change_setting")).at(-1)?.value === null, "5 All settings: Take it away does not take the key away");
    // The pointer of the check may rest on the field's little arrows; WebKit then gives the field every press until the pointer MOVES, which a hand does and the check's jumps do not. Without the field it is free.
    await tab.fill("[aria-label='Search settings']", ""); await wait(300);
  });
  await part("5 Developer mode", async () => {
    for (const how of HANDS) {
      await free(); await go("help"); await press(how, "[data-testid=advanced] .k-fold-head"); check(await page(`document.querySelector("[data-testid=advanced] .k-fold-head").ariaExpanded === "true"`), `5 Settings, Advanced by ${how} stays closed`);
      await forget(); await press(how, "[data-testid=advanced] input", "Space"); check((await calls("set_developer_mode")).at(-1)?.on === true && (await tab.count(".bar-dev")) === 1, `5 Developer mode by ${how}: ${JSON.stringify(await calls("set_developer_mode"))}`);
      await go("all"); await forget(); await press(how, "[data-testid=all-settings] > label input", "Space"); check((await calls("set_developer_mode")).at(-1)?.on === false && (await tab.count(".bar-dev")) === 0, `5 Developer mode off in All settings by ${how}: ${JSON.stringify(await calls("set_developer_mode"))}`);
    }
  });
  await part("5 Your own endpoint and key", async () => {
    await host(`{ get_settings: () => ({ endpoint: { baseUrl: "https://api.example.com/v1", modelId: "m-1", displayName: "" }, hasKey: true }), save_settings: () => null, clear_api_key: () => null }`);
    const form = async (how) => { await free(); await open("/login", "AI and model"); await press(how, begins("Use my own endpoint and key", PAGE)); await wait(300); if ((await tab.count("form.settings")) !== 1) throw new Error("the page of the own endpoint does not open"); await wait(300); };
    await asks("5 Own endpoint, Remove saved key", button("Remove saved key", PAGE), "clear_api_key", {}, { first: form });
    await asks("5 Own endpoint, Save and start", button("Save and start", PAGE), "save_settings", { endpoint: { baseUrl: "https://own.example.com/v1", modelId: "own-model", displayName: "Mine" }, apiKey: "key-made-up" }, { first: async (how) => { await form(how); for (const [n, v] of ["https://own.example.com/v1", "own-model", "Mine", "key-made-up"].entries()) await tab.fill(`js/document.querySelectorAll("form.settings input")[${n}]`, v); } });
    await wait(900); check((await heading()) === null, `5 Own endpoint: the page stays after saving (${await heading()})`);
    for (const how of HANDS) { await form("mouse"); await press(how, button("Close", "form.settings")); check((await heading()) === "AI and model" && (await tab.count("form.settings")) === 0, `5 Own endpoint, Close by ${how}: ${await heading()}`); }
  });
});

const SUITES = `{ window.__keys = [{ id: "DATA_KEY", label: "Data key", help: "From the maker.", required: false, set: false }]; window.__clash = null;
  const h = window.__mock.handlers, own = h.list_modules; const suite = () => ({ ...own().modules[0], enabled: window.__on !== false, licensed: true, licence: { state: "valid", daysLeft: 40, licensee: "Priya" }, canRollBack: true, keys: window.__keys, secrets: ["DATA_KEY"] });
  const offer = (id, name, status, more = {}) => ({ id, name, summary: "What " + name + " does.", version: "2.0.0", sizeBytes: 3e7, licence: { state: "included" }, status, installedVersion: status === "available" ? undefined : "1.0.0", reaches: { network: [], files: "none" }, canAdd: true, freeBytes: 9e9, needsBytes: 9e7, dataBytes: status === "available" ? 0 : 2400000, ...more });
  Object.assign(h, { list_modules: () => ({ modules: [suite()], problems: [] }), list_available_suites: () => ({ offline: false, suites: [offer("new", "New Suite", "available"), offer("on", "On Suite", "on"), offer("off", "Off Suite", "off"), offer("old", "Old Suite", "update")] }),
    add_suite: (a) => new Promise((done) => { window.__added = () => done(null); if (!window.__slow) done(null); }), update_suite: () => null, remove_suite: () => ({ backupPath: null }), suite_secret_status: () => window.__keys, suite_secret_set: () => (window.__keys = [{ ...window.__keys[0], set: true }]), suite_secret_clear: () => (window.__keys = [{ ...window.__keys[0], set: false }]),
    export_module_data: () => 2048, rollback_module: () => ({ id: "finance", version: "0.0.9", replaced: null }), import_licence: () => ({ product: "finance", licensee: "Priya", notAfter: "2027-01-01" }), suite_provider_conflict: () => window.__clash, use_suite_instead: () => ["Other Suite"],
    install_module: (a) => (a.accept ? { status: "installed", id: "mine", version: "1.0.0", replaced: null } : { status: "needsConsent", id: "mine", name: "Mine", version: "1.0.0", publisher: "Me", network: [], files: "none", secrets: [], licensed: false, digest: "d1", changed: false }), cancel_module_install: () => null, finish_module_install: () => ({ id: "mine", version: "1.0.0" }),
    prepare_module_zip: () => ({ stageId: "st1", trust: "verified", ask: { id: "mine", name: "Mine", version: "1.0.0", publisher: "Me", network: [], files: "none", secrets: [], licensed: false, digest: "d1", changed: false } }) }); } 1`;

export const suites = (browser, at) => rig(browser, { ...at, name: "rows-suites" }, async (r) => {
  const { tab, page, calls, forget, button, begins, press, asks, choose, says, heading, toChat, free, shot, part, check } = r, open = opener(r);
  await toChat(); await page(SUITES); await open("/modules", "Suites"); await wait(400);
  const card = (id) => `[data-testid=suite-card-${id}]`, MINE = "[data-testid=module-finance]";
  await part("5 Suites, the ones to add", async () => {
    await shot("suites");
    for (const how of HANDS) { await press(how, button("Add New Suite", card("new"))); check(await says("New Suite says it works in its own folder", card("new")), `5 Suites, Add by ${how} does not say what it can reach`); await forget(); await press(how, button("No, cancel", card("new"))); check((await calls("add_suite")).length === 0 && (await tab.count(`${card("new")} [role=alertdialog]`)) === 0, `5 Suites, No to adding by ${how}`); }
    await asks("5 Suites, Add, Yes", button("Yes, add it", card("new")), "add_suite", { id: "new" }, { first: (how) => press(how, button("Add New Suite", card("new"))) }); check(await says("Added New Suite.", "[data-testid=directory]"), "5 Suites, Add: nothing says that it is there");
    await page("window.__slow = true; 1"); await asks("5 Suites, Cancel while it comes", button("Cancel", card("new")), "cancel_add", { id: "new" }, { first: async (how) => { await page("window.__added?.(); 1"); await wait(300); await press("mouse", button("Add New Suite", card("new"))); await press("mouse", button("Yes, add it", card("new"))); } }); await page("window.__slow = false; window.__added(); 1"); await wait(400);
    await asks("5 Suites, Turn off", button("Turn off On Suite"), "set_module_enabled", { id: "on", enabled: false });
    await asks("5 Suites, Turn on", button("Turn on Off Suite"), "set_module_enabled", { id: "off", enabled: true });
    await asks("5 Suites, Update", button("Update Old Suite"), "update_suite", { id: "old" }); check(await says("Old Suite is now 2.0.0.", "[data-testid=directory]"), "5 Suites, Update: nothing says that it is done");
    for (const how of HANDS) { await press(how, button("Remove…", card("on"))); await forget(); await press(how, button("Cancel", card("on"))); check((await calls("remove_suite")).length === 0, `5 Suites, Cancel by ${how} removed it`); }
    for (const [words, gone] of [["Remove, keep my data", false], ["Remove and delete my data", true]]) await asks(`5 Suites, ${words}`, button(words, card("on")), "remove_suite", { id: "on", deleteData: gone }, { first: () => press("mouse", button("Remove…", card("on"))) });
  });
  await part("5 Suites, one that is there", async () => {
    await asks("5 Suites, Verify files", button("Verify files", MINE), "verify_module_files", { id: "finance" }); check(await says("Every file matches", MINE), "5 Suites, Verify files: its answer is not shown");
    await asks("5 Suites, Switch off", button("Switch off", MINE), "set_module_enabled", { id: "finance", enabled: false });
    await asks("5 Suites, Check it works", button("Check it works", MINE), "check_module_servers", { id: "finance" }); check(await says("works, 2 tools", MINE), "5 Suites, Check it works: its answer is not shown");
    await asks("5 Suites, Go back to the previous version", button("Go back to the previous version", MINE), "rollback_module", { id: "finance" });
    await asks("5 Suites, Add licence file", button("Add licence file…", MINE), "import_licence", { path: "/tmp/my.lios-licence" }, { first: () => choose("/tmp/my.lios-licence") }); check(await says("Licence for finance accepted", PAGE), "5 Suites, licence: nothing says that it was taken");
    await asks("5 Suites, Export my data", begins("Export my data", MINE), "export_module_data", { id: "finance", path: "/tmp/data.zip" }, { first: () => choose("/tmp/data.zip") }); check(await says("Saved LiOS Finance's data (2.0 KB) to /tmp/data.zip.", PAGE), "5 Suites, export: nothing says where it is");
    await choose(null); await forget(); await press("mouse", begins("Export my data", MINE)); check((await calls("export_module_data")).length === 0, "5 Suites, export: Cancel in the system's window saves something");
    for (const how of HANDS) { const was = await page(`document.querySelector("${MINE} .module-more .k-fold-head").ariaExpanded === "true"`); await press(how, `${MINE} .module-more .k-fold-head`); await wait(200); check((await page(`document.querySelector("${MINE} .module-more .k-fold-head").ariaExpanded === "true"`)) !== was, `5 Suites, Recent activity by ${how}`); if (!was) check((await tab.count(`${MINE} .module-activity li`)) === 2, "5 Suites, Recent activity shows nothing"); }
    for (const [words, gone] of [["Remove, keep its data", false], ["Remove and delete its data", true]]) await asks(`5 Suites, ${words}`, button(words, MINE), "remove_suite", { id: "finance", deleteData: gone }, { first: () => press("mouse", button("Remove…", MINE)) });
    for (const how of HANDS) { await press(how, button("Remove…", MINE)); await forget(); await press(how, button("Cancel", MINE)); check((await calls("remove_suite")).length === 0 && (await tab.count(`${MINE} [aria-label=Remove]`)) === 0, `5 Suites, Cancel of a Suite by ${how}`); }
  });
  await part("5 Suites, keys and conflicts", async () => {
    const KEY = `${MINE} [data-testid=key-DATA_KEY]`, state = (set) => async () => { await page(`window.__keys = [{ ...window.__keys[0], set: ${set} }]; 1`); await free(); await open("/modules", "Suites"); await wait(300); };
    await asks("5 Suites, save a key", button("Save", KEY), "suite_secret_set", { id: "finance", key: "DATA_KEY", value: "made-up" }, { first: async () => { await state(false)(); await tab.fill(`${KEY} input`, "made-up"); } }); check(await says("Saved", KEY) && (await tab.count(`${KEY} input`)) === 0, "5 Suites, a saved key: its box stays, or nothing says Saved");
    for (const how of HANDS) { await press(how, button("Replace…", KEY)); check((await tab.count(`${KEY} input`)) === 1, `5 Suites, Replace a key by ${how}`); await press(how, button("Cancel", KEY)); check((await tab.count(`${KEY} input`)) === 0, `5 Suites, Cancel replacing by ${how}`); }
    await asks("5 Suites, remove a key", button("Remove", KEY), "suite_secret_clear", { id: "finance", key: "DATA_KEY" }, { first: state(true) });
    await page(`window.__on = false; window.__clash = { suiteName: "LiOS Finance", sentence: "Other Suite already does this job.", action: "Use LiOS Finance instead", switchesOff: ["other"] }; 1`);
    await asks("5 Suites, a conflict", button("Use LiOS Finance instead", MINE), "use_suite_instead", { id: "finance" }, { first: state(true) }); check(await says("LiOS Finance is now on and Other Suite off.", PAGE), "5 Suites, a conflict: nothing says what is on now");
    await asks("5 Suites, Switch on", button("Switch on", MINE), "set_module_enabled", { id: "finance", enabled: true });
  });
  await part("2 Connect to a company", async () => {
    const form = async (how) => { await free(); await press(how, "[aria-label='Workspace: alpha']"); await press(how, "[role=menuitem][aria-label='Connect to a company']"); await wait(500); };
    for (const how of HANDS) { await form(how); await tab.fill("[aria-label='Connection code']", "nonsense"); await press(how, button("Connect", ".company-connect")); check(await says("That connection code doesn't look right.", ".company-connect"), `2 Connect to a company by ${how}: a wrong code is not refused in words`); await press(how, button("Cancel", ".company-connect")); check((await tab.count(".company-connect")) === 0, `2 Connect to a company, Cancel by ${how}`); }
    await asks("2 Connect to a company, Connect", button("Connect", ".company-connect"), "connect_company", { code: "acme-1" }, { first: async (how) => { await form(how); await page("window.__mock.flags.companies.length = 0; 1"); await tab.fill("[aria-label='Connection code']", "acme-1"); } });
    check(await says("Connected to Acme Ltd", ".company-connect"), "2 Connect to a company: nothing says that it is connected"); await press("keys", button("Done", ".company-connect"));
    const ONE = "[data-testid=company-ab12cd34]"; await asks("5 Suites, a company, Check again", button("Check again", ONE), "check_company", { id: "ab12cd34" }); check(await says("Acme Ltd is connected and working.", ".company-list"), "5 Suites, a company: Check again says nothing");
    for (const how of HANDS) { await press(how, button("Disconnect", ONE)); await forget(); await press(how, button("Cancel", ONE)); check((await calls("disconnect_company")).length === 0, `5 Suites, a company, Cancel by ${how} disconnected it`); }
    await press("mouse", button("Disconnect", ONE)); await forget(); await press("keys", button("Yes, disconnect", ONE)); check((await calls("disconnect_company"))[0]?.id === "ab12cd34" && (await tab.count(ONE)) === 0, "5 Suites, a company, Yes, disconnect");
  });
  await part("5 Suites, from this computer (Developer mode)", async () => {
    await page(`localStorage.setItem(window.__liosDevStorageKey, "1"); window.dispatchEvent(new Event("lios-dev")); 1`); await free(); await open("/modules", "Suites"); await wait(300);
    await asks("5 Suites, from a folder", button("Allow and install", PAGE), "install_module", { path: "/tmp/mine", accept: "d1" }, { first: async (how) => { await choose("/tmp/mine"); await press(how, button("Add a Suite from a folder…", PAGE)); } });
    await asks("5 Suites, from a zip file", button("Yes, install", PAGE), "finish_module_install", { stageId: "st1" }, { first: async (how) => { await choose("/tmp/mine.zip"); await press(how, button("Add a Suite from a zip file…", PAGE)); } });
    await asks("5 Suites, from a zip file, No", button("No, cancel", PAGE), "cancel_module_install", { stageId: "st1" }, { first: async (how) => { await choose("/tmp/mine.zip"); await press(how, button("Add a Suite from a zip file…", PAGE)); } });
  });
});

const LIBRARY = `{ const item = (name, badge, more = {}) => ({ kind: "skill", name, description: "What " + name + " is for.", domain: "Your own", pack: null, badge, canChangeFiles: false, on: true, covered: false, waiting: false, origin: null, hasScripts: false, missing: false, ...more });
  Object.assign(window.__mock.handlers, { library_view: () => ({ line: null, outsideFrom: "the skills website", packs: [{ id: "law", title: "Law", on: true, agents: 1, skills: 1 }], items: [item("my-notes", "yours"), item("clerk", "builtIn", { kind: "agent" }), item("contract-reader", "checked", { pack: "law" }), item("far-skill", "outside", { origin: "@far/skill" }), item("new-skill", "outside", { on: false, waiting: true, origin: "@new/skill" })],
    learned: [{ name: "likes-tables", description: "Wants tables.", learnedAt: "2026-12-20T10:00:00Z", projects: [], chats: 2 }], otherApps: { count: 10, listed: 5 } }), library_outside_search: () => [{ spec: "@far/tables", description: "Makes tables.", version: "1.0.0" }], library_outside_add: () => ({ names: ["tables"], hasScripts: false }) }); } 1`;
export const others = (browser, at) => rig(browser, { ...at, name: "rows-pages" }, async (r) => {
  const { tab, page, calls, forget, host, button, begins, press, asks, choose, says, pick, type, heading, free, toChat, shot, part, check } = r, open = opener(r), LIB = "[data-testid=library]", BOX = "textarea[aria-label=Message]";
  await toChat(); await page(LIBRARY);
  await part("5 Library", async () => {
    await profile(tab, "Library"); await wait(500); await shot("library");
    await asks("5 Library, a skill's switch", button("my-notes is on", LIB), "library_switch", { kind: "skill", name: "my-notes", on: false }, { key: "Space" });
    await asks("5 Library, an agent's switch", button("clerk is on", LIB), "library_switch", { kind: "agent", name: "clerk", on: false }, { key: "Space" });
    await asks("5 Library, a pack's switch", button("Law pack is used when needed", LIB), "library_switch", { kind: "pack", name: "law", on: false }, { key: "Space" });
    for (const how of HANDS) { await press(how, button("Show what is in Law", LIB)); check(await says("contract-reader", LIB), `5 Library, what is in a pack by ${how}`); await press(how, button("Hide what is in Law", LIB)); check(!(await says("contract-reader", LIB)), `5 Library, Hide by ${how}`); }
    await tab.fill("[aria-label='Search the library']", "contract"); await wait(200); check((await tab.count("[data-testid=library-row]")) === 1, "5 Library, search does not find what is in a pack"); await tab.fill("[aria-label='Search the library']", ""); await wait(200);
    await asks("5 Library, other apps, Only when I ask", button("Only when I ask for one", LIB), "library_list_other_apps", { list: false }); await asks("5 Library, other apps, List them", button("List them to the AI", LIB), "library_list_other_apps", { list: true });
    for (const how of HANDS) { await press(how, button("Forget", LIB)); await forget(); await press(how, button("Keep it", LIB)); check((await calls("library_forget")).length === 0, `5 Library, Keep it by ${how} forgot it`); await press(how, button("Review", LIB)); check(await says("new-skill came from outside: @new/skill.", "[data-testid=library-allow-card]"), `5 Library, Review by ${how}`); await press(how, button("Not now", LIB)); check((await calls("library_outside_allow")).length === 0, `5 Library, Not now by ${how} allowed it`); }
    await asks("5 Library, Forget it", button("Forget it", LIB), "library_forget", { name: "likes-tables" }, { first: () => press("mouse", button("Forget", LIB)) });
    await asks("5 Library, Allow it", button("Allow it", LIB), "library_outside_allow", { name: "new-skill" }, { first: () => press("mouse", button("Review", LIB)) });
    await asks("5 Library, Remove", button("Remove it", LIB), "library_outside_remove", { name: "far-skill" }, { first: (how) => press(how, button("Remove", LIB)) });
    const outside = async (how) => { await press(how, button("Add from outside…", LIB)); await tab.fill("[aria-label='Look for a skill']", "tables"); };
    await asks("5 Library, from outside, Look", button("Look", "[data-testid=library-add]"), "library_outside_search", { words: "tables" }, { first: async (how) => { await tab.clickIfThere(button("Back", "[data-testid=library-add]")); await wait(200); await outside(how); } });
    await asks("5 Library, from outside, Add", button("Add", "[data-testid=library-found]"), "library_outside_add", { spec: "@far/tables" }, { first: async (how) => { if (!(await tab.count("[data-testid=library-add]"))) { await outside(how); await press(how, button("Look", "[data-testid=library-add]")); } } }); check(await says("@far/tables was added. It is switched off and hidden", LIB), "5 Library, from outside: nothing says that it waits");
    for (const how of HANDS) { await outside(how); await press(how, button("Back", "[data-testid=library-add]")); check((await tab.count("[data-testid=library-add]")) === 0, `5 Library, Back by ${how}`); }
  });
  await part("5 Skills & extensions", async () => {
    await open("/skills", "Skills & extensions"); const IN = "[data-testid=skills]"; await wait(300); await shot("skills");
    check(await says("AGENTS.md", IN) && (await says("from outside this project", IN)), "5 Skills: what was loaded is not shown");
    const TEXTS = "[data-testid=outside-texts]", MINE = "~/.agents/AGENTS.md";
    check(await says("Holds from the next chat on.", TEXTS), "5 Skills, instructions from outside: from when a switch holds is not said"); check(await says("(in this folder)", TEXTS) && (await says("one switch turns all of them", TEXTS)), "5 Skills, instructions from outside: files that share a switch are not all named");
    await asks("5 Skills, instructions from outside, a switch", button(`${MINE} is on`, TEXTS), "switch_outside_text", { projectId: "p1", id: "user:AGENTS.md", on: false }, { key: "Space", first: async (how) => { if (how === "keys") { await press("mouse", button(`${MINE} is off`, TEXTS)); await wait(300); } } });
    await wait(300); check((await tab.count(`${TEXTS} [role=switch][aria-checked=false]`)) === 1, "5 Skills, instructions from outside: switching one off is not shown, or turned another too");
    await tab.fill(`${IN} input[type=search]`, "coupon"); await wait(200); check((await tab.count(".skill-row")) === 1, `5 Skills, search: ${await tab.count(".skill-row")} rows`); await tab.fill(`${IN} input[type=search]`, ""); await wait(200);
    await asks("5 Skills, a switch", button("bond-pricing is on", IN), "change_setting", { key: "skills.ignoredSkills", value: ["bond-pricing"] }, { key: "Space", first: async (how) => { if (how === "keys") await press("mouse", button("bond-pricing is off", IN)); } });
    for (const how of HANDS) {
      await open("/skills", "Skills & extensions"); await press(how, button("/skill:analyzing-bond-structures", IN)); await wait(600); check((await tab.value(BOX)) === "/skill:analyzing-bond-structures ", `5 Skills, use one by ${how}: the box has "${await tab.value(BOX)}"`); await free(); await tab.fill(BOX, "");
      await open("/skills", "Skills & extensions"); await choose(`/tmp/skills/mine-${how}`); await pick(how, "[role=combobox][aria-label^='Keep it for']", how === "mouse" ? "project" : "user"); await forget(); await press(how, button("Add a skill from a folder…", IN)); await wait(300);
      const added = await calls("skill_add"); check(added.length === 1 && added[0].folder === `/tmp/skills/mine-${how}` && added[0].scope === (how === "mouse" ? "project" : "user"), `5 Skills, add one by ${how}: ${JSON.stringify(added)}`);
      const ROW = `js/[...document.querySelectorAll(".skill-row")].find((e) => e.textContent.includes("mine-${how}"))`, inRow = (words) => `${ROW}?.querySelectorAll("button") && [...${ROW.slice(3)}.querySelectorAll("button")].find((b) => b.textContent.trim() === "${words}")`;
      await press(how, inRow("Remove")); await forget(); await press(how, inRow("Keep it")); check((await calls("skill_remove")).length === 0, `5 Skills, Keep it by ${how} removed it`);
      await press(how, inRow("Remove")); await press(how, inRow("Yes, remove")); check((await calls("skill_remove"))[0]?.name === `mine-${how}`, `5 Skills, Yes, remove by ${how}: ${JSON.stringify(await calls("skill_remove"))}`);
      await press(how, "js/[...document.querySelectorAll('[role=tab]')].find((e) => e.textContent.trim() === 'Servers')"); check((await heading()) === "Tool servers", `5 Tool servers, the tab beside Skills by ${how} opens ${await heading()}`);
    }
  });
  await part("5 Tool servers", async () => {
    await page(`{ const own = window.__mock.handlers.mcp_servers; window.__mock.handlers.mcp_servers = () => own().map((r) => ({ ...r })); } 1`); /* the true host gives a new list every time */ await open("/mcp", "Tool servers"); const IN = "[data-testid=servers]"; await wait(300); await shot("servers");
    await asks("5 Tool servers, a switch", (how) => button(how === "mouse" ? "notes is on" : "notes is off", IN), "mcp_set_enabled", (how) => ({ name: "notes", scope: "user", on: how === "keys" }), { key: "Space" });
    for (const how of HANDS) { await press(how, ".mcp-tools .k-fold-head"); check((await page(`document.querySelector(".mcp-tools .k-fold-head").ariaExpanded === "true"`)) === (how === "mouse"), `5 Tool servers, its tools by ${how}`); }
    const KEY = "[data-testid=key-billing-BILLING_API_KEY]";
    for (const how of HANDS) { await tab.fill(`${KEY} input`, "made-up"); await forget(); await press(how, button("Save key", KEY)); check((await calls("mcp_key_set"))[0]?.value === "made-up" && (await says("Saved in your computer's password store.", KEY)), `5 Tool servers, save a key by ${how}`); await forget(); await press(how, button("Remove key", KEY)); check((await calls("mcp_key_clear"))[0]?.key === "BILLING_API_KEY" && (await tab.count(`${KEY} input`)) === 1, `5 Tool servers, remove a key by ${how}`); }
    const field = (n) => `js/document.querySelectorAll(".server-add input")[${n}]`, area = (n) => `js/document.querySelectorAll(".server-add textarea")[${n}]`, ADD = "js/document.querySelector('.server-add button[type=submit]')";
    for (const how of HANDS) {
      await tab.fill(field(0), `extra-${how}`); await tab.fill(field(1), "npx -y extra"); await forget(); await press(how, ADD); const got = await calls("mcp_add"); check(got.length === 1 && got[0].name === `extra-${how}` && got[0].kind === "program" && got[0].what === "npx -y extra" && got[0].scope === "user", `5 Tool servers, add a program by ${how}: ${JSON.stringify(got)}`);
      const inRow = (words) => `js/[...([...document.querySelectorAll(".server-row")].find((e) => e.textContent.includes("extra-${how}"))?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === "${words}")`;
      await press(how, inRow("Remove")); await forget(); await press(how, inRow("Keep it")); check((await calls("mcp_remove")).length === 0, `5 Tool servers, Keep it by ${how} removed it`); await press(how, inRow("Remove")); await press(how, inRow("Yes, remove")); check((await calls("mcp_remove"))[0]?.name === `extra-${how}`, `5 Tool servers, Yes, remove by ${how}: ${JSON.stringify(await calls("mcp_remove"))}`);
    }
    await tab.fill(field(0), "keyed"); await tab.fill(field(1), "keyed-server"); await tab.fill(area(0), "REGION=eu"); await tab.fill(area(1), "KEYED_API_KEY"); await forget(); await press("mouse", ADD); { const got = await calls("mcp_add_program"); check(got.length === 1 && got[0].env?.REGION === "eu" && got[0].keys?.join() === "KEYED_API_KEY", `5 Tool servers, a program with settings and keys: ${JSON.stringify(got)}`); }
    await pick("keys", ".server-add [role=combobox]", "web"); await tab.fill(field(0), "far"); await tab.fill(field(1), "https://example.com/mcp"); await forget(); await press("keys", ADD); { const got = await calls("mcp_add"); check(got.length === 1 && got[0].kind === "web" && got[0].what === "https://example.com/mcp", `5 Tool servers, a web address: ${JSON.stringify(got)}`); }
  });
  await part("5 Git", async () => {
    // A folder whose Git starts programs: they are shown first and nothing of it is looked at; after the yes the page is there.
    await host(`{ git_programs: () => window.__gitYes ? null : { programs: [[".git/config", "filter.x.clean=./tool.sh"], [".git/hooks/pre-commit", ""]], fingerprint: "f1" }, allow_git_programs: () => { window.__gitYes = true; return null; } }`);
    const ASK = "[data-testid=git-programs]"; await forget(); await open("/git", "Git"); await wait(300); await shot("git-programs");
    check((await says("filter.x.clean=./tool.sh", ASK)) && (await says(".git/hooks/pre-commit", ASK)), "5 Git: the programs of the folder's Git are not shown"); check((await calls("git_status")).length === 0, "5 Git: the folder was looked at before the yes");
    await wait(600); await press("keys", button("Use Git here", ASK)); await wait(300); { const got = await calls("allow_git_programs"); check(got.length === 1 && got[0].fingerprint === "f1" && !!got[0].press, `5 Git, the yes: ${JSON.stringify(got)}`); }
    const IN = "[data-testid=git]"; await wait(300); await shot("git"); const inRow = (path, words) => `js/[...([...document.querySelectorAll(".git-row")].find((e) => e.textContent.startsWith("${path}"))?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === "${words}")`;
    await asks("5 Git, a file", button("report.txt", IN), "git_diff", { path: "report.txt", staged: false, untracked: false }, { first: async (how) => { if (how === "keys") await press("mouse", button("README.md", IN)); } }); check(await says("+two changed", "[data-testid=git-diff]"), "5 Git: what changed in a file is not shown");
    await asks("5 Git, Stage", inRow("report.txt", "Stage"), "git_stage", { paths: ["report.txt"] }); await asks("5 Git, Stage all", button("Stage all", IN), "git_stage", { paths: ["report.txt", "notes.md", "plan.md"] });
    await asks("5 Git, Unstage", inRow("README.md", "Unstage"), "git_unstage", { paths: ["README.md"] }); await asks("5 Git, Unstage all", button("Unstage all", IN), "git_unstage", { paths: ["README.md"] });
    for (const how of HANDS) { await press(how, inRow("report.txt", "Discard")); await forget(); await press(how, button("Keep it", IN)); check((await calls("git_discard")).length === 0, `5 Git, Keep it by ${how} threw it away`); }
    await asks("5 Git, Discard, yes", button("Yes, put it back", IN), "git_discard", { path: "report.txt" }, { first: () => press("mouse", inRow("report.txt", "Discard")) });
    await asks("5 Git, Commit", begins("Commit 1 file", IN), "git_commit", (how) => ({ message: `By ${how}`, amend: how === "keys" }), { first: async (how) => { await tab.fill("[aria-label='Commit summary']", `By ${how}`); if (how === "keys") await press("keys", `${IN} input[type=checkbox]`, "Space"); } }); check(await says("Committed d4e5f6a", IN), "5 Git, Commit: nothing says that it is done");
  });
  await part("5 History, Usage", async () => {
    await host(`{ history_view: () => ({ enabled: true, reason: null, steps: [{ id: "h2", time: Math.round(Date.now() / 1000) - 60, label: "Sort the notes", kind: "yours", files: [{ path: "b.txt", change: "changed" }], moreFiles: 0 }, { id: "h1", time: Math.round(Date.now() / 1000) - 120, label: "Before", kind: "start", files: [{ path: "a.txt", change: "added" }], moreFiles: 0 }] }), history_go_back: () => window.__mock.handlers.history_view() }`);
    for (const how of HANDS) {
      await free(); await dots(tab, "Settings"); await wait(300); await press(how, ".sp-word[data-part=folder]"); await press(how, button("History of your files", ".sp")); await wait(500);
      const IN = `${PAGE} [data-testid=history-pane]`; check((await tab.count(`${PAGE} [data-testid=history-step]`)) === 2, `5 History by ${how}: ${await tab.count(`${PAGE} [data-testid=history-step]`)} steps`);
      await press(how, begins("Go back", IN)); await forget(); await press(how, button("Cancel", IN)); check((await calls("history_go_back")).length === 0, `5 History, Cancel by ${how} went back`); await press(how, begins("Go back", IN)); await press(how, `${IN} [data-confirm]`); await wait(300); check((await calls("history_go_back"))[0]?.step === "h1", `5 History, go back by ${how}: ${JSON.stringify(await calls("history_go_back"))}`);
      await free(); await dots(tab, "Used in this chat"); await wait(400); for (const words of ["Context window", "18", "Cost", "Total"]) check(await says(words, "[data-testid=stats]"), `5 Usage by ${how} does not show "${words}": ${(await tab.text("[data-testid=stats]")).slice(0, 200)}`);
    }
  });
  await part("5 Session tree and Rewind", async () => {
    const went = async () => (await calls("engine_command")).filter((c) => c.name === "navigate_tree"), TREE = "[data-testid=tree-picker]", REWIND = "[data-testid=rewind-picker]";
    await type("/tree"); await wait(300); await shot("tree"); check((await tab.count(`${TREE} [role=option]`)) > 0, "5 Session tree: no entries");
    for (const [tabName, how] of [["User only", "mouse"], ["Branches", "mouse"]]) { await press(how, button(tabName, TREE)); check(await page(`[...document.querySelectorAll("${TREE} [role=tab]")].find((t) => t.textContent === "${tabName}").getAttribute("aria-selected") === "true"`), `5 Session tree, ${tabName} by ${how}`); }
    for (const how of HANDS) {
      if (!(await tab.count(TREE))) { await type("/tree"); await wait(300); } await press("mouse", button("All", TREE)); await forget();
      if (how === "mouse") { await press("mouse", `js/[...document.querySelectorAll("${TREE} [role=option]")].find((e) => e.textContent.includes("Read the notes"))`); await press("mouse", `${TREE} .picker-bar .confirm`); } else { await tab.press("ArrowUp"); await wait(80); await tab.press("ArrowUp"); await wait(80); await tab.press("Enter"); await wait(400); }
      const got = await went(); check(got.length === 1 && (how === "keys" || got[0].params.entryId === "1") && (await tab.count(TREE)) === 0, `5 Session tree, go to a point by ${how}: ${JSON.stringify(got)}, open: ${await tab.count(TREE)}`); await tab.fill(BOX, "");
    }
    for (const how of HANDS) {
      await type("/rewind"); await wait(800); await forget(); if (how === "mouse") await press("mouse", `${REWIND} .picker-bar .confirm`); else { await tab.press("Enter"); await wait(400); }
      check((await went()).length === 1 && (await tab.count(REWIND)) === 0, `5 Rewind by ${how}: ${JSON.stringify(await went())}`); await tab.fill(BOX, "");
      await type("/branch"); await wait(800); await forget(); if (how === "mouse") await press("mouse", begins("Cancel", REWIND)); else { await tab.press("Escape"); await wait(300); } check((await went()).length === 0 && (await tab.count(REWIND)) === 0, `5 Rewind, Cancel by ${how}`);
    }
    await tab.focus(BOX); await tab.press("Escape"); await tab.press("Escape"); await wait(700); check((await tab.count(REWIND)) === 1, "5 Rewind: Escape twice does not open it"); await tab.press("Escape"); await wait(300); if (await tab.count(REWIND)) { await wait(600); await tab.press("Escape"); await wait(300); }
    // With the engine's question about a summary switched on, and the way to stop it.
    await page(`window.__mock.handlers.setting_overrides = () => ({ "branchSummary.enabled": true }); { const own = window.__mock.handlers.engine_command; window.__mock.handlers.engine_command = (a) => (a.name === "navigate_tree" && a.params.summarize ? new Promise((done) => { window.__moved = () => done({ cancelled: false }); }) : own(a)); } 1`);
    for (const how of HANDS) {
      await type("/rewind"); await wait(800); await press("mouse", `${REWIND} .picker-bar .confirm`); await forget(); await press(how, button("Summarize", ".summary-question")); check((await went())[0]?.params.summarize === true, `5 Rewind with a summary by ${how}: ${JSON.stringify(await went())}`);
      check(await says("Summarizing branch…"), "3 Notices: summarizing is not said"); await forget(); await press(how, button("Stop", ".banner")); check((await calls("engine_command")).some((c) => c.name === "abort_branch_summary"), `3 Notices, summarizing, Stop by ${how}`); await page("window.__moved(); 1"); await wait(400); check(!(await says("Summarizing branch…")), "3 Notices: summarizing stays though it is over"); await tab.fill(BOX, "");
    }
  });
});

/** Modes, what all chats used, and tasks that are ticked. */
export const ways = (browser, at) => rig(browser, { ...at, name: "rows-ways" }, async (r) => {
  const { tab, page, calls, forget, host, emit, button, press, type, says, heading, free, toChat, shot, part, check } = r, BOX = "textarea[aria-label=Message]", MOD = process.platform === "darwin" ? "Meta" : "Control";
  await toChat();
  await part("Modes", async () => {
    // The engine's own words for each command, as commands_answer.rs heard them.
    await page(`{ const own = window.__mock.handlers.engine_command, SAYS = { "/session info": "Session: x\\nFast tier: off\\nSlow mode: off\\nComputer use: enabled", "/fast on": "Fast mode enabled.", "/slow on": "Slow mode on: requests use the flex tier (lower cost, higher latency).", "/todo done all": "Marked all tasks completed.", "/advisor status": "Advisor is disabled.", "/advisor on": "Advisor setting enabled, but no model is assigned to the 'advisor' role.", "/ultrafast on": "Ultrafast is unavailable for this-model.", "/computer on": "Computer use enabled for this session.", "/computer off": "Computer use disabled for this session." };
      window.__mock.handlers.engine_command = (a) => (a.name === "get_state" ? { fastModeEnabled: !!window.__fast, slowModeEnabled: !!window.__slow } : own(a));
      window.__mock.handlers.send_prompt = (a) => { const text = SAYS[a.message]; if (a.message === "/fast on") window.__fast = true; if (a.message === "/slow on") { window.__slow = true; window.__fast = false; } if (text) setTimeout(() => window.__mock.emit({ kind: "commandOutput", text }), 60); return { status: null, text: null }; }; } 1`);
    await tab.press(`${MOD}+k`); await wait(300); await tab.fill(".search-field", "modes"); await wait(400); await tab.press("Enter"); await wait(700); check((await heading()) === "Modes", `Modes: the search opens ${await heading()}`);
    const at = (id) => `[data-mode=${id}]`, go = async (how, words) => { await forget(); await press(how, button(words, "[data-testid=modes]")); await wait(900); return (await calls("send_prompt")).map((c) => c.message).join(); };
    check(await says("Fast Off", at("fast")), "Modes: what the state of the chat says is not shown"); check(await says("Not asked yet", at("advisor")), "Modes: something is said that nobody asked for"); await shot("modes");
    check((await go("mouse", "Ask: A second AI reads along")) === "/advisor status" && (await says("Advisor is disabled.", at("advisor"))) && (await says("reads along Off", at("advisor"))), `Modes, Ask: ${await tab.text(at("advisor"))}`);
    check((await go("keys", "Switch on: A second AI reads along")) === "/advisor on" && (await says("no model is assigned", at("advisor"))) && (await says("reads along Off", at("advisor"))), "Modes: a mode without its model is said to be on");
    check((await go("keys", "Switch on: Fast")) === "/fast on" && (await says("Fast On", at("fast"))) && (await says("Fast mode enabled.", at("fast"))), `Modes, Fast by keys: ${await tab.text(at("fast"))}`);
    check((await go("mouse", "Switch on: Ultrafast")) === "/ultrafast on" && (await says("unavailable", at("ultrafast"))) && (await says("Ultrafast Off", at("ultrafast"))), "Modes: a refusal is not shown");
    await go("mouse", "Ask: Mouse and keyboard"); check((await says("keyboard On", at("computer"))) && (await tab.count(`${at("computer")} button`)) === 2 && !(await says("Switch on", at("computer"))), "Modes: on, the mouse and the keyboard cannot be switched off"); await shot("modes-answers");
    check((await go("mouse", "Switch off: Mouse and keyboard")) === "/computer off" && (await says("keyboard Off", at("computer"))) && (await go("keys", "Switch on: Mouse and keyboard")) === "/computer on" && (await says("keyboard On", at("computer"))) && (await says("It asks you in the chat before it begins.", at("computer"))), "Modes: the mouse and the keyboard are not switched on by a press");
    // The engine's own words after /slow (builtin-modes.ts), and a turn that begins: what was known before it is known no more.
    check((await go("mouse", "Switch on: Slow")) === "/slow on" && (await says("Slow On", at("slow"))), `Modes, Slow after its own switch: ${await tab.text(at("slow"))}`);
    check((await says("For all chats, until you switch it off. Every later chat can cost more.", at("context"))) && (await says("For all chats, until you switch it off", at("browser"))), "Modes: what holds for every chat, or costs in every later one, does not say so unasked");
    await emit({ kind: "agentStart" }, { kind: "agentEnd" }, { kind: "promptResult", id: null, status: "completed", settled: true, error: null }); await wait(500); check((await says("Not asked yet", at("advisor"))) && (await says("Not asked yet", at("computer"))) && (await says("Fast Off", at("fast"))), `Modes: a turn does not make the page forget: ${await tab.text(at("computer"))}`);
  });
  await part("Usage of all chats", async () => {
    await host(`{ account_usage: () => [{ provider: "openai-codex", account: 1, who: "work@example.test", signInAgain: false, limits: [{ label: "5 hours", leftPercent: 62, usedUp: false, resetsAt: null }] }] }`);
    await page(`window.__mock.handlers.usage_days = () => { const day = (n) => { const d = new Date(Date.now() - n * 864e5); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }; return [{ day: day(0), folder: "alpha", model: "gpt-5", provider: "openai-codex", signIn: 1, side: 2, calls: 12, input: 40200, output: 8100, cached: 210000, micro: 1250000, unpriced: 0 }, { day: day(1), folder: "alpha", model: "gpt-5-mini", provider: "openrouter", signIn: null, side: 0, calls: 30, input: 91000, output: 12000, cached: 0, micro: 0, unpriced: 30 }, { day: day(9), folder: "shop", model: "gpt-5", provider: "openrouter", signIn: null, side: 0, calls: 3, input: 9000, output: 700, cached: 12000, micro: 4000, unpriced: 0 }]; }; 1`);
    await type("/usage"); await wait(600); const IN = "[data-testid=usage-all]"; check((await heading()) === "Usage and limits" && (await tab.count(IN)) === 1, `/usage opens ${await heading()}`); check((await calls("send_prompt")).every((c) => c.message !== "/usage"), "/usage went to the AI program");
    check((await says("62% left", IN)) && (await page(`document.querySelector(${JSON.stringify(IN)}).textContent.indexOf("What is left") < document.querySelector(${JSON.stringify(IN)}).textContent.indexOf("What was used")`)), "Usage: what is left does not stand at the top");
    check((await says("45 answers and 2 small jobs. Under $0.01 spent, $1.25 worth at list price, not a bill, 30 without a price.", IN)) && (await tab.count(".usage-rows li")) === 3, `Usage: ${await tab.text(".usage-rows")}`); await shot("usage-all");
    await press("mouse", `js/[...document.querySelectorAll("${IN} [role=tab]")].find((b) => b.textContent === "By model")`); check((await tab.count(".usage-rows li")) === 2, "Usage by model"); await press("keys", `js/[...document.querySelectorAll("${IN} [role=tab]")].find((b) => b.textContent === "7 days")`); check((await says("42 answers and 2 small jobs", IN)), "Usage of 7 days");
    await press("mouse", `js/[...document.querySelectorAll("${PAGE} [role=tab]")].find((b) => b.textContent === "This chat")`); check((await tab.count("[data-testid=stats]")) === 1, "Usage: This chat is not there any more");
  });
  await part("Tasks, ticking", async () => {
    await free(); await emit({ kind: "plan", plan: { state: "running", goal: null, steps: [{ text: "Read the notes", status: "done", suite: null, needsOk: false }, { text: "Write omp the letter", phase: "Work", status: "doing", suite: null, needsOk: false }, { text: "Post it", status: "skipped", suite: null, needsOk: false }] } }); await wait(300);
    await tab.press(`${MOD}+k`); await wait(300); await tab.fill(".search-field", "tasks"); await wait(400); await tab.press("Enter"); await wait(700); const tick = (words) => `js/document.querySelector('.plan-tick[aria-label*="${words}"]')`;
    check((await tab.count(".plan-tick")) === 2, `Tasks: ${await tab.count(".plan-tick")} can be ticked`); await forget(); await press("mouse", tick("Write LiOS the letter")); await wait(200); check(JSON.stringify((await calls("task_list"))[0]?.tick) === JSON.stringify({ at: 1, of: 3, phase: "Work", text: "Write omp the letter", done: true }), `Tasks, a tick: ${JSON.stringify(await calls("task_list"))}`);
    await forget(); await press("keys", tick("Read the notes"), "Space"); await wait(200); check((await calls("task_list"))[0]?.tick?.done === false, "Tasks: a tick is not taken away by the keyboard"); await shot("tasks-tick");
    // What else can be done with a task, and one more of the person's own.
    const more = (words) => `js/document.querySelector('.plan-more button[aria-label*="${words}"]')`, said = async () => (await calls("task_list")).map((c) => `${c.tick?.change} ${c.tick?.text}`).join("|");
    for (const [words, what, want] of [["Write LiOS the letter", "Put it first", "first Write omp the letter"], ["Write LiOS the letter", "Skip it", "skip Write omp the letter"], ["Post it", "Do it after all", "reopen Post it"], ["Read the notes", "Remove it", "remove Read the notes"]]) {
      await forget(); await press("mouse", more(words)); await wait(200); await press("mouse", `js/[...document.querySelectorAll("[role=menuitem]")].find((b) => b.textContent.includes("${what}"))`); await wait(250);
      check((await said()) === want, `Tasks, ${what}: ${await said()}`);
    }
    await forget(); await tab.fill(".plan-add input", "Call the bank"); await tab.press("Enter", { selector: ".plan-add input" }); await wait(300);
    check((await said()) === "add Call the bank" && (await tab.value(".plan-add input")) === "", `Tasks, one more: ${await said()}`); await shot("tasks-more");
    await page("window.__mock.handlers.task_list = () => false; 1"); await press("mouse", tick("Write LiOS the letter")); await wait(300); check(await says("The AI has changed its list"), "Tasks: a task that is gone is not said");
    await page(`{ const own = window.__mock.handlers.list_commands; window.__mock.handlers.list_commands = () => [...own({}), { name: "todo", description: "Tasks", hint: null, aliases: [], source: "builtin" }]; } 1`); await emit({ kind: "commandsChanged" }); await wait(300);
    await free(); await forget(); await type("/todo done all"); await wait(600); check((await calls("task_list")).some((c) => c.tick === null), "Tasks: after a typed /todo the list is not read again");
  });
});
