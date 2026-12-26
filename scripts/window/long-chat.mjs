// A chat of 500, 3,000 and 12,000 lines stays fast: opened from its file, then written to. Every number is taken in the page itself, by its own clock.
//   opened   from the press on the chat until its last answer is drawn and in sight; `stop` is the longest time the window stood still while it opened, `whole` when nothing was built any more
//   piece    the work of the window for one piece of a streamed answer: the change, the layout and the drawing (not the wait for the next picture)
//   key      from the key to the letter being drawn, with the wait for the next picture; at rest and while an answer is written
//   enter    from Enter to the message being drawn; `yes` from the press on Approve to the card being gone; `asks` the longest time without a picture when a question comes
//   width    every line set anew in another width
//   scroll   the time between two pictures while the chat is scrolled up
// Also runs in WebKit (the Mac); memory and the work at rest are told by Chromium only. `check:window long` judges; `check:window longlook` judges nothing and tells where the time goes.
import { join } from "node:path";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]", CHAT = ".chat-open:not([hidden]) .scroll";

/** The window as it is shipped, only with the stand-in host: the development copy checks and draws everything twice, so its times say nothing about what a person feels. Built once. */
let door = null;
const shipped = () => (door ??= (async () => {
  const root = new URL("../..", import.meta.url).pathname, out = join(root, ".runs/shipped");
  const made = Bun.spawn(["bun", "-e", `await (await import("vite")).build({ mode: "development", logLevel: "error", define: { "import.meta.env.DEV": "true" }, build: { outDir: ${JSON.stringify(out)}, emptyOutDir: true } })`], { cwd: root, env: { ...process.env, NODE_ENV: "production" }, stdout: "ignore", stderr: "inherit" });
  if (await made.exited) throw new Error("the window could not be built");
  return Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (r) => { const path = new URL(r.url).pathname; return new Response(Bun.file(join(out, path === "/" ? "index.html" : path))); } }).port;
})());

