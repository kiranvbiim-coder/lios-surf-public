// The film for the owner: today's app at the left, the new one at the right, same size, same words, same moment: `bun scripts/window/compare-film.mjs <main> <ours> <out folder>`,
// with TRY=1 only the six pictures (two minutes instead of ten).
// Made picture by picture (30 a second of the page's own time): it shows the look and the way of every movement, not how smooth this computer draws it.
// Everything in it is invented. The hand is real: letters, Enter and presses of the mouse go through the system; the border is moved by its keys.
import { mkdirSync } from "node:fs";
import { AWAKE, HOLD, build, serve, wait } from "./held-page.mjs";
const [, , main, ours, out] = process.argv, TRY = !!process.env.TRY, W = 1440, H = 900, rev = async (d) => (await Bun.$`git -C ${d} rev-parse --short HEAD`.text()).trim(), A = await rev(main), B = await rev(ours), name = `today-${A}-new-${B}`, tmp = `/tmp/lios-film-${process.pid}`;
mkdirSync(out, { recursive: true }); mkdirSync(tmp, { recursive: true });
const people = await Bun.file(`${import.meta.dir}/shell-scenes.js`).text();

/** Both apps get the same made-up people, chats and files, also the one whose practice data cannot be given from outside. */
const SAME = `{ let mock; Object.defineProperty(window, "__mock", { get: () => mock, set(v) { mock = v; Object.assign(v.handlers, window.__mockHandlers); } }); }`;
/** What the engine says, in the page's own time. The same for both. */
const STORY = `window.__film = () => { const nap = (ms) => new Promise((r) => setTimeout(r, ms)), emit = (m) => window.__mock.emit(m), H = window.__mock.handlers; let n = 0, answered;
  const say = async (id, text, pace = 45) => { for (let i = 0; i < text.length; i += 14) { emit({ kind: "assistantDelta", messageId: id, text: text.slice(i, i + 14) }); await nap(pace); } };
  const begin = (name, args, intent = null) => { const id = "f" + ++n; emit({ kind: "toolStart", id, name, intent, view: { args } }); return (text, isError = false, details) => emit({ kind: "toolEnd", id, name, isError, view: { args, result: { content: [{ type: "text", text }], details, isError } } }); };
  const PAGE = "# Three bond funds, one page\\n\\nFor the meeting on Thursday. Figures from the three fact sheets in this folder.\\n\\n| Fund | Yield | Years to run | Cost a year | Worst year |\\n|---|---|---|---|---|\\n| Short Government | 6.42% | 1.8 | 0.15% | −0.9% |\\n| Corporate Select | 7.61% | 3.4 | 0.38% | −4.2% |\\n| Long Gilt | 7.05% | 9.6 | 0.22% | −7.8% |\\n\\n## What it means\\n\\n**Corporate Select pays the most, but it is not free.** The extra 1.19 points come with a worst year of −4.2%.\\n\\n## What I would ask\\n\\nDoes anyone expect rates to fall within the year?";
  H.preview_file = () => ({ kind: "text", text: PAGE, truncated: false }); H.answer_dialog = () => { answered?.(); return null; };
  let done; H.send_prompt = () => { void run(); return new Promise((r) => { done = () => r({ status: "completed", text: null }); }); };
  const run = async () => {
    await nap(250); emit({ kind: "agentStart" }); await nap(500);
    for (const part of ["The question is not which one pays most, but what the money is for. ", "If it is needed within two years, the length matters more than the yield. ", "I read the three sheets and check every figure."]) { emit({ kind: "thinkingDelta", messageId: "t1", text: part }); await nap(420); }
    await say("m1", "I read what is in the folder first, then check every figure against its source. ");
    for (const f of ["short-government", "corporate-select", "long-gilt"]) { const end = begin("read", { path: f + ".pdf" }); await nap(330); end("Yield 6.42%\\nCost a year 0.15%\\nWorst year −0.9%"); }
    const args = { command: "python3 check_figures.py --sources" }, id = "f" + ++n; emit({ kind: "toolStart", id, name: "bash", intent: "Checking every figure against its source", view: { args } }); let text = "";
    for (let i = 1; i <= 9; i++) { text += "funds/sheet-0" + i + ".pdf  12 of 12 figures match\\n"; emit({ kind: "toolUpdate", id, view: { args, result: { content: [{ type: "text", text }], isError: false } } }); await nap(170); }
    emit({ kind: "toolEnd", id, name: "bash", isError: false, view: { args, result: { content: [{ type: "text", text: text + "exit 0" }] } } });
    const all = JSON.stringify({ path: "bond-funds.md", content: PAGE }); for (let i = 60; i < all.length; i += 22) { emit({ kind: "toolDraft", id: "w1", name: "write", args: all.slice(0, i), done: false }); await nap(90); }
    emit({ kind: "toolStart", id: "w1", name: "write", intent: null, view: { args: { path: "bond-funds.md", content: PAGE } } }); await nap(150); emit({ kind: "toolEnd", id: "w1", name: "write", isError: false, view: { args: { path: "bond-funds.md", content: PAGE }, result: { content: [{ type: "text", text: "Wrote bond-funds.md" }] } } }); await nap(900);
    const edit = { path: "fund-costs-2026.csv", edits: [{ old_text: "Corporate Select,0.32%", new_text: "Corporate Select,0.38%" }] };
    emit({ kind: "toolStart", id: "e1", name: "edit", intent: null, view: { args: edit } });
    const yes = new Promise((r) => { answered = r; }); emit({ kind: "dialog", id: "d1", dialog: { type: "approval", tool: "edit", detail: "Allow tool: edit\\nPath: fund-costs-2026.csv", options: ["Approve", "Approve edit for this session", "Deny"], toolCallId: "e1", card: { undoable: true } } }); await yes; await nap(300);
    emit({ kind: "toolEnd", id: "e1", name: "edit", isError: false, view: { args: edit, result: { content: [{ type: "text", text: "Changed fund-costs-2026.csv" }], details: { diff: "@@ -4,3 +4,3 @@\\n Short Government,0.15%\\n-Corporate Select,0.32%\\n+Corporate Select,0.38%\\n Long Gilt,0.22%" } } } }); await nap(500);
    await say("m2", "The page is ready. **Corporate Select** pays the most, but its worst year was −4.2%.\\n\\n| Fund | Yield after cost | Worst year |\\n|---|--:|--:|\\n| Short Government | 6.27% | −0.9% |\\n| Corporate Select | 7.23% | −4.2% |\\n| Long Gilt | 6.83% | −7.8% |\\n\\n\`\`\`python\\nnet = fund.yield_ - fund.cost\\n\`\`\`\\nThe cost list said 0.32% for one fund; the fact sheet says 0.38%, so I corrected it.", 40);
    emit({ kind: "turnTook", elapsedMs: 24000, input: 41000, output: 2200, cost: 0.19 }); emit({ kind: "promptResult", id: null, status: "completed", settled: true, error: null }); done(); window.__over = true; }; return 1; };`;

