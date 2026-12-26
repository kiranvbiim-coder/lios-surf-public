// The list behind `@` by key presses (src/mentions.ts): files at once and first, then the browser, the tool servers that are on and the other computers;
// one of them chosen, its words in the box; and the files alone where the rest cannot be read. In the browser copy (`npm run check:window at`).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]";

export async function atList(browser, { port = 1420, width = 1300, height = 800, theme = "light", shots } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `at-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const lines = async () => JSON.parse(await page(`JSON.stringify([...document.querySelectorAll(".composer [role=option] code")].map((c) => c.textContent))`));
  const title = () => page(`document.querySelector(".composer [role=listbox]")?.getAttribute("aria-label") ?? ""`);
  const type = async (text) => { await tab.fill(BOX, ""); await wait(100); await tab.view.type(text); };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); 1`);
    await tab.click("button.new-chat"); await wait(900);
    const row = (name, enabled) => ({ name, scope: "user", kind: "program", detail: "run", enabled });
    await page(`Object.assign(window.__mock.handlers, { mcp_servers: () => ${JSON.stringify([row("mail", true), row("old", false)])}, ssh_hosts: () => new Promise((r) => setTimeout(() => r(["build-box"]), 2000)) }); 1`);

    await tab.focus?.(BOX); await type("see @"); await wait(700);
    const early = await lines();
    check(early.length === 3 && early.every((l) => l.startsWith("@")), `the files wait for the rest: ${early}`);
    check((await title()) === "Files", `the title while there are only files: ${await title()}`);
    await wait(2000);
    const all = await lines();
    check(all.join() === [...early, "Browser", "mail", "build-box"].join(), `the files first, then the others: ${all}`);
    check((await title()) === "Files and more", `the title: ${await title()}`);
    if (shots) await tab.screenshot({ path: `${shots}/at-1-all-${width}-${theme}.png` });

    for (let i = 0; i < 4; i++) { await tab.press("ArrowDown", { selector: BOX }); await wait(60); }
    await tab.press("Enter", { selector: BOX }); await wait(200);
    check((await tab.value(BOX)) === "see the mail tools ", `four times down and Enter: ${await tab.value(BOX)}`);
    await type("on @build"); await wait(2700); await tab.press("Enter", { selector: BOX }); await wait(200);
    check((await tab.value(BOX)) === "on ssh://build-box/", `another computer: ${await tab.value(BOX)}`);
    await type("with @brow"); await wait(2700); await tab.press("Enter", { selector: BOX }); await wait(200);
    check((await tab.value(BOX)) === "with help://eval/browser ", `the browser: ${await tab.value(BOX)}`);

    await page(`Object.assign(window.__mock.handlers, { mcp_servers: () => { throw "no"; }, ssh_hosts: () => { throw "no"; } }); 1`);
    await type("see @rep"); await wait(700);
    check((await lines()).join() === "@report.txt", `the rest cannot be read: ${await lines()}`);
  } finally { await tab.close?.(); }
  return wrong;
}
