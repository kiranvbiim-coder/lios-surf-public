// Two cases on a long thought, in the window with made-up events: a person who scrolled up stays where they are while the thought grows; one more piece at
// 20,000 words is drawn in under 100 ms. usage: bun scripts/window/think-long.mjs
import { open, serve, wait } from "./webview.mjs";
const server = await serve(new URL("../..", import.meta.url).pathname, 5332);
let failed = 0;
try {
  const page = await open(5332, { width: 1100, height: 780 });
  await page.evaluate(`window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1`);
  await page.type("textarea[aria-label=Message]", "Go on."); await page.press("Enter"); await wait(150);
  const words = (n) => Array.from({ length: n }, (_, i) => (i % 120 === 119 ? "there.\n\n" : i % 40 === 0 ? "**Note** this " : "word "  )).join("");
  const emit = (text) => page.evaluate(`window.__mock.emit(${JSON.stringify({ kind: "thinkingDelta", text })}); 1`);
  const frame = () => page.evaluate(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`);
  const where = () => page.evaluate(`(() => { const b = document.querySelector('.chat-open:not([hidden]) .scroll') || document.querySelector('.scroll'); return { top: Math.round(b.scrollTop), below: Math.round(b.scrollHeight - b.scrollTop - b.clientHeight) }; })()`);
  await page.evaluate(`window.__mock.emit({ kind: "agentStart" }); 1`);
  await emit(words(1500)); await frame(); await wait(300);
  console.log("following:", JSON.stringify(await where()));
  // The person scrolls up with the wheel, over the chat.
  await page.evaluate(`(() => { const b = document.querySelector('.chat-open:not([hidden]) .scroll') || document.querySelector('.scroll'); b.dispatchEvent(new WheelEvent('wheel', { deltaY: -600, bubbles: true })); b.scrollTop -= 600; })(); 1`); await wait(300);
  const up = await where();
  for (let i = 0; i < 10; i++) { await emit(words(150)); await frame(); }
  await wait(300);
  const after = await where();
  console.log("scrolled up:", JSON.stringify(up), "after 1,500 more words:", JSON.stringify(after), up.top === after.top ? "STAYED" : "MOVED");
  if (up.top !== after.top || up.below < 100) failed = 1;
  for (const total of [5000, 20000]) {
    const have = await page.evaluate(`document.querySelector('[data-testid=thinking-text]').innerText.split(/\\s+/).length`);
    await emit(words(total - have)); await frame(); await wait(500);
    const times = [];
    for (let i = 0; i < 8; i++) times.push(await page.evaluate(`new Promise((r) => { const at = performance.now(); window.__mock.emit({ kind: "thinkingDelta", text: "one more word " }); requestAnimationFrame(() => setTimeout(() => r(Math.round(performance.now() - at)), 0)); })`));
    times.sort((a, b) => a - b);
    console.log(`at ${total} words, one more piece to a drawn frame: median ${times[4]} ms, worst ${times.at(-1)} ms`);
    if (times[4] > 100) failed = 1;
  }
  page.close();
} finally { server.kill?.(); server.stop?.(); }
process.exit(failed);