/** Runs in the page: the made-up chat, and what measures. Eight lines are one exchange: a question, two steps, a word between, two steps, an answer, and one more question's short answer. */
const PAGE = (size) => `(() => {
  const step = (n, name, args, text) => ({ role: "tool", text: name, toolId: "h" + n, view: { args, result: { content: [{ type: "text", text }], isError: false } } });
  const table = (n) => "Here are the figures of part " + n + ", taken from the sheet as it stands.\\n\\n| Position | Price | Yield | Weight |\\n|---|---:|---:|---:|\\n" + Array.from({ length: 6 }, (_, i) => "| Bond " + (n + i) + " | " + (98 + i / 7).toFixed(2) + " | " + (4 + i / 9).toFixed(2) + " % | " + (10 + i) + " % |").join("\\n") + "\\n\\nThe **longest** one moves the most when rates change.";
  const code = (n) => "This is the small program for part " + n + ":\\n\\n\`\`\`python\\ndef weight_" + n + "(rows):\\n    total = sum(r.value for r in rows)\\n    for r in rows:\\n        print(r.name, round(r.value / total, 4))\\n    return total\\n\`\`\`\\n\\n1. It reads every row once.\\n2. It prints the share of each.\\n\\nSee [the source](https://example.com/" + n + ") for the rest.";
  const line = (n) => { switch (n % 8) {
    case 0: return { role: "user", text: "Question " + n + ": what does this part of the report say, and is it right?" };
    case 1: return step(n, "read", { path: "reports/part-" + n + ".csv" }, "name,value\\na,1\\nb,2\\nc,3");
    case 2: return step(n, "bash", { command: "python3 check.py --part " + n }, "row 14: 1,204 should be 1,240\\n3 rows looked at");
    case 3: return { role: "assistant", text: "Row 14 of part " + n + " looks wrong. I will correct it and look again." };
    case 4: return step(n, "write", { path: "notes/part-" + (n % 400) + ".md", content: "# Part " + n + "\\n\\nCorrected." }, "Wrote 1 file");
    case 5: return { role: "assistant", text: n % 16 === 5 ? table(n) : code(n), took: { elapsedMs: 8200, input: 4100, output: 220, cost: 0.02 } };
    case 6: return { role: "user", text: "Thank you. And question " + n + "?" };
    default: return { role: "assistant", text: "Answer " + n + ": yes, that holds as well. Nothing else in this part changes, and the total stays as it was." };
  } };
  const made = JSON.stringify(Array.from({ length: ${size} }, (_, n) => line(n))), h = __mock.handlers, own = h.start_conversation;
  h.read_chat = () => JSON.parse(made);
  h.start_conversation = async (a) => { const s = await own(a); if (!a.resume) return s; await new Promise((r) => setTimeout(r, 1200)); return { ...s, history: JSON.parse(made) }; };
  h.send_prompt = () => new Promise((r) => { __long.over = () => r({ status: "completed", text: null }); });
  const door = new MessageChannel(); let next = []; door.port1.onmessage = () => { const all = next; next = []; for (const f of all) f(); };
  const tick = () => new Promise((r) => { next.push(r); door.port2.postMessage(0); }), frame = () => new Promise((r) => requestAnimationFrame(r));
  const box = () => document.querySelector(${JSON.stringify(CHAT)}), said = document.getElementsByClassName("assistant");
  const of = (all) => { const s = [...all].sort((a, b) => a - b), at = (p) => +(s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0).toFixed(1); return { mid: at(.5), p95: at(.95), most: at(1), n: s.length }; };
  window.__long = { of,
    /** Listens for the press; tells when the last answer is in sight, the longest time without a picture, and when nothing changed any more. */
    opens() { this.open = null; addEventListener("click", async () => { const from = performance.now(); let last = from, stop = 0, read = 0, changed = 0; const watch = new MutationObserver(() => { changed = performance.now(); }); watch.observe(document.getElementById("root"), { childList: true, subtree: true });
      for (;;) { await frame(); await tick(); const now = performance.now(); stop = Math.max(stop, now - last); last = now;
        if (!read) { const b = box(), a = said[said.length - 1]; if (b && a && b.contains(a) && a.textContent.startsWith("Answer ${size - 1}:")) { const r = a.getBoundingClientRect(), B = b.getBoundingClientRect(); if (r.bottom <= B.bottom + 40 && r.top >= B.top - 1) read = now; } }
        else if (now - changed > 2500 && now - from > 5000) break; if (now - from > 280000) break; }
      watch.disconnect(); this.open = { read: Math.round(read - from), stop: Math.round(stop), whole: Math.round(changed - from) }; }, { capture: true, once: true }); return 1; },
    /** One after the other: the time each piece keeps the window busy. */
    async pieces(events) { const all = []; for (const e of events) { let came; const seen = new Promise((r) => { came = r; }), watch = new MutationObserver(() => came()); watch.observe(box(), { childList: true, subtree: true, characterData: true, attributes: true });
        await frame(); await tick(); const from = performance.now(); __mock.emit(e); await Promise.race([seen, new Promise((r) => setTimeout(r, 2000))]); await tick(); await tick(); const done = performance.now(); watch.disconnect(); const at = await frame(), draws = performance.now(); await tick(); all.push(done - from + performance.now() - draws); } return all; },
    keys: [], hear() { this.keys = []; if (this.deaf) return 1; this.deaf = 1; let from = 0; const down = (e) => { from = Math.min(performance.now(), e.timeStamp || 1e12); }; addEventListener("keydown", down, true); addEventListener("beforeinput", (e) => { if (!from) down(e); }, true);
      addEventListener("input", async () => { const f = from; from = 0; await frame(); await tick(); this.keys.push(performance.now() - f); }, true); return 1; },
    /** From a press (or from now) until what it does is drawn, and the longest time without a picture in the half second after it. */
    moment(kind, done) { this.took = null; const start = async (e) => { if (e && kind === "keydown" && e.key !== "Enter") return; if (kind) removeEventListener(kind, start, true); const from = performance.now(); let drawn = 0, stop = 0, last = from; while (last - from < 600 || (!drawn && last - from < 5000)) { await frame(); await tick(); const now = performance.now(); stop = Math.max(stop, now - last); last = now; if (!drawn && (0, eval)(done)) drawn = now - from; } this.took = [drawn, stop]; }; if (kind) addEventListener(kind, start, true); else start(); return 1; },
    async scroll(frames, by) { const b = box(), all = []; let last = await frame(); for (let i = 0; i < frames; i++) { b.dispatchEvent(new WheelEvent("wheel", { deltaY: -by, bubbles: true })); b.scrollTo({ top: b.scrollTop - by, behavior: "instant" }); const now = await frame(); all.push(now - last); last = now; } return all; },
    /** Every line set anew in another width, and back: what the window needs when the work comes beside the chat. */
    width() { const b = box(), all = []; for (const w of ["70px", "", "90px", "", "110px", ""]) { const from = performance.now(); b.style.paddingRight = w; void b.scrollHeight; all.push(performance.now() - from); } return all; },
    left() { const b = box(); return Math.round(b.scrollHeight - b.scrollTop - b.clientHeight); } };
  return 1; })()`;

