// A page in the system's own WebKit without anything on screen (Bun's WebView), with the part of omp's browser tab the checks use: `browser.open({ url, viewport })`.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** In the page: the element a selector names (CSS, `text/words` for the innermost element with these words, `xpath/...`, `js/...` for what a line of script gives). */
const FIND = `const find = (s) => { const shown = (e) => e.getClientRects().length > 0; if (s.startsWith("js/")) return (0, eval)(s.slice(3)) ?? null; if (s.startsWith("xpath/")) return document.evaluate(s.slice(6), document, null, 9, null).singleNodeValue; if (!s.startsWith("text/")) return document.querySelector(s); const words = s.slice(5); return [...document.querySelectorAll("button, a, [role=tab], [role=menuitem], label, span, p, div")].filter((e) => shown(e) && e.textContent.trim().includes(words)).sort((a, b) => a.textContent.length - b.textContent.length)[0] ?? null; };`;

/** By name these would only edit the text; by the character the system uses for them the page gets a real key press. */
const MAC = process.platform === "darwin";
const KEYS = !MAC ? { Space: " " } : { Enter: "\r", Tab: "\t", Backspace: "\u007f", ArrowUp: "\uF700", ArrowDown: "\uF701", ArrowLeft: "\uF702", ArrowRight: "\uF703", Home: "\uF729", End: "\uF72B", PageUp: "\uF72C", PageDown: "\uF72D", F5: "\uF708" };

