// The key of an own endpoint belongs to one server (key_wall.rs). When a key is saved for another one, the person sees that and can remove it; without this somebody
// who goes to a server that needs no key could neither save nor remove.
import { accountsPage } from "./places.mjs";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export async function ownEndpoint(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  for (const [name, view, label, remove] of [
    ["no key", { hasKey: false, keyForAnother: false }, "API key", false],
    ["a key for this server", { hasKey: true, keyForAnother: false }, "API key (saved; leave empty to keep it)", true],
    ["a key for another server", { hasKey: false, keyForAnother: true }, "API key (the saved one is for another server)", true],
  ]) {
    const tab = await browser.open({ name: "own-endpoint", url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height }, before: `localStorage.setItem("lios.opened", "1");` });
    const page = (e) => tab.evaluate(e), button = (words) => `js/[...document.querySelectorAll("[data-testid=settings] button")].find((b) => b.textContent.trim() === ${JSON.stringify(words)})`;
    const words = () => page(`document.querySelector("[data-testid=settings]").innerText`), there = () => page(`!!${button("Remove saved key").slice(3)}`), calls = () => page(`window.__mock.calls.filter((c) => c.cmd === "clear_api_key").length`);
    try {
      await tab.waitForSelector(".chat-row", { timeout: 15000 });
      await page(`window.__mock.handlers.get_settings = () => (${JSON.stringify({ endpoint: { baseUrl: "http://127.0.0.1:11434/v1", modelId: "own", displayName: "Own" }, ...view })}); window.__mock.handlers.clear_api_key = () => null; 1`);
      await tab.click("text/New chat"); await wait(900);
      await accountsPage(tab); await wait(500);
      await tab.click(`js/[...document.querySelectorAll("button")].find((b) => b.textContent.includes("own endpoint"))`); await wait(400);
      check((await words()).includes(label), `${name}: the field is not called ${JSON.stringify(label)}`);
      if (label === "API key") check(!/another server\)|leave empty/.test(await words()), `${name}: the field speaks of a saved key`);
      check(/models\.yml.*not protected.*can read it/.test(await words()), `${name}: a key in models.yml is said to be as safe as this one`);
      check((await there()) === remove, `${name}: "Remove saved key" is ${remove ? "missing" : "there"}`);
      if (shots) await tab.screenshot({ path: `${shots}/own-endpoint-${name.replaceAll(" ", "-")}-${width}.png` });
      if (view.hasKey) { // the key does not go along to another server that is typed in, and the field says so at once
        const type = (url) => page(`(() => { const el = document.querySelector("[data-testid=settings] input"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(url)}); el.dispatchEvent(new Event("input", { bubbles: true })); })(); 1`);
        for (const [url, says] of [["https://other.example/v1", "API key (the saved one is for another server)"], ["http://127.0.0.1:11434/v2", label], ["ht", label], ["http://127.0.0.1:11434/v1", label]]) { await type(url); await wait(150); check((await words()).includes(says), `${name}: with ${url} the field does not say ${JSON.stringify(says)}`); }
      }
      if (remove) {
        await tab.click(button("Remove saved key")); await wait(400);
        check((await calls()) === 1, `${name}: removing told the host ${await calls()} times`); check(!(await there()), `${name}: it can be removed twice`);
        check(!/another server\)|leave empty/.test(await words()), `${name}: after removing, the field still speaks of a saved key`);
      }
    } catch (e) { wrong.push(`${name}: stopped: ${e}`); } finally { await tab.close(); }
  }
  return wrong;
}
