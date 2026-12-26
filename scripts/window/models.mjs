// Choosing a model: a click on its name, Change and /model open the page Account and model (as before the new look); its list has a search and the provider over each group,
// and the choice is made for this chat.
// Runs in the browser copy of the window (`npm run check:window models`); returns what was wrong.
import { accountsPage, dots } from "./places.mjs";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function models(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `models-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const calls = async (cmd) => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === ${JSON.stringify(cmd)}).map((c) => c.args))`));
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/models-${name}-${width}-${theme}.png` }); };
  const rows = async () => JSON.parse(await page(`JSON.stringify([...document.querySelectorAll(".k-list [role=option]")].map((o) => o.innerText.trim()))`));
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)});
      window.__mock.handlers.list_models = () => [
        { provider: "fixture", id: "m1", name: "Fixture model", reasoning: true },
        { provider: "anthropic", id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5", reasoning: true }, { provider: "anthropic", id: "claude-sonnet-4-5-20250929", name: "Claude Sonnet 4.5", reasoning: true },
        { provider: "openai-codex", id: "gpt-5.2", name: "GPT-5.2 with a name so long that it must be cut or go on over a second line somewhere", reasoning: true },
        ...Array.from({ length: 220 }, (_, i) => ({ provider: "openrouter", id: "maker/model-" + i + ":free", name: "Open model " + i, reasoning: false }))]; 1`);
    await tab.click("button.new-chat"); await wait(900);
    const LIST = ".model-choice [role=combobox]", onPage = async () => (await tab.count(".sp")) === 1 && (await tab.text(".sp")).includes("AI and model");
    await dots(tab, "Model"); await wait(400); check((await tab.count(".k-menu [role^=menuitem]")) === 10 && /^All \d+ models/.test(await page(`[...document.querySelectorAll(".k-menu [role^=menuitem]")].at(-1).innerText`)), "••• does not offer nine models and the way to all"); await shot("short-list"); await tab.press("Escape"); await wait(200); await accountsPage(tab); await tab.waitForSelector(LIST); await shot("account");
    check(await onPage(), "a click on the model's name does not open Account and model");
    check((await tab.text(".model-choice")).includes("Fixture model"), "the page does not name the model in use");
    await tab.click(LIST); await wait(300); await shot("open");
    check((await tab.count(".k-pop [role=listbox]")) === 1, "a click on the model does not open the list");
    const groups = await page(`[...document.querySelectorAll(".k-group")].map((g) => g.innerText).join("|")`);
    check(/^Fixture\|Claude\|OpenAI Codex|^Fixture\|Claude\|Openai Codex/i.test(groups), `groups: ${groups}`);
    check((await rows()).filter((r) => r.startsWith("Claude Sonnet 4.5")).every((r) => r.includes("claude-sonnet-4-5")), "two models of one name cannot be told apart");
    check((await page(`document.querySelector(".k-list [aria-selected=true]")?.innerText.trim()`)) === "Fixture model", "the model in use is not marked");
    const box = JSON.parse(await page(`JSON.stringify((() => { const r = document.querySelector(".k-pop").getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })())`));
    check(box[0] >= 0 && box[1] >= 0 && box[2] <= width && box[3] <= height, `the list leaves the window: ${box}`);
    await tab.fill(".k-find", "openrouter 217"); await wait(100); await shot("found");
    check(JSON.stringify(await rows()) === JSON.stringify(["Open model 217"]), `search by provider and number: ${JSON.stringify((await rows()).slice(0, 4))}`);
    await tab.press("Enter"); await wait(300);
    check(JSON.stringify((await calls("choose_model")).at(-1)) === JSON.stringify({ provider: "openrouter", modelId: "maker/model-217:free", run: 1 }), `chosen: ${JSON.stringify(await calls("choose_model"))}`);
    check((await tab.count(".k-pop")) === 0 && (await page(`document.activeElement.getAttribute("aria-label")`)) === "Model: Open model 217", "the list stays after choosing, or the keyboard is lost");
    await tab.press("Escape"); await wait(300);
    check((await tab.count(".sp")) === 0, "Escape does not close the page");
    await tab.fill("textarea", "/model"); await tab.press("Enter"); await wait(100); if (!(await tab.count(".sp"))) { await tab.press("Enter"); } await tab.waitForSelector(LIST);
    check(await onPage(), "/model does not open Account and model");
    check((await calls("send_prompt")).length === 0, "/model went to the AI");
    await tab.press("ArrowDown", { selector: LIST }); await wait(200);
    check((await tab.count(".k-pop")) === 1, `the arrow key does not open the list; the keyboard is on ${await page(`document.activeElement.outerHTML.slice(0, 160)`)}, the page shows ${await page(`document.querySelector(".sp")?.innerText.slice(0, 120)`)}`);
    await tab.fill(".k-find", "zzz"); await wait(80); check((await tab.text(".k-pop")).includes("No model by that name"), "nothing is said when nothing is found"); await shot("none");
    await tab.press("Escape"); await wait(100);
    check((await tab.count(".k-pop")) === 0 && (await onPage()) && (await page(`document.activeElement.getAttribute("role")`)) === "combobox", "Escape in the list closes more than the list, or loses the keyboard");
    await tab.press("Escape"); await wait(300);
    await accountsPage(tab); await wait(500);
    check(await onPage(), "The profile does not open Account and model");
    check((await tab.count("[data-testid=account]")) === 1 && (await page(`[...document.querySelectorAll(".sp button")].some((b) => b.textContent.includes("own endpoint"))`)), "the page has no accounts, or no way to an own endpoint");
  } catch (e) { wrong.push(`the check itself failed: ${String(e).slice(0, 300)}`); } finally { await tab.close(); }
  return wrong;
}
