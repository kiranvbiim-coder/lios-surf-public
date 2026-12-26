// Attacks on "a card is answered only by a press meant for it", in the real page: a script presses, and somebody writes meanwhile (`check:window attacks`).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]";
/** The host's own rule (crates/lios-engine/src/engine.rs, Press::counts), for a card that has stood long enough. */
const counts = (p) => !!p && p.trusted && p.shownForMs >= 600 && p.agoMs < 2000;

export async function cardAttacks(browser, { port = 1420, width = 1300, height = 800 } = {}) {
  const wrong = [];
  const tab = await browser.open({ url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (expression) => tab.evaluate(expression);
  const APPROVE = `[...document.querySelectorAll(".dialog button")].find((b) => b.textContent === "Approve")`;
  // What the page's own code would run for a press, called without one.
  const HANDLER = `(() => { const b = ${APPROVE}; b[Object.keys(b).find((k) => k.startsWith("__reactProps"))].onClick(); })()`;
  const answers = async () => JSON.parse(await page(`JSON.stringify(window.__mock.calls.filter((c) => c.cmd === "answer_dialog").map((c) => c.args))`));
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
    await tab.click("text/New chat"); await wait(900);
    await tab.fill(BOX, "Change the file"); await tab.press("Enter", { selector: BOX }); await wait(300);
    await page(`window.__mock.emit({ kind: "agentStart" }); 1`);
    const attacks = [
      ["a script presses the button", `${APPROVE}.click()`, false],
      ["a script makes a mouse press", `${APPROVE}.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }))`, false],
      ["a script answers while nobody touches anything", HANDLER, false],
      ["a script answers while the person writes in the box", HANDLER, true],
    ];
    for (const [n, [what, script, writes]] of attacks.entries()) {
      await tab.fill(BOX, ""); await wait(2100);
      await page(`window.__mock.emit(${JSON.stringify({ kind: "dialog", id: `attack-${n}`, dialog: { type: "approval", tool: "write", detail: "Allow tool: write\nPath: a.txt", options: ["Approve", "Deny"], toolCallId: null } })}); 1`);
      await wait(700);
      if (writes) await tab.view.type("and ");
      const before = (await answers()).length;
      await page(`${script}; 1`); await wait(150);
      const sent = (await answers()).slice(before);
      if (sent.length !== 1) wrong.push(`${what}: ${sent.length} answers went out, so this proves nothing`);
      else if (counts(sent[0].press)) wrong.push(`${what}: the host takes it for a press on the card (${JSON.stringify(sent[0].press)}; ${sent[0].how})`);
    }
  } finally { await tab.close?.(); }
  return wrong;
}
