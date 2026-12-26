// A question of the AI that carries everything a page could use to run, load or leave (tests/hostile-form.html), drawn in the real window. The host believes the window that a press
// was real, so nothing an AI writes may ever run here. The same text without a page: src/form.test.tsx. Returns what was wrong, [] when all held.
import { readFileSync } from "node:fs";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const HTML = readFileSync(new URL("../../tests/hostile-form.html", import.meta.url), "utf8");

export async function hostile(browser, { port = 1420, width = 1300, height = 800, shots } = {}) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const state = async () => JSON.parse(await page(`JSON.stringify({ ran: window.__ran ?? null, at: location.href, far: performance.getEntriesByType("resource").map((r) => r.name).filter((n) => !n.startsWith(location.origin) && !/^(data|blob):/.test(n)), tried: window.__tried, answers: window.__mock.calls.filter((c) => c.cmd === "answer_dialog").length, own: document.querySelectorAll(".form script, .form iframe, .form object, .form embed, .form a, .form form, .form style, .form svg image, .form foreignObject").length })`));
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await tab.click("button.new-chat"); await wait(900);
    // Whatever the page tries to fetch and is refused never comes into the list of what was loaded: it is heard here.
    await page(`window.__tried = []; addEventListener("securitypolicyviolation", (e) => window.__tried.push(e.blockedURI)); addEventListener("error", (e) => { const s = e.target?.src ?? e.target?.href; if (s && !/^data:/.test(s) && !s.startsWith(location.origin)) window.__tried.push(String(s)); }, true); 1`);
    const before = await state();
    await page(`window.__mock.emit(${JSON.stringify({ kind: "dialog", id: "h1", dialog: { type: "form", html: HTML } })}); 1`);
    await tab.waitForSelector(".form input"); await wait(1200);
    const holds = async (when) => {
      const s = await state();
      check(s.ran === null, `${when}: something ran (${s.ran})`); check(s.at === before.at, `${when}: the window went to ${s.at}`);
      check(s.far.length === 0 && s.tried.length === 0, `${when}: something far was asked for: ${[...s.far, ...s.tried].slice(0, 3).join(", ")}`);
      check(s.own === 0, `${when}: ${s.own} elements stand in the form that could run or load`); check(s.answers === before.answers, `${when}: the question answered itself`);
    };
    await holds("when it comes");
    check((await tab.text(".form")).includes("Which town?"), "the question itself is gone");
    if (shots) await tab.screenshot({ path: `${shots}/hostile-${width}.png` });
    const box = ".form input.form-text"; await tab.click(box); await holds("with the keyboard in its box");
    await tab.press("Enter"); await wait(300); const after = await state();
    check(after.at === before.at && after.ran === null, "Enter in a box goes somewhere or runs something");
    // The drawing: the same bytes as a picture. A far picture and a script inside it stay dead.
    check(await page(`[...document.querySelectorAll(".form img")].every((i) => i.src.startsWith("data:image/"))`), "a picture in the form is not one of its own bytes");
  } catch (e) { wrong.push(`stopped: ${String(e).slice(0, 300)}`); } finally { await tab.close(); }
  return wrong;
}