/** The part of omp's browser tab the checks use, on a WebView. */
class Tab {
  constructor(view, name) { this.view = view; this.name = name; }
  /** The value of a script's last statement, as a console gives it. */
  evaluate(script) { return this.view.evaluate(`(0, eval)(${JSON.stringify(script)})`); }
  inPage(selector, body) { return this.view.evaluate(`(() => { ${FIND} const el = find(${JSON.stringify(selector)}); ${body} })()`); }
  async until(what, ask, timeout = 5000) { for (const end = Date.now() + timeout; ; await wait(50)) { const got = await ask(); if (got) return got; if (Date.now() > end) throw new Error(`waited ${timeout} ms for ${what}`); } }
  waitForText(text, { timeout } = {}) { return this.until(`"${text}"`, () => this.evaluate(`document.body.innerText.includes(${JSON.stringify(text)})`), timeout); }
  waitForSelector(selector, { timeout } = {}) { return this.until(selector, () => this.inPage(selector, "return el !== null;"), timeout); }
  count(selector) { return this.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`); }
  text(selector = "body") { return this.inPage(selector, "return el && el.innerText;"); }
  value(selector) { return this.inPage(selector, "return el && el.value;"); }
  /** Pressed as a hand presses: the mouse goes down and up at its place, once nothing lies over it, it stands still and the chat has come to rest beside the work (while it glides it takes no press). Never `el.click()`: that presses what no person can. */
  async click(selector, { button = "left" } = {}) {
    const [x, y] = await this.place(selector);
    await this.view.click(x, y, { button });
  }
  /** The same where the thing may be absent. */
  async clickIfThere(selector) { if (await this.inPage(selector, "return !!el && el.getClientRects().length > 0;")) await this.click(selector); }
  /** Where a hand would press it. */
  async place(selector) {
    const place = () => this.inPage(selector, `if (!el) return null; el.scrollIntoView({ block: "nearest" }); const r = el.getClientRects()[0]; if (!r) return null; const x = r.left + r.width / 2, y = r.top + r.height / 2; const top = document.elementFromPoint(x, y); const field = (l) => l && l.matches("label") && l.control; if (document.documentElement.matches("[data-passage=talk-work], [data-passage=work-talk]")) return null; return top && (el.contains(top) || field(top.closest("label")) === el || field(el) === top) ? [x, y] : null;`);
    // As a hand does: pressed once it stands still, not where it was while it still came.
    let before = null;
    const began = Date.now();
    const at = await this.until(`${selector} to be pressed`, async () => { const now = await place(), still = now && before && Math.hypot(now[0] - before[0], now[1] - before[1]) < 1; before = now; return still ? now : null; }).catch(async (e) => {
      const why = await this.inPage(selector, `if (!el) return "it is not there"; const r = el.getClientRects()[0]; if (!r) return "it has no place"; const x = r.left + r.width / 2, y = r.top + r.height / 2, t = document.elementFromPoint(x, y); return "at " + Math.round(x) + "," + Math.round(y) + " of " + innerWidth + "x" + innerHeight + " stands " + (t ? t.outerHTML.slice(0, 160) : "nothing") + ", passage " + document.documentElement.dataset.passage;`).catch(() => "the page does not answer");
      throw new Error(`${e.message ?? e}: ${why}`); });
    // Told, so that nothing moves under a finger for long without anybody knowing.
    if (Date.now() - began > 500) console.log(`      waited ${Date.now() - began} ms to press ${selector} (${this.name})`);
    return at;
  }
  /** Once it stands still for two looks in a row: what is measured on its way is no place. */
  async still(selector) {
    let before = null;
    await this.until(`${selector} to stand still`, async () => { const now = JSON.stringify(await this.inPage(selector, "const r = el?.getBoundingClientRect(); return r && [r.left, r.top, r.width, r.height];")); const same = now !== "null" && now === before; before = now; if (!same) await wait(120); return same || null; });
  }
  async focus(selector) { await this.waitForSelector(selector); await this.inPage(selector, "el.focus();"); }
  async fill(selector, text) {
    await this.focus(selector);
    if (!(await this.inPage(selector, "el.select(); return document.activeElement === el;"))) throw new Error(`nobody can write in ${selector} now: the keyboard does not go there`);
    if (text) await this.view.type(text); else await this.view.press("Backspace");
  }
  async press(key, { selector } = {}) {
    if (selector) await this.focus(selector);
    if (!MAC) key = key.replace(/^Alt\+(Shift\+)?Tab$/, "$1Tab"); // only WebKit on a Mac goes through every button with the option key
    const modifiers = key.split("+");
    const name = modifiers.pop();
    const code = MAC ? undefined : { F5: 116, PageUp: 33, PageDown: 34 }[name]; // Chromium's driver knows no name for these
    if (code) for (const type of ["rawKeyDown", "keyUp"]) await this.view.cdp("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: code, modifiers: modifiers.reduce((n, m) => n | ({ Alt: 1, Control: 2, Meta: 4, Shift: 8 }[m] ?? 0), 0) });
    else await this.view.press(KEYS[name] ?? name, { modifiers });
    await this.evaluate("1"); // the key has been handled once the page answers
  }
  async screenshot({ path }) { await Bun.write(path, await this.view.screenshot()); }
  async close() { this.view.close(); }
}
export const browser = {
  /** `before`: a script that runs before the page's own. The same page then comes from a door of its own with the script in its head; everything else still comes from Vite. */
  async open({ name = "", url, viewport, before, /** The very first start of the program on this computer. */ first = false }) {
    const view = new Bun.WebView({ ...viewport, ...(MAC ? {} : { backend: { type: "chrome", argv: ["--no-sandbox", "--disable-gpu", "--disable-3d-apis"] } }) });
    if (before) {
    const at = new URL(url), page = await (await fetch(url, { headers: { accept: "text/html" } })).text();
    const door = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(page.replace("<head>", () => `<head><base href="${at.origin}/"><script>${before}</script>`), { headers: { "content-type": "text/html" } }) });
    await view.navigate(`http://127.0.0.1:${door.port}/${at.search}`);
    const tab = new Tab(view, name), close = tab.close.bind(tab); tab.close = async () => { await close(); await door.stop(true); }; return tab;
    }
    await view.navigate(url);
    // Every check begins as a window that was opened before (no long opening) in which nobody changed anything.
    await view.evaluate(`(() => { localStorage.clear(); ${first ? "" : 'localStorage.setItem("lios.opened", "1");'} return 1; })()`);
    await view.navigate(url);
    const tab = new Tab(view, name);
    await tab.waitForSelector("[data-testid=list-button], [data-kit]", { timeout: 15000 }).catch(() => {});
    return tab;
  },
};
