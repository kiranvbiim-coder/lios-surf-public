// The scene is only decoration: with it, without it, with less motion and with a broken drawing context the same chat stands there, line for line, and the same buttons work.
// And typing keeps its pace while the camera flies. `scene(browser, { port })` returns what was wrong, [] when all held.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]";
/** A window without a screen never has the keyboard, and the scene stands still in such a window: here it is told that it has it. And its pictures are counted. */
const AWAKE = `document.hasFocus = () => true; window.__pictures = 0; { const own = WebGL2RenderingContext.prototype.drawElements; WebGL2RenderingContext.prototype.drawElements = function (...a) { window.__pictures++; return own.apply(this, a); }; } `;
const WAYS = {
  "as it is": "1",
  "scene off": `document.documentElement.setAttribute("data-motion", "off"); 1`,
  calm: `document.documentElement.setAttribute("data-motion", "calm"); 1`,
  "less motion": `{ const real = window.matchMedia.bind(window); window.matchMedia = (q) => q.includes("prefers-reduced-motion: reduce") ? Object.assign(new EventTarget(), { matches: true, media: q, addListener() {}, removeListener() {} }) : q.includes("prefers-reduced-motion: no-preference") ? Object.assign(new EventTarget(), { matches: false, media: q, addListener() {}, removeListener() {} }) : real(q); } 1`,
  "no WebGL": `{ const real = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /webgl/.test(kind) ? null : real.call(this, kind, ...rest); }; } 1`,
  "WebGL breaks": "1",
};
/** Everything of the chat that can be read or pressed: words, and each control with its name and whether it can be used. Times that run are left out. */
const ALL = `(() => { const rail = document.querySelector("[aria-label=Chat]"); const words = rail.innerText.replace(/\\d+:\\d\\d|\\d+(\\.\\d+)?\\s?(ms|s)\\b/g, "·").split("\\n").map((l) => l.trim()).filter(Boolean); const parts = [...rail.querySelectorAll("button, a, textarea, input, select, summary, [role=button], [role=menuitem]")].filter((e) => e.getClientRects().length).map((e) => (e.getAttribute("aria-label") || e.textContent.trim()).replace(/\\d+/g, "·") + (e.disabled ? " (off)" : "")); return JSON.stringify({ words, parts }); })()`;

const start = (id, name, args) => ({ kind: "toolStart", id, name, intent: null, view: { args } }), end = (id, name, text, isError = false) => ({ kind: "toolEnd", id, name, isError, view: { result: { content: [{ type: "text", text }], isError } } });
async function work(tab) {
  const emit = async (...all) => { for (const m of all) await tab.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(150); };
  await emit({ kind: "agentStart" }, { kind: "thinkingDelta", messageId: "m1", text: "Three fact sheets, one spreadsheet." }, { kind: "assistantDelta", messageId: "m1", text: "I read the fact sheets first." });
  await emit(start("a", "read", { path: "short.pdf" }), start("b", "read", { path: "corporate.pdf" }), start("c", "bash", { command: "ls -la" }));
  await emit(end("a", "read", "1:Short Government"), end("b", "read", "no such file", true), end("c", "bash", "total 3\\nshort.pdf"));
  const answer = "## Three bond funds\n\nCorporate Select pays the most, but **it is not free**.\n\n| Fund | Yield |\n|---|---|\n| Short Government | 6.42% |\n| Corporate Select | 7.61% |\n\n- It costs more\n- Its worst year was -4.2%\n\nAsk whether anyone expects rates to fall within the year. That is the last line.";
  for (let i = 0; i < answer.length; i += 24) await emit({ kind: "assistantDelta", messageId: "m2", text: answer.slice(i, i + 24) });
  await emit({ kind: "agentEnd" }, { kind: "sessionSettled" }, { kind: "promptResult", id: null, status: "completed", settled: true, error: null });
}

