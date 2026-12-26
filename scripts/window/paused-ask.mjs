// One look at A7 in the smallest window: a question while the AI is paused and a command still runs. Where do its answers stand, and what lies on them?
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export async function pausedAsk(browser, { port, width, height, shots }) {
  const wrong = [], BOX = "textarea[aria-label=Message]", tab = await browser.open({ name: `paused-ask-${width}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const page = (e) => tab.evaluate(e), emit = (m) => page(`window.__mock.emit(${JSON.stringify(m)}); 1`);
  const look = () => page(`JSON.stringify({ card: (() => { const r = document.querySelector(".cut-off")?.getBoundingClientRect(); return r && [r.top, r.bottom].map(Math.round); })(), buttons: [...document.querySelectorAll(".cut-off button")].map((b) => { const r = b.getBoundingClientRect(), o = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [b.textContent, Math.round(r.top), Math.round(r.bottom), o === b ? "free" : (o?.className || o?.tagName || "outside")]; }), high: innerHeight, said: window.__mock.calls.filter((c) => c.cmd === "answer_dialog").map((c) => c.args.id) })`);
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 }); await page(`window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
    await tab.click("text/New chat"); await wait(900); await tab.fill(BOX, "Send the offer"); await tab.press("Enter", { selector: BOX }); await wait(400); await emit({ kind: "agentStart" });
    await emit({ kind: "assistantDelta", messageId: "m1", text: Array.from({ length: 40 }, (_, i) => `Line ${i} of the answer.`).join("\n\n") }); await wait(1500);
    for (const [name, commands, paused] of [["alone", 0, false], ["a command", 1, false], ["paused", 0, true], ["a command and paused", 1, true]]) {
      await emit({ kind: "running", commands: commands ? [{ id: "c0", command: "sleep 100" }] : [] }); await page(`window.__mock.flags.paused = ${paused}; window.dispatchEvent(new Event("lios-control-changed")); 1`); await wait(1200);
      await emit({ kind: "dialog", id: name, dialog: { type: "select", kind: "cut_off", title: "LiOS-Surf asks, not the AI: a step like this was cut off when the program ended. It may already have done its work.\n\nRun it again?", parts: { cutOff: ["bash: python3 send_offer.py --to priya@example.com"] }, options: ["Yes, run it again", "No, leave it"], initialIndex: 1 } });
      for (const ms of [750, 700, 1500]) { await wait(ms); console.log(`      ${name}: ${await look()}`); }
      const covered = JSON.parse(await look()).buttons.filter((b) => b[3] !== "free"); if (covered.length) wrong.push(`${name}: out of sight or covered: ${covered.map((b) => b[0]).join(", ")}`);
      if (!(await page(`(() => { const q = [...document.querySelectorAll(".cut-sentence")].at(-1).getBoundingClientRect(), e = document.elementFromPoint(q.left + 20, q.top + q.height / 2); return !!e?.closest(".cut-sentence"); })()`))) wrong.push(`${name}: the question itself is out of sight`);
      if (shots) await tab.screenshot({ path: `${shots}/paused-ask-${name.replaceAll(" ", "-")}-${width}.png` });
      const at = JSON.parse(await page(`(() => { const b = [...document.querySelectorAll(".cut-off button")].find((b) => b.textContent === "No, leave it"), r = b.getBoundingClientRect(); return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2]); })()`));
      await tab.view.click(...at); await wait(400); if (!JSON.parse(await look()).said.includes(name)) { wrong.push(`${name}: No cannot be pressed`); await page(`[...document.querySelectorAll(".cut-off button")].at(-1)?.click(); 1`); await wait(400); }
    }
  } finally { await tab.close?.(); }
  return wrong;
}