/** What is written into the opened chat: thoughts, two steps, and a long answer with a table and a program, in pieces of some words. */
const ANSWER = `The report holds, with one correction. I went through every part of it and compared the figures with the sheets.\n\n## What changed\n\nRow 14 had two digits swapped, and the total below it moved by 36. Nothing else depends on it.\n\n| Part | Before | After |\n|---|---:|---:|\n${Array.from({ length: 8 }, (_, i) => `| Part ${i + 1} | ${1204 + i} | ${1240 + i} |`).join("\n")}\n\n\`\`\`python\nfor row in rows:\n    print(row.name, row.value)\n\`\`\`\n\n- The first list is complete.\n- The second one needs **your** look, because two names are the same.\n\nWhen you agree I write the page for Thursday. `;
const answer = (id, n) => { const words = ANSWER.repeat(4).split(/(?<= )/), each = 5; return Array.from({ length: n }, (_, i) => ({ kind: "assistantDelta", messageId: id, text: words.slice(i * each, i * each + each).join("") || "more words " })); };

/** `look`: where the time of the pieces went, the function itself and with all it calls. */
function busiest(profile) {
  if (!profile) return;
  const nodes = new Map(profile.nodes.map((n) => [n.id, { ...n, self: 0 }])), own = new Map(), whole = new Map(); profile.samples.forEach((id, i) => { nodes.get(id).self += profile.timeDeltas[i] / 1000; });
  const name = (n) => `${n.callFrame.functionName || "(no name)"} ${n.callFrame.url.split("/").at(-1).split("?")[0]}:${n.callFrame.lineNumber + 1}`, add = (map, key, ms) => map.set(key, (map.get(key) ?? 0) + ms);
  const walk = (n, over) => { const key = name(n), first = !over.has(key), next = first ? new Set([...over, key]) : over; let all = n.self; add(own, key, n.self); for (const id of n.children ?? []) all += walk(nodes.get(id), next); if (first) add(whole, key, all); return all; };
  walk(nodes.get(profile.nodes[0].id), new Set());
  for (const [what, map, n] of [["self", own, 18], ["whole", whole, 45]]) console.log(`      ${what}: ${[...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, ms]) => `${Math.round(ms)} ${k}`).join(" | ")}`);
}

