// What the person chooses for the eyes: movement, the light of a folder, hidden names and amounts, the sign of a helper; and the first start up to the name over the land.
import { BOX, HANDS, rig, wait } from "./rows-lib.mjs";

const PAGE = ":is(.sp, .stage .k-page)";
export async function care18(browser, at) {
  const wrong = await rig(browser, { ...at, name: "care18" }, async (r) => {
    const { tab, page, host, emit, button, press, says, pick, free, toChat, heading, part, check, width } = r;
    const root = (name) => page(`document.documentElement.getAttribute(${JSON.stringify(name)})`), on = (words) => page(`document.querySelector(${JSON.stringify(`${PAGE} [aria-label="${words}"]`)})?.getAttribute("aria-checked")`);
    const shot = async (name) => { if (at.shots) { await wait(700); await tab.screenshot({ path: `${at.shots}/care18-${name}-${width}.png` }); } };
    const settings = async () => { await free(); await tab.press("Meta+,"); await wait(600); if ((await heading()) !== "Settings") throw new Error(`Cmd+, opens ${await heading()}`); await tab.click(".sp-word[data-part=look]"); await wait(600); };
    const MOVES = "[role=combobox][aria-label^='Movement']", light = () => page(`getComputedStyle(document.documentElement).getPropertyValue("--light").trim()`);
    await toChat();
    await part("light of a folder", async () => {
      const green = await light();
      for (const [how, name, id] of [["mouse", "Violet", "violet"], ["keys", "Rose", "rose"]]) {
        await free(); if (!(await tab.count(".ws-button"))) await tab.press("Meta+b"); await wait(400);
        await press(how, ".ws-button"); await wait(300); await press(how, button(`${name} light`));
        await wait(300); check((await root("data-light")) === id && (await light()) !== green && (await says(`Light of this folder: ${name}`)), `light by ${how}: ${await root("data-light")}, ${await light()}`);
        if (how === "mouse") await shot("light-menu");
        await tab.press("Escape"); await wait(200);
      }
      await free(); await shot("light-rose");
    });
    await part("signs of helpers", async () => {
      await page(`window.__mock.emit({ kind: "helpers", helpers: window.__mock.sampleHelpers }); 1`); await wait(300);
      await tab.press("Alt+h").catch(() => {}); await free(); await page(`[...document.querySelectorAll(".helpers-strip button")].at(-1)?.click(); 1`); await wait(700);
      const signs = JSON.parse(await page(`JSON.stringify([...document.querySelectorAll(".stage .h-sign")].map((s) => [s.dataset.form, s.dataset.family, s.parentElement.textContent.trim()]))`));
      check(signs.length >= 2 && signs.every((s) => s[2]) && new Set(signs.map((s) => s.join())).size >= 2, `the signs of the helpers: ${JSON.stringify(signs)}`);
      await shot("helpers");
    });
    await part("movement", async () => {
      await settings();
      for (const [how, id] of [["mouse", "calm"], ["keys", "off"], ["mouse", "full"], ["keys", "calm"]]) {
        await pick(how, MOVES, id);
        const said = await page(`document.querySelector(${JSON.stringify(MOVES)}).textContent`), want = id === "full" ? null : id;
        check((await root("data-motion")) === want && said.toLowerCase().includes(id), `movement ${id} by ${how}: ${await root("data-motion")}, the list says ${said}`);
        if (id === "calm" && how === "mouse") check((await page(`{ const s = document.querySelector(".scene"); s ? getComputedStyle(s).opacity : "none"; }`)) === "0.35", "Calm does not dim the land to 35 %");
      }
      await page(`document.querySelector(${JSON.stringify(MOVES)}).scrollIntoView({ block: "center" }); 1`); await shot("movement");
    });
    await part("names and amounts", async () => {
      const HIDE = `${PAGE} [role=switch][aria-label="Hide names and amounts"]`;
      const chip = () => page(`document.querySelector("[data-testid=usage-chip]")?.textContent ?? ""`);
      await settings();
      for (const how of HANDS) { const was = await on("Hide names and amounts"); await press(how, HIDE, "Space"); await wait(250); check((await on("Hide names and amounts")) !== was, `the switch by ${how} stays ${was}`); }
      check((await on("Hide names and amounts")) === "false", "twice pressed is not off");
      const before = await chip(); await press("mouse", HIDE); await wait(300);
      const after = await chip(); if (before.includes("$")) check(!after.includes("$") && after.includes("hidden"), `the chip says ${after}`);
      await shot("hide-switch");
      await r.type("/session"); await wait(600); const words = (await tab.text(PAGE)) ?? "";
      check(!words.includes("$") && words.includes("Hidden"), `Usage still names what was spent: ${words.replace(/\s+/g, " ").slice(0, 300)}`); await shot("hide-usage");
    });
    await part("files settle", async () => {
      await free(); await page(`document.documentElement.removeAttribute("data-motion"); 1`); await host(`{ list_files: (a) => (a.path ? [] : ["Letters", "Offers"].map((name) => ({ name, isDir: true })).concat(["Budget.xlsx", "Notes.md", "Offer.pdf", "Plan.docx", "Report.html", "Story.txt"].map((name) => ({ name, isDir: false })))) }`);
      await tab.click("[data-testid=files-button]"); await tab.waitForSelector(".tree > li"); 
      const first = JSON.parse(await page(`JSON.stringify([document.querySelector(".tree").className, document.querySelector(".tree").getAnimations({ subtree: true }).map((a) => a.effect.getComputedTiming().endTime)])`));
      check(first[0].includes("settles") && first[1].length > 0 && Math.max(...first[1]) <= 600, `the files settle: ${JSON.stringify(first)}`);
      await wait(700); check((await page(`[...document.querySelectorAll(".tree > li")].every((li) => getComputedStyle(li.firstElementChild).opacity === "1" && getComputedStyle(li, "::before").opacity === "0")`)), "after settling something of the dots is left"); await shot("files");
    });
    await part("after a new start", async () => {
      await page(`location.reload(); 1`); await wait(800); await tab.waitForSelector(".chat-row", { timeout: 15000 }); await wait(600);
      check((await root("data-motion")) === "calm", `movement after a new start is ${await root("data-motion")}`);
      check((await page(`localStorage.getItem("lios-hide-names")`)) === "1", "hidden names and amounts are shown again after a new start");
      if (!(await tab.count(".ws-button"))) await tab.press("Meta+b"); await wait(300);
      check((await root("data-light")) === "rose", `the light of the folder after a new start is ${await root("data-light")}`);
    });
  });
  return [...wrong, ...(await begins(browser, at))];
}