class Side {
  constructor(name, dir) { this.name = name; this.dir = dir; }
  async open() { this.server = await serve(this.dir, AWAKE + HOLD + people + SAME + STORY); const v = this.view = new Bun.WebView({ width: W, height: H }); await v.navigate(`http://127.0.0.1:${this.server.port}/?mock&os=macos`); for (let i = 0; i < 150 && !(await v.evaluate(`!!document.querySelector("textarea[aria-label=Message]:not(:disabled)")`)); i++) await wait(100); await wait(4500); await v.evaluate("(__film(), document.querySelector('textarea[aria-label=Message]').focus(), __hold(), 1)"); }
  /** Where the hand would press, or null when this app has no such thing. */
  at(find) { return this.view.evaluate(`(() => { const e = ${find}; if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); }
  async click(find) { const p = await this.at(find); if (p) await this.view.click(...p); return !!p; }
  /** Two steps of 1/60 s, then what is seen; without a picture where only the way there is tried. */
  async picture(seen) { await this.view.evaluate("__next()"); await this.view.evaluate("__next()"); return seen && new Uint8Array(await (await this.view.screenshot()).arrayBuffer()); }
}
console.log("building", name); await build(main, `${tmp}/a`); await build(ours, `${tmp}/b`);
const sides = [new Side("today", `${tmp}/a`), new Side("new", `${tmp}/b`)]; for (const s of sides) await s.open();
// The two names over the pictures.
const head = new Bun.WebView({ width: W, height: 40 }); await head.navigate(`data:text/html,${encodeURIComponent(`<meta charset=utf-8><body style="margin:0;background:#000;color:#B9C4BF;font:500 13px system-ui;display:grid;grid-template-columns:1fr 1fr;height:40px;align-items:center;text-align:center"><style>small{font-size:10px;font-weight:400;color:#7d8984;margin-left:6px}</style><span>Today's app <small>${A}</small></span><span>The new design <small>${B}</small></span>`)}`); await wait(300); await Bun.write(`${tmp}/head.png`, await head.screenshot()); head.close();
const film = `${out}/${name}.mp4`, p = TRY ? [] : [0, 1].map((i) => Bun.spawn(["ffmpeg", "-v", "error", "-y", "-f", "image2pipe", "-framerate", "30", "-c:v", "png", "-i", "-", "-vf", `scale=${W}:${H}:flags=area`, "-c:v", "libx264", "-crf", "12", "-preset", "ultrafast", "-pix_fmt", "yuv420p", `${tmp}/${i}.mp4`], { stdin: "pipe" }));
let n = 0; const wrong = [];
const roll = async (seconds, stop) => { for (let i = 0; i < seconds * 30; i++) { const two = await Promise.all(sides.map((s) => s.picture(!TRY))); for (const [k, q] of p.entries()) { q.stdin.write(two[k]); await q.stdin.flush(); } n++; if (stop && i % 3 === 0 && (await Promise.all(sides.map((s) => s.view.evaluate(stop)))).every(Boolean)) return true; } if (stop) wrong.push(`not reached on both sides: ${stop}`); return false; };
const still = async (what) => { for (const [k, s] of sides.entries()) await Bun.write(`${tmp}/s${k}.png`, await s.view.screenshot()); await Bun.$`ffmpeg -v error -y -i ${tmp}/s0.png -i ${tmp}/s1.png -i ${tmp}/head.png -filter_complex ${`[0]scale=${W}:${H}:flags=area[a];[1]scale=${W}:${H}:flags=area[b];[a][b]hstack[c];[2]scale=${2 * W}:-1[h];[h][c]vstack`} ${out}/${name}-${what}.png`; console.log("picture", what, "at", (n / 30).toFixed(1), "s"); };
/** Both chats stand at their newest line, or the comparison is not one. */
const END = `(() => { const b = document.querySelector(".chat-open:not([hidden]) .scroll") ?? document.querySelector(".scroll"); return Math.round(b.scrollHeight - b.scrollTop - b.clientHeight); })()`;
const atEnd = async (what) => { for (const s of sides) { const left = await s.view.evaluate(END); if (left > 2) wrong.push(`${s.name}, ${what}: ${left} px away from the newest line`); } };
const both = async (what, act) => { for (const s of sides) if (!(await act(s))) console.log(`${s.name} has nothing for: ${what}`); };
const YES = `[...document.querySelectorAll(".dialog button")].find((b) => /^(Yes|Approve|Allow)/.test(b.textContent.trim()) && !/session/i.test(b.textContent))`;

await roll(1.2); await still("1-start");
for (const c of "Compare the three bond funds and write one page for Thursday.") { for (const s of sides) await s.view.press(c === " " ? "Space" : c); await roll(1 / 30); }
await roll(.4); for (const s of sides) await s.view.press("\r"); await roll(6);
await roll(5, `(() => { const f = document.querySelector(".frame"); return !f || f.dataset.view === "work" && !f.hasAttribute("data-alone") && !document.documentElement.dataset.passage; })()`); await still("2-steps"); // when everything stands
await roll(20, `!!(${YES})`); await roll(1.6); await still("3-question"); await both("Yes", (s) => s.click(YES));
await roll(14, "!!window.__over"); await roll(3); await atEnd("done"); await still("4-done");
await both("a border that moves by keys", (s) => s.view.evaluate(`(() => { const e = document.querySelector("[role=separator]"); if (!e) return false; e.focus(); return true; })()`));
for (let i = 0; i < 5; i++) { for (const s of sides) if (await s.view.evaluate(`document.activeElement?.getAttribute("role") === "separator"`)) await s.view.press("\uF703", { modifiers: ["Shift"] }); await roll(.12); } await roll(.8); await atEnd("the border moved"); await still("5-border");
await both("the chat alone", (s) => s.click(`document.querySelector("[data-testid=focus-button]")`)); await roll(1.8); await atEnd("the chat alone"); await still("6-chat-alone"); await both("and back", (s) => s.click(`document.querySelector("[data-testid=focus-button]")`)); await roll(2.2);
for (const q of p) { q.stdin.end(); await q.exited; }
if (!TRY) await Bun.$`ffmpeg -v error -y -i ${tmp}/0.mp4 -i ${tmp}/1.mp4 -loop 1 -framerate 30 -i ${tmp}/head.png -filter_complex ${`[0][1]hstack[c];[2]scale=${2 * W}:80[h];[h][c]vstack=shortest=1`} -c:v libx264 -crf 19 -preset medium -pix_fmt yuv420p -movflags +faststart ${film}`;
for (const s of sides) { const e = await s.view.evaluate("JSON.stringify(__errs)"); if (e !== "[]") wrong.push(`${s.name}: ${e}`); s.view.close(); s.server.stop(true); }
await Bun.$`rm -rf ${tmp}`; console.log(wrong.length ? `WRONG\n${wrong.join("\n")}` : "ok", TRY ? out : film, `${(n / 30).toFixed(1)} s`); process.exit(wrong.length ? 1 : 0);
