// The chat goes from the middle to the side when the work comes, and back: at every moment its words are whole, in full ink and with nothing over them; whoever is at
// the newest line stays there; and no letter typed meanwhile is lost. A long chat with code and tables.
// The passage is held and looked at in nine moments of its way. Runs like the other checks (run-checks.mjs).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BOX = "textarea[aria-label=Message]", CHAT = ".chat-open:not([hidden]) .scroll";

const EYE = `(() => {
  const strength = (e) => { let o = 1; for (; e; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o; };
  const box = () => document.querySelector(${JSON.stringify(CHAT)});
  /** The lines of the chat in sight: each with its text and the part of it that its own box shows. */
  const lines = () => { const b = box(), B = b.getBoundingClientRect(), found = [], w = document.createTreeWalker(b, 4); while (w.nextNode()) { const node = w.currentNode, el = node.parentElement; if (!node.data.trim() || !el.checkVisibility()) continue; const r = document.createRange(); r.selectNodeContents(node);
    for (const q of r.getClientRects()) { if (q.width < 3 || q.height < 3 || q.top < B.top || q.bottom > B.bottom) continue; let { left, right } = q; for (let e = el; e !== b; e = e.parentElement) if (getComputedStyle(e).overflowX !== "visible") { const c = e.getBoundingClientRect(); left = Math.max(left, c.left); right = Math.min(right, c.right); } if (right - left > 3) found.push({ node, el, left, right, y: (q.top + q.bottom) / 2, top: q.top }); } } return found; };
  /** The ink of a line before the passage. The message the AI was writing is drawn anew when its step begins: then its words are known by their text. */
  const before = (ink, l) => ink.get(l.node) ?? ink.get(l.node.data.trim());
  const look = (ink, bad) => { const b = box(); let edge = [-1e9, 1e9]; for (let e = b; e; e = e.parentElement) if (e === b || getComputedStyle(e).overflowX !== "visible") { const c = e.getBoundingClientRect(); edge = [Math.max(edge[0], c.left), Math.min(edge[1], c.right)]; } edge = [Math.max(edge[0], 0), Math.min(edge[1], innerWidth)];
    const all = lines(); let seen = 0; bad.sight.push([all.length, all.filter((l) => before(ink, l) !== undefined).length, Math.round(b.scrollHeight - b.scrollTop - b.clientHeight), all.slice(0, 2).map((l) => l.node.data.trim().slice(0, 24)), all.at(-1)?.node.data.trim().slice(0, 24)]); for (const l of all) { if (before(ink, l) === undefined) continue; seen++; const what = JSON.stringify(l.node.data.trim().slice(0, 24)), lost = Math.max(l.right - edge[1], edge[0] - l.left);
      if (lost > 1.5) bad.cut.push(Math.round(lost) + " px of " + what); const s = strength(l.el); if (s < before(ink, l) - .02) bad.faint.push(s.toFixed(2) + " " + what);
      for (const x of [l.left + 2, l.right - 2]) { const over = document.elementsFromPoint(x, l.y).filter((e) => !e.closest(".divider-line, .jump"))[0]; if (over && !b.contains(over)) { bad.under.push(what + " under " + (over.className.baseVal ?? over.className ?? over.tagName)); break; } } } return seen; };
  /** From now on: as soon as the passage plays it is held and looked at in nine moments of its way, however fast this computer is; then it goes on. */
  window.__eye = { begin() { const ink = new Map(), w = document.createTreeWalker(box(), 4); while (w.nextNode()) { const n = w.currentNode, s = strength(n.parentElement); ink.set(n, s); if (n.data.trim()) ink.set(n.data.trim(), s); } const bad = { cut: [], faint: [], under: [], sight: [] }, root = document.documentElement; let looks = 0, least = 1e9;
      const watch = new MutationObserver(() => { if (!root.dataset.passage) return; watch.disconnect(); const all = document.getAnimations().filter((a) => a.effect.getComputedTiming().endTime < 5000 && a.playState !== "finished"), were = all.map((a) => a.currentTime ?? 0); for (const a of all) a.pause();
        for (const t of [0, 40, 90, 160, 260, 400, 600, 900, 1500]) { for (const a of all) a.currentTime = t; looks++; least = Math.min(least, look(ink, bad)); } all.forEach((a, i) => { a.currentTime = were[i]; a.play(); }); });
      watch.observe(root, { attributes: true, attributeFilter: ["data-passage"] });
      this.end = () => { watch.disconnect(); return JSON.stringify({ looks, least, cut: [bad.cut.length, ...bad.cut.slice(0, 2)], faint: [bad.faint.length, ...bad.faint.slice(0, 2)], under: [bad.under.length, ...bad.under.slice(0, 2)], /* lines in sight, those known from before, px from the end, words */ sight: least > 0 ? undefined : [bad.sight[0], bad.sight.at(-1)] }); }; return 1; },
    /** The first letter of the first whole line, to be found again. */
    mark() { const l = lines().filter((l) => l.el.closest("p, li, td, pre") && !l.el.closest("button")).sort((a, b) => a.top - b.top)[0]; for (let i = 0; i < l.node.length; i++) { const r = document.createRange(); r.setStart(l.node, i); r.setEnd(l.node, i + 1); const q = r.getClientRects()[0]; if (q && q.width && Math.abs(q.top - l.top) < 2) { this.letter = { node: l.node, i, part: l.el.closest("[data-testid=transcript] > *, .scroll > .col > *"), text: l.node.data }; return l.node.data.slice(i, i + 30); } } return "?"; },
    where() { let { node, i, part, text } = this.letter; if (!node.isConnected) { const w = document.createTreeWalker(part, 4); while (w.nextNode()) if (w.currentNode.data === text) { node = this.letter.node = w.currentNode; break; } } const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1); const q = r.getClientRects()[0]; return q ? q.top - box().getBoundingClientRect().top : "out of sight"; }, // a wide table is built anew
    left() { const b = box(); return b.scrollHeight - b.scrollTop - b.clientHeight; } }; return 1; })()`;

