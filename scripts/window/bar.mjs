// The line under the message box and the bar over the chat: three controls with their names, on one line, none over another and none cut;
// the title, no cost while no limit is near, and the Files button with its number.
// Runs like the other checks (see run-checks.mjs); returns what was wrong, [] when all held.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const TITLE = "Which bonds move most when the yield curve steepens";
const CONTROLS = ["Thinking: medium", "Asking before changes", "More"];

export async function bar(browser, { port = 1420, width = 1100, height = 700, theme = "light", shots, before = false } = {}) {
  const wrong = [];
  const check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `bar-${width}-${theme}`, url: `http://127.0.0.1:${port}/?mock`, viewport: { width, height } });
  const shot = async (name) => { if (shots) await tab.screenshot({ path: `${shots}/bar-${before ? "before-" : ""}${name}-${width}-${theme}.png`, silent: true }); };
  const emit = async (...all) => { for (const m of all) await tab.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(300); };
  const look = async (when) => {
    const s = JSON.parse(await tab.evaluate(`JSON.stringify((() => { const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom].map(Math.round); }; const name = (e) => (e.getAttribute("aria-label") ?? e.innerText).replace(/\\s+/g, " ").trim(); const all = [...document.querySelectorAll("[data-testid=calm-bar] button")];
      const t = document.querySelector("[data-testid=chat-title]"), c = document.querySelector("[data-testid=usage-chip]"); return { bar: box(document.querySelector("[data-testid=calm-bar]")), glass: box([...document.querySelectorAll(".composer form")].find((f) => f.offsetParent)), beside: [...document.querySelectorAll(".composer form .attach-wrap, .composer form .send-round")].filter((e) => e.offsetParent).map(box), files: (() => { const f = document.querySelector("[data-testid=files-button]"); return f && [...box(f), [...f.querySelectorAll("span")].some((e) => e.scrollWidth > e.clientWidth + 1) || f.scrollWidth > f.clientWidth + 1]; })(), window: innerWidth, controls: all.map((e) => [name(e), box(e), e.title, e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1]), title: t && [...box(t), t.scrollWidth > t.clientWidth], cost: c && [...box(c), c.title, c.scrollWidth > c.clientWidth + 1 || c.closest("button").scrollWidth > c.closest("button").clientWidth + 1] }; })())`));
    check(JSON.stringify(s.controls.map((c) => c[0])) === JSON.stringify(CONTROLS), `${when}: the controls are ${s.controls.map((c) => c[0]).join(" | ")}`);
    for (const [name, [left, right, top, bottom], tip, cut] of s.controls) { check(!cut && left >= s.bar[0] && right <= s.bar[1] + 1 && right - left >= 24, `${when}: ${name} is cut or outside the line`); check(top >= s.glass[2] && bottom <= s.glass[3], `${when}: ${name} sticks out of the message box`); check(tip, `${when}: ${name} has no words on hover`); }
    // Nothing lies over anything: every two of them, and the two buttons of the box beside them.
    const all = [...s.controls.map((c) => [c[0], c[1]]), ...s.beside.map((b, i) => [`button ${i + 1} of the box`, b])];
    all.forEach(([a, p], i) => all.slice(i + 1).forEach(([b, q]) => check(!(p[0] < q[1] - 1 && q[0] < p[1] - 1 && p[2] < q[3] - 1 && q[2] < p[3] - 1), `${when}: ${b} lies over ${a}`)));
    check(s.files && !s.files[4] && s.files[1] <= s.window, `${when}: the Files button is missing or cut`);
    check(s.title, `${when}: the title is missing`); check(!s.cost, `${when}: a cost stands in the bar though no limit is near`);
  };
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await tab.evaluate(`document.documentElement.setAttribute("data-theme", ${JSON.stringify(theme)}); { const list = [{ id: "live", title: ${JSON.stringify(TITLE)}, modified: Math.floor(Date.now() / 1000), pinned: false }]; window.__mock.handlers.list_project_sessions = () => list; window.__mock.handlers.send_prompt = () => new Promise(() => {}); } 1`);
    await tab.click("button.new-chat"); await wait(900);
    if (!before) await look("at rest");
    await shot("1-rest");
    if (!before) {
      // Acting on its own never looks like asking, however narrow the line is.
      const sign = () => tab.evaluate(`JSON.stringify(["control-chip"].map((id) => { const b = document.querySelector("[data-testid=" + id + "]"); return [b.querySelector("svg path").getAttribute("d") + getComputedStyle(b).color, b.innerText.trim()]; }))`).then(JSON.parse);
      const asking = await sign();
      await tab.evaluate(`window.__mock.handlers.get_autonomy = () => "auto"; window.__mock.handlers.get_autonomy_label = () => "Acting on its own"; window.dispatchEvent(new Event("lios-control-changed")); 1`);
      await wait(900);
      const free = await sign();
      check(asking[0][0] !== free[0][0] && free[0][1].includes("On its own"), `acting on its own does not stand out: ${free[0][1]}`);
      await shot("4-acting");
      await tab.evaluate(`window.__mock.handlers.get_autonomy = () => "ask"; window.__mock.handlers.get_autonomy_label = () => "Asking before changes"; window.dispatchEvent(new Event("lios-control-changed")); 1`);
      await wait(900);
    }
    await tab.fill("textarea[aria-label=Message]", "Write the short note"); await tab.press("Enter", { selector: "textarea[aria-label=Message]" }); await wait(200);
    const write = (id, path, content) => [{ kind: "toolStart", id, name: "write", intent: null, view: { args: { path, content } } }, { kind: "toolEnd", id, name: "write", isError: false, output: `Wrote ${path}`, view: { args: { path, content } } }];
    await emit({ kind: "agentStart" }, ...write("w1", "notes/curve.md", "# A steeper curve\n\nThe far end moves most.\n"), ...write("w2", "notes/duration.csv", "bond,duration\n2 years,1.9\n10 years,8.4\n30 years,19.1\n"), { kind: "assistantDelta", messageId: "a1", text: "The long bonds move most: a steeper curve lifts the far yields, and price falls by about duration times the change.\n\n| Bond | Duration | Change |\n|---|---|---|\n| 2 years | 1.9 | -0.2 % |\n| 10 years | 8.4 | -4.2 % |\n| 30 years | 19.1 | -11.5 % |\n\nI wrote the note and the figures into `notes/`." });
    await wait(400);
    await shot("2-files-changed");
    if (before) return wrong;
    await look("while it works");
    check(await tab.count("[data-testid=files-button]") === 1 && (await tab.text("[data-testid=files-button]")).includes("2"), "the Files button does not say that two files changed");
    await tab.click("[data-testid=files-button]"); await wait(400);
    check((await tab.count(".stage .files")) === 1, "the Files button does not show the files");
    await tab.still(".composer form .send-round"); // it glides beside the frame for a second
    await look("with the files open");
    await shot("3-files-open");
  } catch (e) { wrong.push(`stopped: ${e}`); }
  finally { await tab.close(); }
  return wrong;
}