export async function longChat(browser, { size = 500, shots, look = false } = {}) {
  const port = await shipped();
  size = Math.ceil(size / 8) * 8; // whole exchanges: the last line is an answer
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `long-${size}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width: 1440, height: 900 } });
  const page = (s) => tab.evaluate(s), ask = async (s) => JSON.parse(await page(`(async () => JSON.stringify(await (${s})))()`)), cdp = async (m) => { try { return await tab.view.cdp(m, {}); } catch { return null; } };
  const metrics = async () => Object.fromEntries((await cdp("Performance.getMetrics"))?.metrics.map((m) => [m.name, m.value]) ?? []);
  try {
    await tab.waitForSelector(BOX, { timeout: 15000 }); await wait(700); await cdp("Performance.enable");
    await page(PAGE(size)); await page("__long.opens()"); await tab.click("text/Fix the report");
    const open = await tab.until("the chat to be open", () => ask("__long.open"), 290000);
    await tab.until("the engine to be ready", () => page(`!document.querySelector(${JSON.stringify(BOX)}).disabled`), 20000);
    check(open.read > 0, "the last answer never came in sight");

    await page("__long.hear()"); await tab.focus(BOX); for (const c of "is this still quick to write in") { await tab.view.press(c === " " ? "Space" : c); await wait(40); }
    await wait(300); const key = await ask("__long.of(__long.keys)");
    const before = await metrics(); await wait(2000); const after = await metrics(), rest = before.TaskDuration === undefined ? null : +((after.TaskDuration - before.TaskDuration) * 50).toFixed(1);

    await tab.press("Enter", { selector: BOX }); await wait(400); await page(`__mock.emit({ kind: "agentStart" }); 1`); await wait(900);
    await ask(`__long.pieces(${JSON.stringify([...Array.from({ length: 10 }, (_, i) => ({ kind: "thinkingDelta", text: `I look at part ${i} of the report. ` })), ...[1, 2].flatMap((n) => [{ kind: "toolStart", id: `n${n}`, name: "read", intent: null, view: { args: { path: `n${n}.csv` } } }, { kind: "toolEnd", id: `n${n}`, name: "read", isError: false, view: { result: { content: [{ type: "text", text: "a,1" }] } } }])])}).then(() => 1)`);
    const piece = await ask(`__long.pieces(${JSON.stringify(answer("a1", 120))}).then(__long.of)`);
    if (look) {
      await cdp("Profiler.enable"); await cdp("Profiler.start"); const m0 = await metrics(); await ask(`__long.pieces(${JSON.stringify(answer("a3", 60))}).then(__long.of)`); const m1 = await metrics(); busiest((await cdp("Profiler.stop"))?.profile);
      if (m1.TaskDuration) console.log(`      each piece while it is looked at: ${["ScriptDuration", "LayoutDuration", "RecalcStyleDuration", "TaskDuration"].map((k) => `${k} ${((m1[k] - m0[k]) / .06).toFixed(1)} ms`).join(", ")}, ${["LayoutCount", "RecalcStyleCount"].map((k) => `${k} ${((m1[k] - m0[k]) / 60).toFixed(1)}`).join(", ")}`);
    }
    const left = await page("__long.left()");
    check(Math.abs(left) < 3, `after the answer: ${left} px away from the newest line`);

    await page(`{ const all = ${JSON.stringify(answer("a2", 200))}; let i = 0; window.__writes = setInterval(() => { if (i < all.length) __mock.emit(all[i++]); }, 50); __long.hear(); } 1`); await tab.focus(BOX);
    for (const c of "and while it writes to me") { await tab.view.press(c === " " ? "Space" : c); await wait(60); }
    await wait(300); const keyBusy = await ask("__long.of(__long.keys)"); await page("clearInterval(__writes), 1"); await wait(300);
    if (shots) await tab.screenshot({ path: `${shots}/long-${size}.png` });

    await cdp("HeapProfiler.collectGarbage"); const m = await metrics();
    const scroll = await ask("__long.scroll(120, 260).then(__long.of)");
    const width = await ask("__long.of(__long.width())");
    // Send, a question that comes, and Yes: five times each.
    const moments = { enter: [], asks: [], yes: [] }, took = () => tab.until("the moment to be over", () => ask("__long.took"), 9000), END = { kind: "promptResult", status: "completed" };
    for (let i = 0; i < 5; i++) {
      await page(`{ __mock.emit(${JSON.stringify(END)}); __long.over(); } 1`); await wait(700); await tab.fill(BOX, `Round ${i} of five`); await wait(200);
      await page(`__long.moment("keydown", ${JSON.stringify(`[...document.querySelectorAll("p.user")].at(-1).textContent.includes("Round ${i}")`)})`); await tab.press("Enter", { selector: BOX }); moments.enter.push((await took())[0]);
      await page(`__mock.emit({ kind: "agentStart" }); __mock.emit({ kind: "toolStart", id: "q${i}", name: "bash", intent: null, view: { args: { command: "ls" } } }); 1`); await wait(1200);
      await page(`__long.moment(null, "document.querySelector('.dialog')"); __mock.emit({ kind: "dialog", id: "d${i}", dialog: { type: "approval", tool: "bash", detail: "Allow tool: bash\\nCommand: ls", options: ["Approve", "Deny"], toolCallId: "q${i}", card: { undoable: false } } }); 1`); moments.asks.push((await took())[1]); await wait(900);
      await page(`__long.moment("click", "!document.querySelector('.dialog')")`); await tab.click(".dialog .allow"); moments.yes.push((await took())[0]);
      await page(`__mock.emit({ kind: "toolEnd", id: "q${i}", name: "bash", isError: false, view: { result: { content: [{ type: "text", text: "ok" }] } } }); 1`); await wait(200);
    }
    for (const [name, all] of Object.entries(moments)) moments[name] = await ask(`__long.of(${JSON.stringify(all)})`);
    const heap = m.JSHeapUsedSize ? Math.round(m.JSHeapUsedSize / 1e6) : null;
    console.log(`      ${JSON.stringify({ size, open, piece, key, keyBusy, scroll, width, ...moments, heapMB: heap, nodes: m.Nodes ?? await page("document.getElementsByTagName('*').length"), restPercent: rest })}`);
    if (!look) {
      check(piece.mid < 16, `a piece of the answer keeps the window busy for ${piece.mid} ms at the middle, not under 16`);
      check(key.n > 25 && keyBusy.n > 20, `NOT PROVEN: only ${key.n} and ${keyBusy.n} letters were drawn while they were typed`);
      check(key.mid < 30 && keyBusy.mid < 30, `a letter takes ${key.mid} ms, and ${keyBusy.mid} ms while an answer is written, not under 30`);
    }
  } catch (e) { wrong.push(`stopped: ${e}`); } finally { await tab.close(); }
  return wrong;
}

/** Nothing is lost while a long chat is still being built from its end: the place that is read, an opened step, the search, the printer, every line in its order. */
export async function longHolds(browser, { port = 1420, size = 3000, shots } = {}) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const open = async () => {
    const tab = await browser.open({ name: `long-holds-${size}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width: 1440, height: 900 } });
    await tab.waitForSelector(BOX, { timeout: 15000 }); await wait(700); await tab.evaluate(PAGE(size));
    // What the person reads: the first letter of a line in sight, followed from picture to picture.
    await tab.evaluate(`Object.assign(__long, { count: () => document.querySelectorAll(${JSON.stringify(CHAT)} + " p.user").length,
      lines: () => { const now = [...document.querySelectorAll(${JSON.stringify(CHAT)} + " :is(p.user, .assistant, .stepview)")]; return JSON.stringify({ n: now.length, order: [...document.querySelectorAll(${JSON.stringify(CHAT)} + " p.user")].every((p, i) => p.textContent.includes("uestion " + (Math.floor(i / 2) * 8 + (i % 2 ? 6 : 0)))) }); },
      mark() { const b = document.querySelector(${JSON.stringify(CHAT)}), B = b.getBoundingClientRect(), w = document.createTreeWalker(b, 4); while (w.nextNode()) { if (w.currentNode.data.trim().length < 5) continue; const r = document.createRange(); r.setStart(w.currentNode, 0); r.setEnd(w.currentNode, 1); const q = r.getClientRects()[0]; if (q && q.width && q.top > B.top + 60) { this.held = r; return w.currentNode.data.slice(0, 40); } } return ""; },
      at() { return this.held.getClientRects()[0]?.top ?? -1; },
      /* When the work comes beside the chat its lines break anew: what holds the place then is looked at further down. */
      follow() { const b = document.querySelector(${JSON.stringify(CHAT)}); let from = this.at(), most = 0, on = true, wide = b.clientWidth, again = 0; const look = () => { if (!on) return; const now = performance.now(); if (b.clientWidth !== wide) { if (!again) (this.jumps ??= []).push({ was: this.lastAt, from: wide }); wide = b.clientWidth; again = now + 1000; } else if (!again) this.lastAt = this.at(); if (again) { if (now > again) { again = 0; from = this.at(); const j = this.jumps.at(-1); j.is = from; j.to = wide; } } else most = Math.max(most, Math.abs(this.at() - from)); requestAnimationFrame(look); }; look(); this.moved = () => { on = false; return most; }; return 1; } }), 1`);
    await tab.evaluate("__long.opens()"); await tab.click("text/Fix the report");
    await tab.until("the last answer", () => tab.evaluate(`{ const a = document.getElementsByClassName("assistant"); (a[a.length - 1]?.textContent ?? "").startsWith("Answer ${size - 1}:"); }`), 60000);
    return tab;
  };
  /** The chat turned up with the wheel (told to the box itself: in WebKit the pointer stands over the work), and at rest again. */
  const up = async (tab, px) => { const from = await tab.evaluate("__long.left()"); await tab.evaluate(`{ const b = document.querySelector(${JSON.stringify(CHAT)}); b.dispatchEvent(new WheelEvent("wheel", { deltaY: -${px}, bubbles: true })); b.scrollTo({ top: b.scrollTop - ${px}, behavior: "instant" }); } 1`); await calm(tab); const left = await tab.evaluate("__long.left()"); check(left - from > px / 2, `NOT PROVEN: the chat was turned up by ${px} px and stands ${left - from} px higher`); };
  const calm = async (tab) => { for (let was = null, same = 0; same < 4;) { const now = await tab.evaluate(`__long.left()`); same = now === was ? same + 1 : 0; was = now; await wait(60); } };
  const users = size / 4, ready = (tab) => tab.until("the engine", () => tab.evaluate(`!document.querySelector(${JSON.stringify(BOX)}).disabled`), 20000);
  let tab = await open();
  try {
    // Read further up while the older lines come.
    await up(tab, 900);
    const early = Number(await tab.evaluate("__long.count()")), line = await tab.evaluate("__long.mark()"), step = `js/[...document.querySelectorAll(${JSON.stringify(CHAT)} + " .stepview button.tv-head")].at(-1)`;
    check(early < users, `NOT PROVEN: all ${users} questions stood at once`);
    await tab.evaluate("__long.follow()"); await tab.until("every line", async () => Number(await tab.evaluate("__long.count()")) === users, 120000); await wait(500);
    const moved = await tab.evaluate("__long.moved()"); check(line && moved < 3, `the line that is read (${JSON.stringify(line)}) moved by ${Math.round(moved)} px while the older ones came`);
    // When the work comes beside the chat its width changes and every line breaks anew: the line that is read stays where the eye is, within two lines.
    for (const j of JSON.parse(await tab.evaluate("JSON.stringify(__long.jumps ?? [])"))) { const by = Math.round(Math.abs(j.is - j.was)); console.log(`      the chat went from ${j.from} to ${j.to} px wide, the line that is read moved by ${by} px`); check(by <= 48, `the line that is read moved by ${by} px when the chat became ${j.to} px wide`); }
    const all = JSON.parse(await tab.evaluate("__long.lines()")); check(all.n === size && all.order, `${all.n} lines stand there, not ${size}, or not in their order`);

    // Another width, and back at the end.
    await ready(tab); await up(tab, 1500); await tab.evaluate("__long.mark()"); const y = await tab.evaluate("__long.at()");
    await tab.view.resize(1000, 900); await wait(1500); const there = await tab.evaluate("__long.at()"); check(Math.abs(there - y) < 40, `in another width the line that is read moved by ${Math.round(there - y)} px`); await tab.view.resize(1440, 900); await wait(1200);
    await tab.click("text/Jump to latest"); await tab.until("the newest line", async () => Math.abs(await tab.evaluate("__long.left()")) < 3, 8000).catch((e) => wrong.push(String(e)));
    // A step the person opened or closed stays so while an answer is written, and is the same one.
    await up(tab, 400); const before = await tab.inPage(step, `return el.getAttribute("aria-expanded");`), other = before === "true" ? "false" : "true"; await tab.click(step); await tab.evaluate(`window.__step = [...document.querySelectorAll(${JSON.stringify(CHAT)} + " .stepview button.tv-head")].at(-1); 1`); await wait(200);
    check(await tab.evaluate(`__step.getAttribute("aria-expanded") === "${other}"`), "NOT PROVEN: the step did not change when it was pressed");
    await tab.fill(BOX, "go on"); await tab.press("Enter", { selector: BOX }); await wait(300); await tab.evaluate(`__mock.emit({ kind: "agentStart" }); 1`); await tab.evaluate(`(async () => { await __long.pieces(${JSON.stringify(answer("b1", 30))}); return 1; })()`);
    check(await tab.evaluate(`__step.isConnected && __step.getAttribute("aria-expanded") === "${other}"`), "a step the person opened or closed did not stay so while an answer was written");
    if (shots) await tab.screenshot({ path: `${shots}/long-holds.png` });
  } catch (e) { wrong.push(`stopped: ${e}`); } finally { await tab.close(); }
  // The search and the printer do not wait for the rest.
  tab = await open();
  try {
    const early = Number(await tab.evaluate("__long.count()")); await tab.press("Meta+f"); await tab.waitForSelector(".findbar input"); await tab.fill(".findbar input", "Question 16:"); await tab.press("Enter", { selector: ".findbar input" }); await wait(900);
    check(early < users, `NOT PROVEN: all questions stood before the search`); check((await tab.text(".findbar")).includes("1 found"), `the search says ${JSON.stringify(await tab.text(".findbar"))}`);
    check(await tab.evaluate(`{ const p = [...document.querySelectorAll(${JSON.stringify(CHAT)} + " p.user")].find((e) => e.textContent.startsWith("Question 16:")), r = p?.getBoundingClientRect(); !!r && r.top > 0 && r.bottom < innerHeight; }`), "what was found is not in sight");
  } catch (e) { wrong.push(`stopped: ${e}`); } finally { await tab.close(); }
  tab = await open();
  try { const [early, paper] = JSON.parse(await tab.evaluate(`{ const early = __long.count(); dispatchEvent(new Event("beforeprint")); JSON.stringify([early, __long.count()]); }`)); check(early < users, "NOT PROVEN: all questions stood before printing"); check(paper === users, `${paper} of ${users} questions go to the printer`); }
  catch (e) { wrong.push(`stopped: ${e}`); } finally { await tab.close(); }
  // "Select all" and the way to the first line ask for every line too, at once.
  for (const key of ["Meta+a", "Home"]) {
    tab = await open();
    try {
      const early = Number(await tab.evaluate("__long.count()")); await tab.evaluate("document.activeElement?.blur(); 1"); await tab.press(process.platform === "darwin" || key === "Home" ? key : "Control+a"); const now = Number(await tab.evaluate("__long.count()"));
      check(early < users, `NOT PROVEN: all questions stood before ${key}`); check(now === users, `after ${key} only ${now} of ${users} questions stand there`);
      if (key === "Meta+a") { check(await tab.evaluate(`document.activeElement?.blur(), getSelection().removeAllRanges(), /* a caret that was in the box stays there after blur, and then only the words of the box are taken */ document.execCommand("selectAll"), getSelection().containsNode(document.querySelector(${JSON.stringify(CHAT)} + " p.user"), true)`), "Select all does not hold the first question"); } // the test's own key does not select on every system
    } catch (e) { wrong.push(`stopped: ${e}`); } finally { await tab.close(); }
  }
  return wrong;
}