export async function scene(browser, { port = 1420, shots } = {}) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  let first = null;
  for (const [way, before] of Object.entries(WAYS)) {
    const tab = await browser.open({ name: "scene", url: `http://127.0.0.1:${port}/?mock`, viewport: { width: 1440, height: 900 }, before: AWAKE + before });
    try {
      await tab.waitForSelector(BOX, { timeout: 15000 }); await wait(700);
      await tab.fill(BOX, "Compare the three bond funds and write one page"); await wait(150);
      const typed = await tab.value(BOX); check(typed === "Compare the three bond funds and write one page", `${way}: typed letters are missing: ${typed}`);
      await tab.press("Enter", { selector: BOX }); await wait(350);
      if (way === "WebGL breaks") await tab.evaluate(`document.querySelector(".scene canvas")?.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext(); 1`);
      await tab.fill(BOX, "and one more thing"); check(await tab.value(BOX) === "and one more thing", `${way}: the box cannot be typed in while the first message runs`); await tab.fill(BOX, "");
      // A whole piece of work, as the engine tells it: thinking, steps that end and one that fails, helpers, a question, the answer with a table.
      await work(tab);
      await tab.until(`${way}: the answer to end`, () => tab.evaluate(`!document.querySelector("[aria-label^=Stop], button.stop") || null`), 25000).catch((e) => wrong.push(`${way}: ${e.message}`));
      await wait(1500);
      const now = JSON.parse(await tab.evaluate(ALL)); first ??= now;
      for (const kind of ["words", "parts"]) { const gone = first[kind].filter((x) => !now[kind].includes(x)), more = now[kind].filter((x) => !first[kind].includes(x)); check(!gone.length && !more.length, `${way}, ${kind}: missing ${JSON.stringify(gone.slice(0, 6))}, other ${JSON.stringify(more.slice(0, 6))}`); }
      for (const line of ["I read the fact sheets first.", "Corporate Select pays the most, but it is not free.", "7.61%", "It costs more", "That is the last line."]) check(now.words.join(" ").includes(line), `${way}: this line of the answer is not in the chat: ${line}`);
      // A browser without WebGL 2 of its own (Chrome without a graphics card, as on GitHub's Linux) has the still picture in every way, as a person's old computer has.
      const draws = await tab.evaluate(`!!document.createElement("canvas").getContext("webgl2")`); if (!draws && !/WebGL/.test(way)) console.log(`  ${way}: NOT PROVEN here: this browser has no WebGL 2, so only the still picture is seen`);
      const drawn = await tab.evaluate(`JSON.stringify({ still: !!document.querySelector(".scene img"), canvas: !!document.querySelector(".scene canvas") })`);
      check(drawn === (/WebGL/.test(way) || !draws ? '{"still":true,"canvas":false}' : '{"still":false,"canvas":true}'), `${way}: the scene shows ${drawn}`);
      if (shots) await tab.screenshot({ path: `${shots}/scene-${way.replace(/ /g, "-")}.png` });
      console.log(`  ${way}: ${now.words.length} lines, ${now.parts.length} controls`);
    } finally { await tab.close(); }
  }
  // From the key to the letter on the screen, while the camera flies: the time until the picture after the key has been made.
  const tab = await browser.open({ name: "scene", url: `http://127.0.0.1:${port}/?mock`, viewport: { width: 1440, height: 900 }, before: AWAKE });
  try {
    await tab.waitForSelector(BOX, { timeout: 15000 }); await wait(1500);
    await tab.evaluate(`{ window.__keys = []; let down = 0; addEventListener("keydown", (e) => { down = e.timeStamp; }, true); addEventListener("input", (e) => { const t = down || e.timeStamp; requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => __keys.push(performance.now() - t); c.port2.postMessage(0); }); }, true); } 1`);
    const measure = async (what, most, flies) => {
      await tab.evaluate("__keys.length = 0; __pictures = 0; 1"); const text = "the flight must not cost a key"; await tab.focus(BOX);
      for (const letter of text) { await tab.view.press(letter === " " ? "Space" : letter); await wait(60); } // about as fast as the fastest hands
      await wait(200); const took = JSON.parse(await tab.evaluate("JSON.stringify(__keys)")).sort((a, b) => a - b), value = await tab.value(BOX);
      check(value.endsWith(text), `${what}: keys lost: ${JSON.stringify(value)}`); check(took.length >= text.length, `${what}: ${took.length} of ${text.length} letters were timed`);
      const p95 = took[Math.floor(took.length * .95)]; console.log(`  ${what}: key to letter, middle ${took[took.length >> 1]?.toFixed(0)} ms, 95 of 100 under ${p95?.toFixed(0)} ms, worst ${took.at(-1)?.toFixed(0)} ms (${took.length} keys)`);
      const pictures = await tab.evaluate("__pictures"); console.log(`    the scene drew ${pictures} pictures meanwhile`); const draws = await tab.evaluate(`!!document.createElement("canvas").getContext("webgl2")`);
      if (flies && !draws) { console.log(`    ${what}: NOT PROVEN here: without WebGL 2 there is no flight that could cost a key`); return; }
      if (flies) check(pictures > 60, `${what}: the camera did not fly (${pictures} pictures)`);
      if (most) check(p95 < most, `${what}: ${p95.toFixed(0)} ms from key to letter`);
    };
    await measure("at rest", 32); await tab.fill(BOX, "Compare the three bond funds"); await tab.press("Enter", { selector: BOX }); await wait(60); await measure("in the flight", 32, true);
    await wait(18000); await tab.evaluate("__pictures = 0; 1"); await wait(5000); const drew = await tab.evaluate("__pictures"); console.log(`  5 seconds later at rest: ${drew} pictures`); check(drew === 0, `the scene draws ${drew} pictures in 5 s while nothing happens`);
  } finally { await tab.close(); }
  return wrong;
}
