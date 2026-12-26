// The round Stop is pressed with a real mouse while the chat glides beside the work and back. A press that lands on it stops the AI (or the command), with the first press, and once.
// By somebody who did not write the passage. `hit`: what lay under the mouse when it went down, noted before the window's own listeners.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]", ROUND = ".rail .composer .send-round.stop", CALLS = /^(abort_prompt|abort_and_restore_queue|abort_and_deliver_queue|abort_command)$/;
const NOTE = `window.__hits = []; window.addEventListener("pointerdown", (e) => window.__hits.push([!!e.target.closest?.(".send-round.stop, [data-testid=shell-block] button"), document.documentElement.dataset.passage ?? ""]), true);`;

export async function stopGlide(browser, { port, width, height }) {
  const wrong = []; let landed = 0, onTheWay = 0;
  for (const what of ["the round Stop", "Stop of a command"]) for (const way of ["the work opens", "the work closes"]) for (const ms of what === "the round Stop" ? [0, 100, 300, 700, 1200, 1600] : [0, 100, 300]) {
    const command = what !== "the round Stop", STOP = command ? "[data-testid=shell-block] button" : ROUND, at = `${width}, ${what}, ${way}, ${ms} ms`, tab = await browser.open({ name: "stop-glide", url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height }, before: `localStorage.setItem("lios.opened", "1"); ${NOTE}` });
    const page = (e) => tab.evaluate(e), told = async () => JSON.parse(await page(`JSON.stringify(window.__mock.calls.map((c) => c.cmd))`)).filter((c) => CALLS.test(c)).length;
    const toggle = () => tab.press(process.platform === "darwin" ? "Meta+Alt+b" : "Control+Alt+b"), open = () => page(`document.querySelector(".stage")?.getClientRects().length > 0 && getComputedStyle(document.querySelector(".stage")).visibility !== "hidden" && !document.querySelector(".stage").inert`);
    try {
      await tab.waitForSelector(".chat-row", { timeout: 15000 }); await page(`window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
      await tab.click("text/New chat"); await wait(900);
      if (command) { await page(`{ const h = window.__mock.handlers, was = h.engine_command; h.engine_command = (a) => (a.name === "bash" ? new Promise(() => {}) : was(a)); h.abort_command = () => null; } 1`); await tab.fill(BOX, "! sleep 100"); await tab.press("Enter", { selector: BOX }); await wait(2600); }
      else {
        await tab.fill(BOX, "a longer job"); await tab.press("Enter", { selector: BOX }); await wait(300);
        await page(`window.__mock.emit({ kind: "agentStart" }); window.__mock.emit({ kind: "assistantDelta", messageId: "m", text: "It begins." }); 1`); await wait(2200);
      }
      if (way === "the work closes") { await toggle(); await wait(2600); }
      const before = await told(), was = await open(); await toggle(); await wait(ms);
      const spot = JSON.parse(await page(`(() => { const r = document.querySelector(${JSON.stringify(STOP)})?.getBoundingClientRect(); return JSON.stringify(r ? [r.left + r.width / 2, r.top + r.height / 2] : null); })()`));
      if (!spot) { wrong.push(`${at}: there is no Stop`); continue; }
      await tab.view.click(...spot); await wait(1900);
      const [hit, passage] = JSON.parse(await page(`JSON.stringify(window.__hits.at(-1) ?? [])`)), n = (await told()) - before;
      if (passage) onTheWay++;
      if (hit) { landed++; if (n !== 1) wrong.push(`${at}: a press on Stop${passage ? ` during ${passage}` : ""} told the host ${n} times`); }
      else if (n) wrong.push(`${at}: a press beside Stop stopped the AI`);
      if (ms === 1600 && (await open()) === was) wrong.push(`${at}: NOT PROVEN, the work side did not ${was ? "close" : "open"}`);
    } catch (e) { wrong.push(`${at}: stopped: ${e}`); } finally { await tab.close(); }
  }
  console.log(`      ${width}: ${landed} of 18 presses landed on Stop, ${onTheWay} while something glided`);
  if (landed < 12 || onTheWay < 6) wrong.push(`${width}: NOT PROVEN, too few presses landed on Stop on the way (${landed}, ${onTheWay})`);
  return wrong;
}
