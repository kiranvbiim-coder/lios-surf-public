// The six simple screens of src/settings: one thing changed by mouse and one by keys on each, and exactly what the host is then asked to save. What a page does not understand must still be in it.
import { profile } from "./places.mjs";
import { rig, wait } from "./rows-lib.mjs";

export const sixScreens = (browser, at) => rig(browser, { ...at, name: "six-screens" }, async (r) => {
  const { tab, page, calls, forget, host, button, press, pick, says, toChat, shot, part, check } = r;
  const line = (inside, words) => `js/[...document.querySelectorAll(${JSON.stringify(inside)} + " label")].find((l) => l.textContent.trim() === ${JSON.stringify(words)})?.querySelector("input")`;
  const list = (inside, name) => `${inside} [role=combobox][aria-label^=${JSON.stringify(`${name}:`)}]`;
  const fold = (inside, words) => `js/[...document.querySelectorAll(${JSON.stringify(inside)} + " .k-fold-head")].find((b) => b.querySelector("span").textContent.trim() === ${JSON.stringify(words)})`;
  const box = (inside, name) => `${inside} input[aria-label=${JSON.stringify(name)}]`;
  /** Opens a page with these settings saved. */
  const open = async (words, saved) => { await toChat(); await page(`window.__set = ${JSON.stringify(saved)}; 1`); await profile(tab, words); await wait(500); await forget(); };
  /** What was asked to be saved since the last look: these and nothing else. */
  const asked = async (what, ...want) => { await wait(350); const got = (await calls("change_setting")).map((c) => [c.key, c.value]); check(JSON.stringify(got) === JSON.stringify(want), `${what}: asked ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); await forget(); };
  await host(`{ setting_overrides: () => ({ ...window.__set }), change_setting: (a) => { if (window.__no) throw "The settings file is locked."; if (a.value === null) delete window.__set[a.key]; else window.__set[a.key] = a.value; return null; },
    list_models: () => [{ provider: "openai", id: "gpt", name: "GPT", reasoning: true }, { provider: "anthropic", id: "opus", name: "Opus", reasoning: true }],
    library_view: () => ({ line: null, packs: [], learned: [], outsideFrom: "", items: ["scout", "reviewer"].map((name) => ({ kind: "agent", name, description: "About " + name, domain: "General", pack: null, badge: "builtIn", canChangeFiles: false, on: true, covered: false, waiting: false, origin: null, hasScripts: false, missing: false })) }) }`);

  await part("Tools", async () => {
    const IN = "[data-testid=tool-rules]", odd = { later: 1 };
    await open("Rules for tools", { "tools.approval": { read: "allow", mcp__mine_x: odd } }); await shot("six-tools"); await asked("Tools, only opened");
    check((await says("Yes, without asking", list(IN, "Rule for: Read files and pages"))) && (await says("Not understood here", list(IN, "Rule for: mine: x"))), "Tools: what is saved is not said");
    await tab.click(list(IN, "Rule for: Run commands")); await wait(200); check((await tab.count(".k-option")) === 3 && !(await says("without asking", ".k-pop")), "Tools: a yes without asking is offered"); await tab.press("Escape");
    await pick("mouse", list(IN, "Rule for: Run commands"), "deny"); await asked("Tools, by mouse", ["tools.approval", { read: "allow", mcp__mine_x: odd, bash: "deny" }]);
    await pick("keys", list(IN, "Rule for: Change files"), "prompt"); await asked("Tools, by keys", ["tools.approval", { read: "allow", mcp__mine_x: odd, bash: "deny", edit: "prompt" }]);
    await page("window.__no = true; 1"); await pick("mouse", list(IN, "Rule for: Run commands"), "prompt"); await wait(300); check((await says("The settings file is locked.", IN)) && (await says("Never", list(IN, "Rule for: Run commands"))), "Tools: a change that did not hold is not said, or the old one does not stand again"); await shot("six-tools-failed"); await page("window.__no = false; 1");
  });
  await part("Helpers", async () => {
    const IN = "[data-testid=helper-cards]"; await open("Each helper", { "task.disabledAgents": ["gone", 7], "task.agentAdvisor": { reviewer: "on" } });
    await press("keys", fold(IN, "scout")); await shot("six-helpers"); await asked("Helpers, only opened");
    await press("mouse", button("Use the helper scout", IN)); await asked("Helpers, by mouse", ["task.disabledAgents", ["gone", 7, "scout"]]);
    await pick("keys", list(IN, "Second opinion: scout"), "off"); await asked("Helpers, by keys", ["task.agentAdvisor", { reviewer: "on", scout: "off" }]);
    await pick("mouse", list(IN, "Model of scout"), "openai/gpt"); await asked("Helpers, the model", ["task.agentModelOverrides", { scout: "openai/gpt" }]);
  });
  await part("Providers and models", async () => {
    const IN = "[data-testid=providers-models]", there = { path: "/work", providers: ["openai"] }; await open("Providers", { disabledProviders: [there], enabledModels: ["anthropic/*"] }); await shot("six-providers"); await asked("Providers, only opened");
    await press("mouse", line(IN, "OpenAI")); await asked("Providers, by mouse", ["disabledProviders", [there, "openai"]]);
    await press("keys", fold(IN, "Models for “Next model”")); await press("keys", line(IN, "GPT, OpenAI"), "Space"); await asked("Models, by keys", ["enabledModels", ["anthropic/*", "openai/gpt"]]); await shot("six-models");
    await press("mouse", fold(IN, "For the model keys")); await press("keys", button("Move Fast down", IN)); await asked("Kinds of work, by keys", ["cycleOrder", ["default", "smol", "slow"]]);
    check((await page(`document.activeElement?.getAttribute("aria-label")`)) === "Move Fast down", "Kinds of work: the keyboard does not go with the line"); await tab.press("Enter"); await wait(300); await asked("Kinds of work, once more", ["cycleOrder", ["default", "slow", "smol"]]);
    for (let i = 0; i < 2; i++) await press("keys", button("Move Fast up", IN)); check((await calls("change_setting")).at(-1)?.value === null, "Kinds of work: back to what was at first does not take the setting away"); await forget();
  });
  await part("Speed and price", async () => {
    const IN = "[data-testid=speed-price]"; await open("Speed and price", { "task.agentServiceTierOverrides": { gone: "scale" } }); await shot("six-speed"); await asked("Speed, only opened");
    await pick("mouse", list(IN, "Speed: OpenAI and ChatGPT"), "flex"); await asked("Speed, by mouse", ["tier.openai", "flex"]);
    await pick("keys", list(IN, "Speed: OpenAI and ChatGPT"), "none"); await asked("Speed, back by keys", ["tier.openai", null]);
    await press("keys", fold(IN, "A helper on its own")); await pick("keys", list(IN, "Speed of scout"), "priority"); await asked("Speed of a helper, by keys", ["task.agentServiceTierOverrides", { gone: "scale", scout: "priority" }]);
  });
  await part("Pictures as links", async () => {
    const IN = "[data-testid=picture-links]"; await open("Pictures as links", { "images.urls.backends": ["tailscale", "imgur", "dropbox"], "images.urls.credentials": { saved: true, names: ["dropbox"] } }); await shot("six-pictures"); await asked("Pictures, only opened");
    check((await says("outside service", IN)) && (await page(`document.querySelector('${IN} [role=switch]').getAttribute("aria-checked")`)) === "false", "Pictures: no warning, or on from the start");
    await press("mouse", button("Send pictures as links", IN)); await asked("Pictures, by mouse", ["images.urls.enabled", true]);
    await press("keys", button("Move Imgur up", IN)); await asked("Services, by keys", ["images.urls.backends", ["imgur", "tailscale", "dropbox"]]);
    await press("mouse", fold(IN, "Set up Imgur")); await tab.fill(box(IN, "Album, Imgur"), "Trips"); await tab.press("Enter"); await wait(300); await asked("Pictures, what a service is told", ["images.urls.options", { imgur: { album: "Trips" } }]);
    await press("keys", fold(IN, "More services")); await shot("six-key");
    check((await page(`document.querySelectorAll('${IN} input[type=password]').length`)) === 0 && !(await says("Client ID", IN)) && !(await says("Amazon S3", IN)), "Pictures: a key can be written, or a service that needs one is offered");
    check((await says("Dropbox", IN)) && (await says("Set (hidden)", IN)), "Pictures: a saved key is not said to be there");
    await press("mouse", button("Remove the saved keys", IN)); await asked("Pictures, a key goes only after a question"); await press("keys", button("Keep them", IN)); await asked("Pictures, the key is kept");
    await press("keys", button("Remove the saved keys", IN)); await press("keys", button("Remove them", IN)); await asked("Pictures, the keys taken away, the only thing ever sent for them", ["images.urls.credentials", null]);
    check(!(await says("Set (hidden)", IN)), "Pictures: the keys still stand there");
  });
  await part("Shortening", async () => {
    const IN = "[data-testid=shortening]"; await open("Long chats", { "compaction.modelThresholds": { "openai/gpt": "80%", "anthropic/*": "f90000", "x/y": { later: 1 } } }); await shot("six-shortening"); await asked("Shortening, only opened");
    await press("mouse", button("Move A handover is written up", IN)); await asked("Shortening, by mouse", ["compaction.methodOrder", ["remote", "handoff", "snapcompact", "spotlight", "shake", "smolscan", "soft"]]);
    await press("keys", line(IN, "The fast model marks what counts") .replace(/\.find\(/, ".findLast("), "Space"); await asked("After a break, by keys", ["compaction.idleMethodOrder", ["spotlight", "shake", "smolscan"]]);
    const limit = `js/[...document.querySelectorAll('${IN} li')].find((l) => l.textContent.startsWith("GPT"))?.querySelector("input")`; await tab.fill(limit, "70"); await tab.press("Enter"); await wait(300); await asked("A limit, by keys", ["compaction.modelThresholds", { "openai/gpt": "70%", "anthropic/*": "f90000", "x/y": { later: 1 } }]);
    await tab.fill(limit, "400"); await tab.press("Enter"); await wait(300); check(await says("Write a number from 1 to 99.", IN), "A limit: a wrong number is not said"); await asked("A limit, a wrong number");
  });
});
