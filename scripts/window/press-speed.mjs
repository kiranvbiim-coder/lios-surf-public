// How long a press keeps the person waiting: from Enter, from Yes and from the coming of a question until the next picture is drawn. Run by run-checks.mjs (`pressspeed`).
import { open, wait } from "./webview.mjs";

const BOX = "textarea[aria-label=Message]", TIMES = 12;
/** One picture is 16.7 ms; what a hand feels as at once is under 100 ms. Half of that is ours, the rest belongs to a busy computer. */
const MOST = 50;

export async function pressSpeed(browser, { port, width, height }) {
  const page = await open(port, { width, height }), wrong = [];
  try {
    await page.evaluate(`{ window.__took = { Enter: [], Yes: [], question: [] }; const h = window.__mock.handlers; h.send_prompt = () => new Promise(() => {}); h.answer_dialog = () => null;
      window.__until = (what, from) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => window.__took[what].push(performance.now() - from); c.port2.postMessage(0); });
      addEventListener("keydown", (e) => { if (e.key === "Enter") window.__until("Enter", e.timeStamp); }, true);
      addEventListener("click", (e) => { if (e.target.closest?.(".dialog")) window.__until("Yes", e.timeStamp); }, true); } 1`);
    await page.mouse("text/New chat"); await wait(1200);
    for (let i = 0; i < TIMES; i++) {
      await page.type(BOX, `Change the file, please, number ${i}`); await page.press("Enter"); await wait(i ? 250 : 1500);
      const ask = { kind: "dialog", id: `q${i}`, dialog: { type: "approval", tool: "write", detail: `Allow tool: write\nPath: a${i}.txt`, options: ["Approve", "Approve write for this session", "Deny"], toolCallId: null } };
      await page.evaluate(`window.__mock.emit({ kind: "agentStart" }); 1`); await wait(150);
      await page.evaluate(`{ const from = performance.now(); window.__mock.emit(${JSON.stringify(ask)}); window.__until("question", from); } 1`); await wait(700);
      await page.mouse("text/Approve"); await wait(300);
      await page.evaluate(`window.__mock.emit({ kind: "messageDelta", text: "It is done." }); window.__mock.emit({ kind: "agentEnd" }); 1`); await wait(200);
    }
    const took = JSON.parse(await page.evaluate("JSON.stringify(window.__took)"));
    for (const [what, all] of Object.entries(took)) {
      const s = all.sort((a, b) => a - b), middle = s[s.length >> 1], worst = s.at(-1);
      console.log(`      ${what}, ${width}: middle ${middle?.toFixed(0)} ms, worst ${worst?.toFixed(0)} ms (${s.length})`);
      if (s.length < TIMES) wrong.push(`${what}: only ${s.length} of ${TIMES} were seen`);
      else if (middle > MOST) wrong.push(`${what}: ${middle.toFixed(0)} ms in the middle, ${MOST} is the most`);
    }
  } catch (e) { wrong.push(String(e)); } finally { page.close(); }
  return wrong;
}

/** While the computer saves its battery the window is calm; afterwards it moves again; who chose no movement at all keeps that. */
export async function battery(browser, { port, width, height }) {
  const page = await open(port, { width, height }), wrong = [];
  const now = async (on) => { await page.evaluate(`window.__mock.handlers.saves_battery = () => ${on}; dispatchEvent(new Event("focus")); 1`); await wait(200); return page.evaluate("document.documentElement.getAttribute('data-motion')"); };
  const is = async (on, want, what) => { const got = await now(on); if (got !== want) wrong.push(`${what}: ${got}, not ${want}`); };
  try {
    await page.until("New chat", () => page.evaluate("document.body.innerText.includes('New chat')"), 15000);
    await is(false, null, "at first"); await is(true, "calm", "while it saves"); await is(false, null, "afterwards");
    await page.evaluate("localStorage.setItem('lios-motion', 'off'); 1"); await is(true, "off", "no movement was chosen");
  } catch (e) { wrong.push(String(e)); } finally { await page.evaluate("localStorage.removeItem('lios-motion'); 1").catch(() => {}); page.close(); }
  return wrong;
}
