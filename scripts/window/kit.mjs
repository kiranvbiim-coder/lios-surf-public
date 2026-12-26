// The parts every screen is built from (src/kit), on their own page: the keyboard, a list of 200, the room they need, light and dark.
// Runs in the browser copy of the window (`npm run check:window kit`); returns what was wrong.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function kit(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `kit-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock&kit`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/kit-${name}-${width}-${theme}.png` }); };
  const active = () => page(`document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent`);
  const press = async (...keys) => { for (const k of keys) { await tab.press(k); await wait(40); } };
  const menu = (name) => `[role=combobox][aria-label^=${JSON.stringify(`${name}:`)}]`;
  try {
    await tab.waitForSelector(".k-gallery", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); 1`); await wait(100); await shot("top");
    const wide = await page(`[...document.querySelectorAll(".k-gallery *")].filter((e) => { const r = e.getBoundingClientRect(), m = document.querySelector(".k-gallery").getBoundingClientRect(); return r.width && r.right > m.right + 1 && !e.closest(".k-tabs"); }).map((e) => e.className).slice(0, 5).join()`);
    check(!wide, `wider than the page: ${wide}`);
    // A source inside a sentence (.k-source) is as high as the sentence: a link in running text may be. Nothing else is left out.
    await page(`window.__tall = (e) => { const s = getComputedStyle(e, "::after"), h = e.offsetHeight; return s.content !== "none" && s.position === "absolute" && !e.matches(".k-switch") ? Math.max(h, h - parseFloat(s.top) - parseFloat(s.bottom)) : h; }; 1`); // with what is pressed round it; as it stands, not as it shrinks while it is held down
    const small = await page(`[...document.querySelectorAll(".k-gallery button, .k-gallery label")].map((e) => (e.matches("label[for]") ? document.getElementById(e.htmlFor) : e)).filter((e) => e && !e.closest(".sr-only") && !e.matches(".k-source") && e.getClientRects().length && window.__tall(e) < 28).map((e) => e.className || e.textContent).join()`);
    check(!small, `harder to press than 28 px: ${small}`);

    await tab.focus(menu("What the AI may change")); await press("ArrowDown"); await wait(150); await shot("few");
    check((await tab.count(".k-pop")) === 1 && (await tab.count(".k-find")) === 0, "a short list does not open with the arrow key, or has a search box");
    await press("ArrowDown", "ArrowDown"); // round, past the one that is off
    check((await page(`document.querySelector(".k-option.on").textContent`)).startsWith("Ask me"), "the arrows do not go round past what is off");
    await press("ArrowDown", "Enter"); await wait(80);
    check((await active())?.endsWith("Act on its own") && (await tab.count(".k-pop")) === 0, `Enter does not choose and give the keyboard back: ${await active()}`);

    await tab.click(menu("Model")); await wait(150);
    check((await page(`document.activeElement?.className`)) === "k-find", "a long list does not start in its search box"); await shot("many");
    const inside = await page(`(() => { const r = document.querySelector(".k-pop").getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; })()`);
    check(inside, "the list leaves the window");
    await tab.fill(".k-find", "on this computer 150"); await wait(100);
    check((await tab.count(".k-option")) === 1, `the search leaves ${await tab.count(".k-option")} entries`);
    await page(`window.__errors = []; window.addEventListener("error", (e) => window.__errors.push(e.message)); 1`);
    await tab.fill(".k-find", "switched off"); await wait(80); await press("Enter"); await wait(80);
    check((await page(`window.__errors.join()`)) === "" && (await tab.count(".k-pop")) === 1, `Enter where nothing can be chosen: ${await page(`window.__errors.join()`)}`);
    await tab.fill(".k-find", "zzz"); await wait(80);
    check((await tab.text(".k-list")).includes("Nothing found"), "nothing found, and nothing says so");
    await press("Escape"); await wait(80);
    check((await tab.count(".k-pop")) === 0 && (await active())?.startsWith("Model:"), "Escape does not close the list and give the keyboard back");
    await tab.click(menu("Model")); await wait(120); await tab.fill(".k-find", "model 150"); await press("Enter"); await wait(80);
    check((await active()) === "Model: Model 150", `typing and Enter chose ${await active()}`);

    await tab.focus("[aria-label=Subjects] .k-tab[aria-selected=true]"); await press("End"); await tab.still("[aria-label=Subjects] .k-tab:last-of-type");
    check((await active()) === "Subject eight" && (await page(`(() => { const r = document.activeElement.getBoundingClientRect(); return r.right <= innerWidth + 1; })()`)), "End does not go to the last tab, or it stays out of sight");
    await tab.focus(".k-card .k-fold-head"); await press("Enter"); await wait(150);
    check((await page(`document.activeElement.getAttribute("aria-expanded")`)) === "true" && (await tab.text(".k-card .k-fold")).includes("41 chats"), "the line does not open with Enter");
    await tab.focus(".k-card [aria-label='Name my chats']"); await press("Enter");
    check((await page(`document.activeElement.getAttribute("aria-checked")`)) === "false", "the switch does not turn with the keyboard");
    await shot("middle"); await page(`document.querySelector(".k-gallery").scrollTo(0, 9999); 1`); await wait(100); await shot("bottom");
  } catch (e) { wrong.push(`the check itself failed: ${String(e).slice(0, 300)}`); } finally { await tab.close(); }
  return wrong;
}
