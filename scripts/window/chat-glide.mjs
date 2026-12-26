// B29: a card or a row that comes while the message box still glides from the start to the chat. It is drawn when the box stands; what is typed meanwhile stays whole; a press on the way means the box.
//   bun scripts/window/chat-glide.mjs [folder]        ends with 1 when something is wrong
import { open, serve, wait } from "./webview.mjs";

const CONTROL = "button, a[href], input, textarea, select, summary, label, [role=button], [role=tab], [role=option], [role=switch], [role=separator]"; // as boxGlide.ts has it
const BOX = "textarea[aria-label=Message]", SAFE = { type: "approval", tool: "write", detail: "Allow tool: write\nPath: a.txt", options: ["Approve", "Approve write for this session", "Deny"], toolCallId: null };
const CASES = [["a card over the box", { kind: "dialog", id: "g1", dialog: SAFE }, ".dialog"], ["a card with Undo", { kind: "dialog", id: "g1", dialog: { ...SAFE, card: { undoable: true } } }, ".dialog"],
  ["a still-running row", { kind: "running", commands: [{ id: "g1", command: "npm run dev" }] }, "[data-testid=running-commands]"]];

export async function glide(port, sizes = [[1440, 900], [1300, 800], [772, 700], [640, 600]]) {
  const wrong = [];
  for (const [width, height] of sizes) for (const [name, event, sel] of CASES) {
    const page = await open(port, { width, height }), at = `${width}, ${name}`;
    try {
      await page.evaluate("window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1"); await page.mouse("text/New chat"); await wait(900);
      await page.type(BOX, "Change the file");
      // In the page: the event comes 100 ms after Enter, and every frame says where the box is and whether the new thing is there.
      await page.evaluate(`{ window.__seen = []; const place = () => { const b = document.querySelector("${BOX}")?.getBoundingClientRect(); return b ? [Math.round(b.left * 10) / 10, Math.round(b.top * 10) / 10] : null; };
        window.__from = place(); addEventListener("keydown", (e) => { if (e.key !== "Enter" || window.__t0) return; window.__t0 = performance.now();
          setTimeout(() => { window.__mock.emit({ kind: "agentStart" }); window.__came = performance.now() - window.__t0; window.__mock.emit(${JSON.stringify(event)}); }, 100);
          const f = () => { const t = performance.now() - window.__t0; window.__seen.push([Math.round(t), place(), !!document.querySelector(${JSON.stringify(sel)}), document.activeElement?.tagName]); if (t < 3500) requestAnimationFrame(f); }; f(); }, true); } 1`);
      await page.press("Enter"); await wait(130); await page.view.type("and keep every "); await wait(80); await page.view.type("letter");
      await wait(3600);
      const { seen, came, value, answers } = JSON.parse(await page.evaluate(`JSON.stringify({ seen: window.__seen, came: window.__came, value: document.querySelector("${BOX}").value, answers: window.__mock.calls.filter((c) => c.cmd === "answer_dialog").length })`));
      const end = JSON.stringify(seen.at(-1)[1]), stands = seen.findLast(([, p]) => JSON.stringify(p) !== end)?.[0] ?? 0, first = seen.find(([, , there]) => there)?.[0];
      if (value !== "and keep every letter") wrong.push(`${at}: letters lost, the box says "${value}"`);
      if (answers) wrong.push(`${at}: it was answered by writing`);
      if (seen.some(([t, , , focus]) => t > 150 && focus !== "TEXTAREA")) wrong.push(`${at}: the keyboard left the box for ${seen.find(([t, , , f]) => t > 150 && f !== "TEXTAREA")[3]}`);
      if (first === undefined) wrong.push(`${at}: it never came`);
      else if (first < stands) wrong.push(`${at}: there after ${first} ms, the box still moved until ${stands} ms`);
      else if (first - Math.max(stands, came) > 250) wrong.push(`${at}: the box stood after ${stands} ms, it came only after ${first} ms`);
      console.log(`      ${at}: event ${Math.round(came)} ms, box stands ${stands} ms, drawn ${first} ms`);
    } finally { page.close(); }
  }
  // A press while it glides, at the place it comes from and at the place it goes to.
  const begin = async (width, height) => { const page = await open(port, { width, height }); await page.evaluate("window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1"); await page.mouse("text/New chat"); await wait(900); return page; };
  const place = async (page) => JSON.parse(await page.evaluate(`(() => { const b = document.querySelector(".rail .composer form").getBoundingClientRect(); return JSON.stringify([b.left, b.top, b.right, b.bottom]); })()`));
  /** A point of that place with no control on it at this moment: a press on a button is that button's (see the round below), so it would say nothing about the box. */
  const ground = async (page, [left, top, right, bottom]) => JSON.parse(await page.evaluate(`(() => { for (let y = ${top} + 7; y < ${bottom}; y += 9) for (let x = ${left} + 7; x < ${right}; x += 23) { const t = document.elementFromPoint(x, y); if (t && !t.closest(${JSON.stringify(CONTROL)})) return JSON.stringify([x, y]); } return "null"; })()`));
  for (const [width, height] of sizes.slice(0, 2)) {
    const first = await begin(width, height), from = await place(first); await first.type(BOX, "go"); await first.press("Enter"); await wait(3000); const to = await place(first); first.close();
    for (const [where, box] of [["from", from], ["to", to]]) {
      const page = await begin(width, height);
      try {
        // The keyboard is taken away first, else this would prove nothing; the page says whether the box was still on its way when the press landed.
        await page.evaluate(`addEventListener("pointerdown", (e) => { window.__under = [e.target.tagName, e.target.className, e.target.parentElement?.className, e.target.closest(".list-column, .titlebar, .stage, .home")?.className].join(" / "); const a = document.querySelector(".rail .composer form").getAnimations(); window.__glided = a.some((x) => x.playState === "running"); }, true); 1`);
        await page.type(BOX, "go"); await page.press("Enter"); await wait(40); await page.evaluate("document.activeElement.blur(); 1"); const spot = await ground(page, box); if (!spot) { wrong.push(`${width}, press where it ${where === "from" ? "comes from" : "goes to"}: NOT PROVEN, controls everywhere`); continue; } const [x, y] = spot; await page.view.click(x, y); await wait(200);
        const glided = await page.evaluate("window.__glided"), on = await page.evaluate("document.activeElement?.tagName"); await page.view.type("here"); await wait(100);
        const says = await page.evaluate(`document.querySelector("${BOX}").value`), at = `${width}, press where it ${where === "from" ? "comes from" : "goes to"} [${Math.round(x)}, ${Math.round(y)}]`;
        if (!glided) wrong.push(`${at}: NOT PROVEN, the box stood already`);
        else if (on !== "TEXTAREA" || says !== "here") wrong.push(`${at}: the keyboard is on ${on}, the box says "${says}"; pressed: ${await page.evaluate("window.__under")}`);
        else console.log(`      ${at}: the keyboard is in the box`);
      } finally { page.close(); }
    }
  }
  return wrong;
}