/** The first start of the program: a folder, an AI, things to try, one after the other, and then the name. */
async function begins(browser, { port = 1420, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(`first start: ${what}`); };
  const tab = await browser.open({ name: "care18 first", url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height }, first: true });
  const says = async () => (await tab.text(".home") ?? "").replace(/\s+/g, " "), shot = async (n) => { if (shots) await tab.screenshot({ path: `${shots}/care18-first-${n}-${width}.png` }); };
  try {
    await tab.waitForSelector(BOX, { timeout: 15000 }); await tab.evaluate(`localStorage.setItem("lios.opened", localStorage.getItem("lios.opened") ?? "1"); 1`);
    check((await tab.count(".home > .p-cut")) === 0, "the name is there before the opening is over"); await shot("opening");
    await tab.focus(BOX); await tab.press("a"); await tab.press("Backspace"); await tab.waitForSelector(".home:not([data-opening])", { timeout: 9000 }); await wait(300);
    const cut = JSON.parse(await tab.evaluate(`JSON.stringify((() => { const c = document.querySelector(".home > .p-cut"); if (!c) return null; const r = c.getBoundingClientRect(), s = document.querySelector(".home-say").getBoundingClientRect(); return { words: c.textContent, hidden: c.getAttribute("aria-hidden"), shown: r.height > 0, over: r.bottom > s.top + 1, rows: !!document.querySelector(".home-rows"), wide: document.documentElement.scrollWidth > innerWidth }; })())`));
    check((width <= 720 && !cut) || (cut?.words === "LiOS-Surf" && !cut.wide && (!cut.shown || !cut.over)), `the name: ${JSON.stringify(cut)}, Home says ${await says()}`); await shot("name");
  } catch (e) { wrong.push(`first start: stopped: ${String(e).slice(0, 250)}`); } finally { await tab.close(); }
  const empty = await browser.open({ name: "care18 empty", url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height }, first: true, before: `window.__mockHandlers = { list_projects: () => [], last_view: () => ({ projectId: null, sessionId: null }), needs_model: () => true, required_model: () => true };` });
  try {
    await empty.waitForSelector(BOX, { timeout: 15000 }); await wait(700); const words = ((await empty.text(".home")) ?? "").replace(/\s+/g, " ");
    check(/folder/i.test(words) && (await empty.count(".home > .p-cut")) === 0, `without a folder Home says ${words}`); check(await empty.evaluate(`[...document.querySelectorAll(".home .big-button")].every((b) => b.scrollHeight <= b.clientHeight + 1 && b.scrollWidth <= b.clientWidth + 1)`), "the words of the big button do not fit into it"); if (shots) await empty.screenshot({ path: `${shots}/care18-first-folder-${width}.png` });
  } catch (e) { wrong.push(`first start, no folder: stopped: ${String(e).slice(0, 250)}`); } finally { await empty.close(); }
  return wrong;
}
