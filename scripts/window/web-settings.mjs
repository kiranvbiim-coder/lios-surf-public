// The web page of the settings: the switches, the order of the services by mouse and by keys, the address, and a key that is typed into a hidden box and goes to the sign-in only.
import { profile } from "./places.mjs";
import { rig, wait } from "./rows-lib.mjs";

const KEY = "tvly-typed-by-hand-123";
export const webSettings = (browser, at) => rig(browser, { ...at, name: "web-settings" }, async (r) => {
  const { tab, page, calls, forget, host, tell, button, press, says, toChat, shot, part, check } = r, IN = "[data-testid=web-page]";
  const fold = (words) => `js/[...document.querySelectorAll('${IN} .k-fold-head')].find((b) => b.querySelector("span").textContent.trim() === ${JSON.stringify(words)})`;
  const field = (words) => `js/[...document.querySelectorAll('${IN} label')].find((l) => l.textContent.trim() === ${JSON.stringify(words)})?.control`;
  const line = (words) => `js/[...document.querySelectorAll('${IN} .chain label')].find((l) => l.textContent.trim() === ${JSON.stringify(words)})?.querySelector("input")`;
  const names = () => page(`[...document.querySelectorAll('${IN} ol .chain-name label')].map((l) => l.textContent.trim())`);
  const open = async (saved, connected = []) => { await toChat(); await page(`window.__set = ${JSON.stringify(saved)}; window.__on = ${JSON.stringify(connected)}; 1`); await profile(tab, "Web"); await wait(600); await forget(); };
  const asked = async (what, ...want) => { await wait(400); const got = (await calls("change_setting")).map((c) => [c.key, c.value]); check(JSON.stringify(got) === JSON.stringify(want), `${what}: asked ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); await forget(); };
  await host(`{ setting_overrides: () => ({ ...window.__set }), change_setting: (a) => { if (window.__no === a.key) throw "The settings file is locked."; if (a.value === null) delete window.__set[a.key]; else window.__set[a.key] = a.value; return null; },
    account_cards: () => [["tavily", "Tavily"], ["exa", "Exa"], ["parallel", "Parallel"], ["kagi", "Kagi"], ["anthropic", "Sign in with Claude"]].map(([id, title]) => ({ id, title, connected: window.__on.includes(id), group: "key" })),
    account_list: (a) => window.__on.includes(a.providerId) ? [{ id: 1, label: "key", detail: null, active: true, key: true }] : [], account_logout: (a) => { window.__on = window.__on.filter((x) => x !== a.providerId); return null; },
    account_login: () => new Promise((done) => { window.__done = done; }), account_paste: () => { window.__on = [...window.__on, "tavily"]; setTimeout(() => window.__done(null), 50); return null; }, account_cancel: () => { window.__done(null); return null; } }`);
  const signin = (e) => tell("signin", e);

  await part("Switches", async () => {
    await open({}); await shot("web-top"); await asked("Only opened");
    await press("mouse", button("Search the web", IN)); await asked("Search off, by mouse", ["web_search.enabled", false]);
    await press("keys", button("Search the web", IN), "Space"); await asked("Search on again, by keys", ["web_search.enabled", null]);
    await press("keys", button("Read web pages", IN), "Space"); await asked("Pages off, by keys", ["fetch.enabled", false]);
  });
  await part("Order", async () => {
    await open({ modelRoles: { default: "openai/gpt", web: "web/tavily" }, "retry.fallbackChains": { default: ["a/b"], web: ["web/duckduckgo", { odd: 1 }] } });
    check(JSON.stringify(await names()) === JSON.stringify(["Tavily", "DuckDuckGo"]) && (await says("Not understood here", IN)) && (await says("Left out until its key is added below.", IN)), "Order: what is saved is not said");
    await press("mouse", button("Move DuckDuckGo up", IN)); await asked("Order, by mouse", ["retry.fallbackChains", { default: ["a/b"], web: ["web/tavily", { odd: 1 }] }], ["modelRoles", { default: "openai/gpt", web: "web/duckduckgo" }]);
    check((await page(`document.activeElement?.getAttribute("aria-label")`)) === "Move DuckDuckGo down", "Order: the keyboard does not go with the line");
    await press("keys", fold("More services")); await press("keys", line("Kagi"), "Space"); await asked("A service more, by keys", ["retry.fallbackChains", { default: ["a/b"], web: ["web/tavily", { odd: 1 }, "web/kagi"] }]); await shot("web-order");
    await page(`window.__no = "modelRoles"; 1`); await press("mouse", button("Move Tavily up", IN)); await wait(400);
    check((await says("The settings file is locked.", IN)) && JSON.stringify(await names()) === JSON.stringify(["DuckDuckGo", "Tavily", "Kagi"]), "Order: a change that failed is not said, or stands");
    check(JSON.stringify(await page(`window.__set["retry.fallbackChains"].web`)) === JSON.stringify(["web/tavily", { odd: 1 }, "web/kagi"]), "Order: half of a failed change stays saved"); await shot("web-failed"); await page("window.__no = null; 1");
    await open({ modelRoles: { web: "web/tavily" }, "retry.fallbackChains": { web: [] } }); await press("mouse", line("Tavily")); await asked("The last one stays"); check(await says("One has to stay in the list.", IN), "Order: why the last one stays is not said");
    await open({}); await press("keys", button("Move The AI's own search up", IN)); await press("keys", button("Move The AI's own search down", IN)); await wait(400); check((await calls("change_setting")).slice(-2).every((c) => c.value === null), "Order: back at the usual one both settings are not taken away");
  });
  await part("Address and seconds", async () => {
    await open({}); const address = field("Its address"), seconds = field("Seconds to wait for one service");
    await tab.fill(address, "https://me:secret@search.example.com"); await tab.press("Enter"); await asked("An address with a password in it"); check(await says("without a name or password in it", IN), "Address: a wrong one is not said"); await shot("web-address");
    await tab.fill(address, "https://search.example.com/"); await tab.press("Enter"); await asked("An address", ["searxng.endpoint", "https://search.example.com"]); check(!(await says("Left out until its address", IN)), "Address: the service is still called left out");
    await tab.fill(address, ""); await tab.press("Enter"); await asked("No address", ["searxng.endpoint", null]);
    await tab.fill(seconds, "400"); await tab.press("Enter"); await asked("Too many seconds"); check(await says("Write a number from 1 to 300.", IN), "Seconds: a wrong number is not said");
    await tab.fill(seconds, "20"); await tab.press("Enter"); await asked("Seconds", ["providers.webSearchTimeoutSeconds", 20]);
  });
  await part("Keys", async () => {
    await open({}, ["exa"]); check(await says("Set (hidden)", IN), "Keys: a saved key is not said");
    await press("mouse", button("Add a key for Tavily", IN)); await wait(200); check((await calls("account_login"))[0]?.providerId === "tavily", "Keys: the sign-in is not begun");
    await signin({ state: "waiting", providerName: "Tavily", instructions: null, pasteReady: true, showPaste: true, device: false, keyTitle: "Paste your Tavily API key" }); await wait(300);
    const box = `${IN} input[type=password]`; check((await page(`document.activeElement === document.querySelector('${box}')`)), "Keys: the keyboard is not in the box"); await shot("web-key");
    await tab.fill(box, KEY); await tab.press("Enter"); await wait(100); check((await page(`document.querySelector('${box}')?.value ?? ""`)) === "", "Keys: the key stays in the box");
    check(JSON.stringify(await calls("account_paste")) === JSON.stringify([{ code: KEY }]), "Keys: the key does not go to the sign-in"); await signin({ state: "connected", provider: "tavily", providerName: "Tavily", account: null, model: null, path: "paste", seconds: 1, standing: "first" }); await wait(500);
    check(!!(await page(`!!document.querySelector('${IN} [aria-label="Remove the key of Tavily"]')`)) && !(await page(`document.body.innerHTML.includes("${KEY}")`)), "Keys: not shown as saved, or shown itself"); await asked("Keys, no setting is written");
    await press("mouse", button("Remove the key of Tavily", IN)); check((await calls("account_logout")).length === 0, "Keys: taken away without a question"); await press("keys", button("Keep it", IN)); check((await calls("account_logout")).length === 0, "Keys: taken away though it was to stay");
    await press("keys", button("Remove the key of Tavily", IN)); await press("keys", button("Remove it", IN)); await wait(400); check(JSON.stringify(await calls("account_logout")) === JSON.stringify([{ providerId: "tavily", account: null }]) && !!(await page(`!!document.querySelector('${IN} [aria-label="Add a key for Tavily"]')`)), "Keys: not taken away"); await shot("web-keys");
  });
});
