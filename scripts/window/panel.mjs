// Every page of Settings beside the chat, with several accounts and everything folded open: nothing stands out of the panel, and no word is squeezed to a column of letters.
import { WORLD } from "./accounts.mjs";
import { rig, wait } from "./rows-lib.mjs";

const PAGES = { ai: ["", "Models", "When"], safety: [""], look: [""], memory: [""], folder: [""], skills: ["Suites", "Library", "Skills", "Servers", "Modes"], usage: ["", "All"], chat: ["Chat", "Session", "Goal", "Side", "Queue", "Stats", "Shortcuts"], help: [""], all: [""] };
const LOOK = `(() => { const body = document.querySelector(".sp-body"), B = body.getBoundingClientRect(), all = [...body.querySelectorAll("*")].filter((e) => e.getClientRects().length), name = (e) => e.textContent.trim().slice(0, 30) || e.className;
  const out = all.filter((e) => e.getBoundingClientRect().right > B.right + 1 && !e.closest(".k-tabs, pre, .tablewrap, .sr-only")).map((e) => "out at the side: " + name(e));
  const thin = all.filter((e) => { const words = e.textContent.trim().length, r = e.getBoundingClientRect(); return e.children.length === 0 && words > 3 && r.width < Math.min(44, words * 7) && r.height > 40; }).map((e) => "letter under letter: " + name(e));
  return JSON.stringify([...out, ...thin].slice(0, 5)); })()`;

export const panel = (browser, at) => rig(browser, { ...at, name: "panel" }, async ({ tab, page, toChat, shot, check }) => {
  await toChat(); await page(WORLD); await tab.press("Meta+,"); await wait(700);
  for (const [part, tabs] of Object.entries(PAGES)) for (const name of tabs) {
    if (!(await tab.count(".sp-words"))) { await tab.click(".sp > header button:first-child"); await wait(450); }
    await tab.click(`.sp-word[data-part=${part}]`); await wait(500);
    if (name) { await tab.click(`js/[...document.querySelectorAll(".sp [role=tab]")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(name)}))`); await wait(350); }
    await page(`[...document.querySelectorAll(".sp-body .k-fold-head[aria-expanded=false]")].slice(0, 6).forEach((b) => b.click()); 1`); await wait(400);
    const wrong = JSON.parse(await page(LOOK)); check(wrong.length === 0, `${part}${name && ` / ${name}`}: ${wrong.join("; ")}`); await shot(`${part}-${name || "page"}`);
  }
});
