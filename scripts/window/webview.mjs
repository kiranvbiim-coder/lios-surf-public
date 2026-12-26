// The page in the system's own WebKit, without anything on screen (Bun's WebView), as a person uses it: found by its words, pressed where it stands, typed with real keys. The one way to press
// for every check of the window: a script's `.click()` reaches what lies under something else, and draws in another order than a real press (both have hidden faults).
//   const server = await serve(folder, port), page = await open(port, { width, height }); await page.mouse("text/Copy"); await page.key("text/Copy"); await page.press("Meta+b"); await page.type(css, words);
// On Linux it is Chromium (BUN_CHROME_PATH), the second proof; how things look is decided by WebKit.
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** In the page: the element a selector names (CSS, or `text/words` for the innermost shown element that can be pressed and says exactly or begins with these words). */
const FIND = `const shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden"; const find = (s) => { if (!s.startsWith("text/")) return [...document.querySelectorAll(s)].filter(shown).at(-1) ?? null; const words = s.slice(5), said = (e) => e.textContent.replace(/^[☑☐◉○]/, "").trim(), name = (e) => e.getAttribute("aria-label") || said(e); const all = [...document.querySelectorAll("button, a, summary, [role=button]")].filter(shown); return all.filter((e) => said(e) === words || name(e) === words).at(-1) ?? all.filter((e) => said(e).startsWith(words)).at(-1) ?? null; };`;
/** By name these would only edit the text in WebKit; by the character the system uses for them the page gets a real key. */
const MAC = process.platform === "darwin", KEYS = MAC ? { Enter: "\r", Tab: "\t", Backspace: "\u007f", ArrowUp: "\uF700", ArrowDown: "\uF701", ArrowLeft: "\uF702", ArrowRight: "\uF703", Home: "\uF729", End: "\uF72B", Space: " " } : {};

export class Page {
  constructor(view) { this.view = view; }
  evaluate(script) { return this.view.evaluate(`(0, eval)(${JSON.stringify(script)})`); }
  at(selector, body) { return this.view.evaluate(`(() => { ${FIND} const el = find(${JSON.stringify(selector)}); ${body} })()`); }
  async until(what, ask, timeout = 1500) { for (const end = Date.now() + timeout; ; await wait(40)) { const got = await ask(); if (got) return got; if (Date.now() > end) throw new Error(`${what} is not there`); } }
  /** Pressed with the mouse where it stands; what lies under something else cannot be pressed. */
  async mouse(selector, within) {
    let over = "";
    const [x, y] = await this.until(selector, async () => { const at = await this.at(selector, `if (!el || el.disabled) return null; el.scrollIntoView({ block: "nearest" }); const r = el.getClientRects()[0], x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y); return top && (el.contains(top) || top.contains(el)) ? [x, y] : "under " + (top ? top.tagName.toLowerCase() + "." + top.className : "the edge of the window");`); if (typeof at !== "string") return at; over = at; return null; }, within).catch((e) => { throw new Error(over ? `${selector} lies ${over}` : e.message); });
    await this.view.click(x, y);
  }
  /** Reached with the keyboard and pressed with Enter. */
  async key(selector) {
    if (!(await this.until(selector, () => this.at(selector, `if (!el || el.disabled) return null; el.focus(); return document.activeElement === el;`)))) throw new Error(`${selector} takes no keyboard`);
    await this.press("Enter");
  }
  async press(key) { const all = key.split("+"), name = all.pop(); await this.view.press(KEYS[name] ?? name, { modifiers: all }); await this.evaluate("1"); }
  async type(selector, text) { await this.until(selector, () => this.at(selector, "if (!el) return null; el.focus(); el.select?.(); return true;")); await this.view.type(text); }
  async screenshot(path) { await Bun.write(path, await this.view.screenshot()); }
  close() { this.view.close(); }
}

/** The page of a checkout in a browser: `root` is served by its own Vite; `stop()` ends it. */
export async function serve(root, port) {
  const server = Bun.spawn(["node_modules/.bin/vite", "--port", String(port), "--strictPort", "--host", "127.0.0.1"], { cwd: root, stdout: "ignore", stderr: "ignore" });
  for (const end = Date.now() + 30000; Date.now() < end && server.exitCode === null; await wait(150)) if (await fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok, () => false)) return { stop: () => server.kill() };
  server.kill(); throw new Error(`${root} was not served on port ${port}`);
}
export async function open(port, { width = 1300, height = 850, path = "/?mock", kept = {} } = {}) {
  const view = new Bun.WebView({ width, height, ...(MAC ? {} : { backend: { type: "chrome", argv: ["--no-sandbox", "--disable-gpu", "--disable-3d-apis"] } }) }), url = `http://127.0.0.1:${port}${path}`;
  await view.navigate(url); await view.evaluate(`localStorage.clear(), localStorage.setItem("lios.opened", "1"), Object.entries(${JSON.stringify(kept)}).forEach(([k, v]) => localStorage.setItem(k, v)), 1`); await view.navigate(url);
  const page = new Page(view);
  await page.until("the message box", () => page.evaluate(`!!document.querySelector("textarea[aria-label=Message]")`), 20000);
  return page;
}