/** Every control that can be seen while the box glides is pressed once, each in a window of its own: it acts as itself or nothing happens, and the keyboard never jumps into the box.
 *  What the press met is noted at the moment it comes down, also where the shell holds it back (ViewChange.tsx): a held press never reaches a listener that came later, so its stop is what is heard. */
export async function round(port, [width, height]) {
  const wrong = [], narrow = width < 1200; let done = 0, itself = 0;
  const begin = async () => {
    const page = await open(port, { width, height }), emit = (m) => page.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`);
    await page.evaluate("window.__mock.handlers.send_prompt = () => new Promise(() => {}); 1"); await page.mouse("text/New chat"); await wait(900); await page.type(BOX, "go");
    const step = [{ kind: "toolStart", id: "w1", name: narrow ? "write" : "bash", intent: null, view: { args: narrow ? { path: "notes.md", content: "# Notes" } : { command: "ls" } } }, { kind: "toolEnd", id: "w1", name: narrow ? "write" : "bash", isError: false, view: { result: { content: [{ type: "text", text: "ok" }], isError: false } } }];
    const from = `{ const b = document.querySelector(".rail .composer form").getBoundingClientRect(); window.__from = [b.left, b.top, b.right, b.bottom]; } 1`;
    await page.evaluate(from); await page.press("Enter");
    if (narrow) { // in a small window the box glides when the work is closed again
      await wait(1800); await emit({ kind: "agentStart" }); for (const m of step) await emit(m); await wait(3200);
      if (!(await page.evaluate(`document.querySelector(".frame").dataset.view === "work"`))) { await page.press("Meta+Alt+b"); await wait(2200); }
      await page.evaluate(from); await page.press("Meta+Alt+b");
    } else { await emit({ kind: "agentStart" }); for (const m of step) await emit(m); }
    return page;
  };
  // Which controls there are: their place in the page is the same in every window.
  const LIST = `[...document.querySelectorAll("button, a[href], [role=tab], [role=separator]")].filter((e) => { const r = e.getClientRects()[0], s = getComputedStyle(e); if (!r || r.width < 4 || s.visibility === "hidden" || s.pointerEvents === "none") return false; const x = r.left + r.width / 2, y = r.top + r.height / 2, t = document.elementFromPoint(x, y); return t && (e === t || e.contains(t)); })`;
  const NAME = `((e) => (e.getAttribute("aria-label") || e.textContent || e.className).trim().replace(/\\s+/g, " ").slice(0, 40))`;
  const first = await begin(); await wait(150); const names = JSON.parse(await first.evaluate(`JSON.stringify(${LIST}.map(${NAME}))`)), glided = await first.evaluate(`document.querySelector(".rail .composer form").getAnimations().length > 0`); first.close();
  if (!glided) return { wrong: [`${width}: NOT PROVEN, the box does not glide here`], done, itself };
  for (const [i, name] of names.entries()) {
    const page = await begin();
    try {
      await wait(150); await page.evaluate("document.activeElement?.blur?.(); 1");
      const at = JSON.parse(await page.evaluate(`(() => { const all = ${LIST}, e = all.filter((x) => ${NAME}(x) === ${JSON.stringify(name)})[${names.slice(0, i).filter((n) => n === name).length}]; if (!e) return "null"; window.__acted = false; e.addEventListener("click", () => { window.__acted = true; });
        const form = document.querySelector(".rail .composer form"), inside = (b, d) => d.clientX >= b[0] && d.clientX <= b[2] && d.clientY >= b[1] && d.clientY <= b[3];
        const note = (d, held) => { if (d.type !== "pointerdown" || window.__down) return; const b = form.getBoundingClientRect(), { m41, m42 } = new DOMMatrix(getComputedStyle(form).transform), now = [b.left, b.top, b.right, b.bottom], to = [b.left - m41, b.top - m42, b.right - m41, b.bottom - m42];
          window.__down = { held, moving: form.getAnimations().some((a) => a.playState === "running"), on: e.contains(d.target), met: (d.target.closest(${JSON.stringify(CONTROL)}) ?? d.target).className || d.target.tagName, way: [window.__from, now, to].some((x) => inside(x, d)) }; };
        const stop = Event.prototype.stopImmediatePropagation; Event.prototype.stopImmediatePropagation = function () { note(this, true); return stop.call(this); };
        addEventListener("pointerdown", (d) => note(d, false), true);
        const r = e.getClientRects()[0]; return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2, chat: !!e.closest(".scroll > .col"), stop: e.matches("[data-stop]"), off: e.disabled === true }); })()`));
      if (!at || at.off) { console.log(`      ${width}: ${name}: ${at ? "is off" : "gone in this window"}, not pressed`); continue; }
      await page.view.click(at.x, at.y); await wait(120);
      const [acted, down, focus] = JSON.parse(await page.evaluate(`JSON.stringify([window.__acted, window.__down ?? null, document.activeElement?.matches("${BOX}") ?? false])`));
      if (!down) { wrong.push(`${width}: ${name}: NOT PROVEN, no press was heard`); continue; }
      if (!down.moving) { wrong.push(`${width}: ${name}: NOT PROVEN, the box stood already`); continue; }
      done++; if (acted) itself++;
      if (!acted && focus && down.on) wrong.push(`${width}: ${name}: the press went into the box`);
      // A step of the chat beside the way of the box is what the person sees and means; on its way it could be meant for the box.
      if (acted && at.chat && down.way && !at.stop) wrong.push(`${width}: ${name} stands in the chat, on the way of the box, and acted`);
      if (!acted && at.stop) wrong.push(`${width}: ${name}: Stop was pressed and did not stop`);
      if (!acted && !at.stop && down.on && !down.held && !(at.chat && down.way)) wrong.push(`${width}: ${name}: the press met it, nothing held it back, and it did nothing`);
      if (!acted) console.log(`      ${width}: ${name}: nothing happened (${down.held ? "held back while the chat glides" : down.on ? "on the way of the box" : `it had moved on, the press met ${String(down.met).slice(0, 40)}`})`);
    } finally { page.close(); }
  }
  console.log(`      ${width}: ${done} of ${names.length} controls pressed while it glides, ${itself} acted as themselves`);
  return { wrong, done, itself };
}

if (import.meta.main) {
  const server = await serve(process.argv[2] ?? process.cwd(), Number(process.env.LIOS_WINDOW_PORT ?? 5333)); let wrong;
  // LIOS_PART=round, with LIOS_SIZE, takes the round of the controls alone; LIOS_PART=glide the rest.
  const port = Number(process.env.LIOS_WINDOW_PORT ?? 5333), part = process.env.LIOS_PART ?? "", only = ([w]) => !process.env.LIOS_SIZE || Number(process.env.LIOS_SIZE) === w;
  try { wrong = part === "round" ? [] : await glide(port); if (part !== "glide") for (const size of [[1440, 900], [772, 700], [640, 600]].filter(only)) wrong.push(...(await round(port, size)).wrong); } catch (e) { wrong = [`stopped: ${e}`]; } finally { server.stop(); }
  console.log(wrong.length ? `WRONG while the box glides:\n  ${wrong.join("\n  ")}` : "ok    nothing comes into a gliding box, no letter is lost, a press on its way means the box"); process.exit(wrong.length ? 1 : 0);
}