// `#` becomes the number of the message, so that no two lines are the same.
const TALK = ["The costs in list # are **per year**. I took them from the fact sheets, page 2, and rounded nothing. The longer a bond runs, the harder it is hit when rates change: two years left hardly move, ten years left move a lot, and that is why the length matters more than the yield when somebody may need the money before the end.", "```python\nfor fund in funds_#:\n    print(fund.name, round(fund.yield_ - fund.cost, 2))\n```\nThis is the small program I used.", "| Fund | Yield | Cost |\n|---|---|---|\n| Short Government # | 6.42% | 0.15% |\n| Corporate Select # | 7.61% | 0.38% |\n| Long Gilt # | 7.05% | 0.22% |"];

/** The long talk of the checks: 40 messages, among them programs and tables that are wider than a narrow chat, and get a button there after it was set anew. */
export const LONG_TALK = Array.from({ length: 40 }, (_, i) => ({ kind: "assistantDelta", messageId: `m${i}`, text: `${i + 1}. ${TALK[i % 3].replaceAll("#", `${i + 1}`)}`.replace(/^\d+\. (?=[`|])/, "") }));

export async function passage(browser, { port = 1420, width = 1440, height = 900, shots } = {}) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ url: `http://127.0.0.1:${port}/?mock&os=macos`, viewport: { width, height } });
  const page = (s) => tab.evaluate(s), emit = (...all) => page(`${all.map((m) => `window.__mock.emit(${JSON.stringify(m)});`).join("")} 1`);
  const view = () => page(`document.querySelector(".frame").hasAttribute("data-alone") ? "talk" : document.querySelector(".frame").dataset.view`);
  let n = 0; const both = width >= 1206; // under this the list of chats and the work take turns: here the list is closed
  const work = () => emit({ kind: "toolStart", id: `w${++n}`, name: "write", intent: null, view: { args: { path: "bond-funds.md", content: "# Three bond funds\n\nFor Thursday." } } });
  const focus = () => tab.click("[data-testid=focus-button]"), byKey = () => tab.press("Meta+Shift+f", { selector: BOX }); // the keyboard stays in the message box
  /** One way there: done, looked at until it is over. */
  const go = async (what, act, to, typed) => {
    await page("__eye.begin()"); await act();
    if (typed) { const before = await tab.value(BOX); for (const c of typed) await tab.view.press(c === " " ? "Space" : c); await wait(150); check(await tab.value(BOX) === before + typed, `${what}: letters typed meanwhile are lost: ${JSON.stringify(await tab.value(BOX))}`); }
    await tab.until(`${what}: the passage to end`, async () => await view() === to && await page(`!document.documentElement.dataset.passage`), 8000); await wait(100);
    const e = JSON.parse(await page("__eye.end()"));
    check(e.looks === 9 && e.least > 0, `${what}: not looked at: ${JSON.stringify(e)}`);
    for (const [kind, says] of [["cut", "words are cut off"], ["faint", "words are not in full ink"], ["under", "something lies over the words"]]) check(!e[kind][0], `${what}: ${says}, ${e[kind][0]} times in ${e.looks} looks: ${e[kind].slice(1).join("; ")}`);
    if (shots) await tab.screenshot({ path: `${shots}/passage-${what.replace(/\W+/g, "-")}-${width}.png` });
  };
  try {
    await tab.waitForSelector(BOX, { timeout: 15000 }); await wait(500); if (!both) { await tab.press("Meta+b"); await wait(300); }
    await tab.fill(BOX, "Compare the three bond funds"); await tab.press("Enter", { selector: BOX }); await emit({ kind: "agentStart" });
    for (let i = 0; i < 40; i++) await emit(LONG_TALK[i], ...(i % 4 === 1 ? [{ kind: "toolStart", id: `r${i}`, name: "read", intent: null, view: { args: { path: `sheet-${i}.pdf` } } }, { kind: "toolEnd", id: `r${i}`, name: "read", isError: false, view: { result: { content: [{ type: "text", text: "ok" }] } } }] : []));
    await tab.until("the talk alone in the middle", async () => await view() === "talk"); await wait(2600); await page(EYE);

    const newest = async (what) => { const left = await page("__eye.left()"); check(Math.abs(left) < 3, `${what}: ${Math.round(left)} px away from the newest line`); };
    await newest("before"); await go("to the work, at the newest line", work, "work"); await newest("to the work");
    await go("back to the middle, at the newest line", focus, "talk"); await newest("back to the middle");
    await go("to the side while typing", byKey, "work", "typed meanwhile"); await go("to the middle while typing", byKey, "talk", " and again"); await newest("after typing");

    // The border and the list of chats: whoever is at the newest line stays there.
    if (both) { await go("to the side again", byKey, "work"); await tab.focus(".divider-line"); for (let i = 0; i < 5; i++) await tab.press("Shift+ArrowRight"); await wait(700); await newest("the border moved"); for (const what of ["the list of chats closed", "and opened"]) { await tab.press("Meta+b"); await wait(900); await newest(what); } await go("to the middle again", byKey, "talk"); await newest("in the middle again"); }

    // The reading place is not held yet (ui-shots/crew2/scene/shift/reading-place): READING=1 looks at it.
    // Scrolled up to three places: a paragraph that breaks into more lines, the program, the table.
    for (const part of process.env.READING ? [.35, .5, .62] : []) {
      const up = Number(await page(`{ const b = document.querySelector(${JSON.stringify(CHAT)}); b.scrollTop - b.scrollHeight * ${part}; }`)); await tab.view.scroll(0, -up); await tab.until("the chat to be scrolled", async () => Math.abs(await page(`{ const b = document.querySelector(${JSON.stringify(CHAT)}); b.scrollTop - b.scrollHeight * ${part}; }`)) < 40, 3000); await wait(250);
      const line = await page("__eye.mark()"), at = await page("__eye.where()"), same = async (what) => { const now = await page("__eye.where()"); check(Math.abs(now - at) < 3, `scrolled up ${part}, ${what}: the first line read (${JSON.stringify(line)}) moved by ${typeof now === "number" ? `${Math.round(now - at)} px` : now}`); };
      check(line !== "?", "the first line read was not found"); await go(`to the side, scrolled up ${part}`, focus, "work"); await same("to the side");
      await tab.focus(".divider-line"); for (let i = 0; i < 4; i++) await tab.press("ArrowRight"); await wait(120); await same("the border moved");
      if (both) for (const what of ["the list of chats closed", "and opened"]) { await tab.press("Meta+b"); await wait(700); await same(what); }
      await go(`to the middle, scrolled up ${part}`, focus, "talk"); await same("to the middle");
    }
  } catch (e) { wrong.push(`stopped: ${e}`); } finally { await tab.close(); }
  return wrong;
}
