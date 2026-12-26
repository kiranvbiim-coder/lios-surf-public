// The message box, Send, Stop and the dock do not move by one pixel when a card, a "still running" row, the paused line or a banner comes or goes (rows A16-A21, rule e).
// The new thing takes its room from the chat above. Measured at 1440, 1024, 772 and 640 wide: the differences must all be 0.
//   bun scripts/window/chat-still.mjs [folder]        ends with 1 when something moved
import { open, serve, wait } from "./webview.mjs";

const SIZES = [[1440, 900], [1024, 720], [772, 700], [640, 600]];
const RECTS = `(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map((n) => Math.round(n * 10) / 10); };
  return JSON.stringify({ box: r("textarea[aria-label=Message]"), bar: r(".dock-hud"), send: r(".send-round"), composer: r(".composer") }); })()`;
const approval = { type: "approval", tool: "bash", detail: "Allow tool: bash\nCommand: ls", options: ["Approve", "Deny"], toolCallId: null };
const cut = { type: "select", kind: "cut_off", title: "LiOS-Surf asks, not the AI: a step like this was cut off when the program ended.\n\nbash: python3 send_offer.py\n\nRun it again?", options: ["Yes, run it again", "No, leave it"] };
const rows = (n) => ({ kind: "running", commands: Array.from({ length: n }, (_, i) => ({ id: `j${i}`, command: `python3 watch_folder.py ~/Documents/offers --every 30s --write-log logs/${i}.log` })) });
const CASES = [
  ["a permission card", [{ kind: "dialog", id: "m1", dialog: approval }], [{ kind: "dialogClosed", id: "m1" }]],
  ["a cut-off card", [{ kind: "dialog", id: "m2", dialog: cut }], [{ kind: "dialogClosed", id: "m2" }]],
  ["a question card", [{ kind: "dialog", id: "m3", dialog: { type: "confirm", title: "Install it?", message: "This adds a program." } }], [{ kind: "dialogClosed", id: "m3" }]],
  ["one still-running row", [rows(1)], [{ kind: "running", commands: [] }]],
  ["eight still-running rows", [rows(8)], [{ kind: "running", commands: [] }]],
];

export async function still(port) {
  const wrong = [];
  for (const [width, height, beside, list] of SIZES.flatMap((s) => [s, [...s, true], [...s, false, true]])) {
    if (process.env.LIOS_SIZE && Number(process.env.LIOS_SIZE) !== width) continue;
    const page = await open(port, { width, height });
    try {
      const emit = async (m) => { await page.evaluate(`window.__mock.emit(${JSON.stringify(m)}); 1`); await wait(250); };
      const rect = async () => JSON.parse(await page.evaluate(RECTS));
      if (list) await page.evaluate(`localStorage.setItem("lios.shell.v2", '{"pinned":true}'); location.reload(); 1`).catch(() => {}), await wait(2500), width < 1200 && await page.mouse("[data-testid=list-button]"), await wait(400); // the list of chats takes room from the chat
      await page.mouse("text/New chat"); await wait(700); await page.type("textarea[aria-label=Message]", "go"); await page.press("Enter"); await wait(400); await emit({ kind: "agentStart" }); await wait(300);
      if (beside) { // a file was written: the work stands beside the chat, which is narrow then
await emit({ kind: "toolStart", id: "w1", name: "write", intent: null, view: { args: { path: "notes.md", content: "# Notes" } } }); await emit({ kind: "toolEnd", id: "w1", name: "write", isError: false, view: { result: { content: [{ type: "text", text: "Wrote 1 file" }], isError: false } } }); await wait(400);
        const work = () => page.evaluate("document.querySelector('.frame')?.dataset.view === 'work'"); for (let i = 0; i < 50 && !(await work()); i++) await wait(100);
        if (!(await work())) wrong.push(`${width} beside the work: NOT PROVEN, the work did not come beside the chat`); await wait(2500); // the work comes when the step has settled, and takes the box along
      }
      // The window first goes from the start to the chat, and the box with it; the reference is taken when it has stood still for half a second. That way itself is not measured here.
      let base = await rect(); for (let i = 0, calm = 0; i < 40 && calm < 5; i++) { await wait(100); const now = await rect(); calm = JSON.stringify(now) === JSON.stringify(base) ? calm + 1 : 0; base = now; }
      const same = (a, b, what) => { for (const k of Object.keys(base)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) wrong.push(`${width}${beside ? " beside the work" : list ? " with the list of chats" : ""}: ${what}: ${k} ${JSON.stringify(a[k])} → ${JSON.stringify(b[k])}`); };
      if (!base.box) { wrong.push(`${width}: no message box found`); continue; }
      for (const [name, come, go] of CASES) {
        for (const m of come) await emit(m); same(base, await rect(), `with ${name}`);
        for (const m of go) await emit(m); same(base, await rect(), `after ${name}`);
      }
      await page.evaluate(`window.__mock.flags.paused = true; window.dispatchEvent(new Event("lios-control-changed")); 1`); await wait(400); same(base, await rect(), "paused");
      await page.evaluate(`window.__mock.flags.paused = false; window.dispatchEvent(new Event("lios-control-changed")); 1`); await wait(400); same(base, await rect(), "resumed");
      // The name of the chat and the tasks come by themselves too.
      await emit({ kind: "sessionChanged", title: "Compare the three bond funds and write one page", refresh: false }); await wait(300); if (!(await page.evaluate("!!document.querySelector('[data-testid=session-chip]')"))) wrong.push(`${width}: NOT PROVEN, no name came`); same(base, await rect(), "the chat gets its name");
      await page.evaluate(`{ const h = window.__mock.handlers, own = h.session_view; h.session_view = async (a) => ({ ...(await own(a)), sessionName: "Compare the three bond funds", todoPhases: [{ name: "Work", tasks: [{ content: "One", status: "completed" }, { content: "Two", status: "pending" }] }] }); } 1`);
      await emit({ kind: "sessionChanged", title: "Compare the three bond funds", refresh: true }); await wait(600); if (!(await page.evaluate("document.querySelector('.under-line').innerText.includes('Tasks 1/2')"))) wrong.push(`${width}: NOT PROVEN, no tasks came`); same(base, await rect(), "tasks come");
    } finally { page.close?.(); }
  }
  return wrong;
}

if (import.meta.main) {
  const root = process.argv[2] ?? process.cwd(), port = Number(process.env.LIOS_WINDOW_PORT ?? 5331), server = await serve(root, port);
  try { const wrong = await still(port); console.log(wrong.length ? `WRONG something moves:\n  ${wrong.join("\n  ")}` : `ok    nothing of the message box moves at ${SIZES.map((s) => s[0]).join(", ")} (${CASES.length + 4} cases each, also beside the work and with the list of chats)`); process.exitCode = wrong.length ? 1 : 0; }
  finally { server.stop(); }
  process.exit(process.exitCode);
}
