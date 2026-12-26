// "Same presses": every page of the window, every control on it and on what it opens, pressed by mouse and by keyboard, in main's own window and in this one, with the same practice data.
// What a press does is what the host is asked for, what is shown afterwards that was not there before, and whether the page is still open. The two must be the same.
//   bun scripts/window/same-presses.mjs [--only page,page]            compares this folder with tests/pages/presses-as-main.json; ends with 1 when something differs
//   scripts/window/pages-as-main.sh [commit]                          writes that file from main's own code (in a copy)
//   bun scripts/window/same-presses.mjs --write <folder> <file>       the same, for a folder that stands already
// A control that is gone, has no name, is switched off, does nothing or does something else is a line "WRONG". What was changed on purpose stands in ORDERED, with who ordered it.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Page, serve, wait } from "./webview.mjs";

const BOX = "textarea[aria-label=Message]";
/** The pages, and how one comes there: the same typed command or the same words in both windows. */
const PAGES = {
  "list of chats": { root: ".sidebar" },
  settings: { type: "/settings", /** Several hundred controls: one that stands under several is pressed under the first. */ wide: true }, account: { type: "/login" }, suites: { type: "/modules" }, library: { press: "text/Library" }, git: { type: "/git" },
  skills: { type: "/skills" }, servers: { type: "/mcp" }, files: { press: "[data-testid=files-button], .files-button, text/Files" },
  "all chat tools": { type: "/goal" }, tree: { type: "/tree" }, branch: { type: "/branch" },
};
/** Where a page stands: main draws sheets and a pane at the right, this window a page or a tab in the frame. */
const ROOTS = ["[role=dialog]:not(.k-pop *)", ".modal", ".sp", ".stage .k-page", ".popup", ".pane.right", "aside.files", ".stage-body"];
/** Changed on purpose: page → what main shows → what stands for it here, or null where it went on purpose; and whose word that was. */
const ORDERED = JSON.parse(readFileSync(new URL("../../tests/pages/ordered.json", import.meta.url), "utf8"));

const IN_PAGE = `{ const shown = (e) => { if (!e.getClientRects().length) return false; const s = getComputedStyle(e); return s.visibility !== "hidden" && !e.closest("[inert]"); };
  const flat = (t) => (t ?? "").replace(/\\s+/g, " ").trim();
  const nameOf = (e) => flat(e.getAttribute("aria-label") || (e.labels?.length ? e.labels[0].innerText : "") || (e.getAttribute("aria-labelledby") ? document.getElementById(e.getAttribute("aria-labelledby"))?.innerText : "") || (e.matches("input, textarea, select") ? "" : e.innerText) || e.getAttribute("title") || e.getAttribute("placeholder"));
  const kindOf = (e) => { const r = e.getAttribute("role"), t = e.type; if (e.tagName === "SELECT" || r === "combobox") return "list"; if (r === "switch" || t === "checkbox" || r === "checkbox" || r === "menuitemcheckbox") return "switch"; if (t === "radio" || r === "radio" || r === "menuitemradio") return "one of"; if (e.matches("textarea, input")) return "field"; return "button"; };
  const words = (e) => { let n = nameOf(e); if (kindOf(e) === "list") n = n.replace(/: .*$/, "").split("\\n")[0]; return n.replace(/\\d{1,2}:\\d\\d(:\\d\\d)?/g, "·").replace(/…$|\\.\\.\\.$/, "").toLowerCase().slice(0, 90); };
  const root = (sel) => sel ? document.querySelector(sel) : ${JSON.stringify(ROOTS)}.map((s) => [...document.querySelectorAll(s)].filter(shown).at(-1)).find(Boolean) ?? null;
  const parts = (sel) => [root(sel), ...[...document.querySelectorAll(".k-pop, [role=menu], .menu")].filter((m) => shown(m) && !root(sel)?.contains(m))].filter(Boolean);
  const all = (sel) => parts(sel).flatMap((r) => [...r.querySelectorAll("button, a[href], input, textarea, select, summary, [role=switch], [role=tab], [role=menuitem], [role=menuitemradio], [role=combobox]")]).filter((e, i, a) => shown(e) && a.indexOf(e) === i && e.type !== "hidden" && e.type !== "file");
  window.__same = {
    controls: (sel) => { const out = {}; for (const e of all(sel)) { const k = kindOf(e) + " " + words(e), c = out[k] ??= { n: 0, off: 0 }; c.n++; if (e.disabled || e.getAttribute("aria-disabled") === "true") c.off++; if (kindOf(e) === "switch" || kindOf(e) === "one of") c.on = (c.on ?? "") + ((e.checked ?? (e.getAttribute("aria-checked") === "true")) ? "1" : "0"); } return out; },
    find: (sel, key) => all(sel).find((e) => kindOf(e) + " " + words(e) === key && !e.disabled) ?? null,
    place: (sel, key) => { const e = window.__same.find(sel, key); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getClientRects()[0], x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y); return { x, y, covered: !(top && (e.contains(top) || top.closest("label")?.control === e || top.contains(e) && top.tagName === "LABEL")) }; },
    focus: (sel, key) => { const e = window.__same.find(sel, key); e?.focus(); return !!e && document.activeElement === e; },
    /** What stands over or beside the chat: a sheet, a page, a tab; by its name. */
    top: () => { const e = [...document.querySelectorAll(".modal, .sp, .stage .k-page, [role=dialog]:not(.k-pop)")].filter(shown).at(-1); if (e) return flat(e.getAttribute("aria-label") || e.querySelector("h2")?.innerText).toLowerCase().replace("&", "and"); const t = [...document.querySelectorAll(".stage-tab[aria-selected=true], aside [role=tab][aria-selected=true], .pane [role=tab][aria-selected=true]")].filter(shown).at(-1); return t ? "tab " + words(t).replace(/ \\d+$/, "") : document.querySelector("aside.files") && shown(document.querySelector("aside.files")) ? "tab files" : ""; },
    /** A list or menu that is still open: what lies under it cannot be pressed, as for a person. */ popped: () => [...document.querySelectorAll(".k-pop, [role=listbox], [role=menu]")].some(shown), text: (sel) => flat(parts(sel).map((r) => r.innerText).join(" ")).length, open: (sel) => !!root(sel),
    calls: () => window.__mock.calls.splice(0).map((c) => [c.cmd, JSON.stringify(c.args ?? {}, (k, v) => (k === "onEvent" || k === "handler" || k === "channel" ? undefined : v))]),
  }; } 1`;
/** What only reads: a window may ask for it oftener or less often. */
const READS = /^(modules_waiting|session_stats|needs_model|demo_|module_activity|library_view|list_get_|read_|load_|find_|search_|plugin:event|session_view|account_(cards|usage|list|resets|choices)|setting_overrides|.*_(status|state|info|list|overview|counts?|choices|view|log|diff|usage)$|can_|has_|is_|git_(status|log|diff|branches|show)|project_files|about|engine_command .*"get_|app_)/;

class Window {
  static again = 0;
  constructor(port, page) { this.port = port; this.page = page; }
  static async open(port) {
    const view = new Bun.WebView({ width: 1300, height: 850, ...(process.platform === "darwin" ? {} : { backend: { type: "chrome", argv: ["--no-sandbox", "--disable-gpu", "--disable-3d-apis"] } }) }), url = `http://127.0.0.1:${port}/?mock`;
    await view.navigate(url); await view.evaluate(`localStorage.clear(), localStorage.setItem("lios.opened", "1"), 1`);
    return new Window(port, new Page(view));
  }
  ask(call) { return this.page.evaluate(`JSON.stringify(window.__same.${call})`).then((t) => (t === undefined ? undefined : JSON.parse(t))); }
  /** A fresh window with this page open. */
  async start(how) {
    // The engine of the window ends by itself after many fresh starts: a new one before that, and one more try after it.
    this.starts = (this.starts ?? 0) + 1;
    if (this.starts % 25 === 0 || !(await this.page.evaluate("1").then(() => true, () => false))) { try { this.page.close(); } catch { /* it had closed itself */ } this.page = (await Window.open(this.port)).page; }
    await this.page.evaluate(`localStorage.clear(), localStorage.setItem("lios.opened", "1"), 1`);
    await this.page.view.navigate(`http://127.0.0.1:${this.port}/?mock`);
    await this.page.until("the message box", () => this.page.evaluate(`!!document.querySelector(${JSON.stringify(BOX)})`), 20000);
    await this.page.evaluate(`document.head.appendChild(Object.assign(document.createElement("style"), { textContent: "*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; transition: none !important; }" })), Element.prototype.animate = function () { return { finished: Promise.resolve(), cancel() {}, updatePlaybackRate() {} }; }, 1`);
    await this.page.evaluate(IN_PAGE); await this.page.until("the chat to be ready", () => this.page.evaluate(`!document.querySelector(${JSON.stringify(BOX)}).disabled`), 8000); await wait(120);
    this.root = how.root ?? null;
    const open = (ms) => this.page.until("the page", () => this.ask(`open(${JSON.stringify(this.root)})`), ms);
    // A press while the window is still building itself can be lost, in main's window as in ours: it is pressed again, and told at the end how often.
    const go = async () => {
      if (how.type) { await this.page.type(BOX, how.type); await wait(80); await this.page.press("Escape"); await this.page.press("Enter"); }
      if (how.press) for (const one of how.press.split(", ")) if (await this.page.mouse(one).then(() => true, () => false)) break;
    };
    for (let i = 0; ; i++) { await go(); if (await open(i < 3 ? 2000 : 9000).then(() => true, (e) => { if (i === 3) throw e; return false; })) break; Window.again++; }
    await this.rest(); await this.ask("calls()");
  }
  /** Until nothing more comes: the same controls twice, 60 ms apart. */
  async rest() { let before = ""; for (let i = 0; i < 25; i++) { const now = JSON.stringify([await this.controls(), await this.ask(`text(${JSON.stringify(this.root)})`)]); if (now === before) return; before = now; await wait(60); } }
  controls() { return this.ask(`controls(${JSON.stringify(this.root)})`); }
  async press(how, key) {
    const at = JSON.stringify(this.root), k = JSON.stringify(key);
    if (how === "mouse") {
      const p = await this.ask(`place(${at}, ${k})`); if (!p) return "is not there"; if (p.covered) return "lies under something";
      await this.page.view.click(p.x, p.y);
    } else {
      if (!(await this.ask(`focus(${at}, ${k})`))) return "takes no keyboard";
      await this.page.press(key.startsWith("list") ? "ArrowDown" : key.startsWith("switch") || key.startsWith("one of") ? "Space" : "Enter");
    }
    // The browser's own list takes the next choice with one arrow; ours opens first, then the arrow and Enter take it.
    if (key.startsWith("list")) { await wait(80); if (await this.ask("popped()")) { await this.page.press("ArrowDown"); await wait(40); await this.page.press("Enter"); } }
    await wait(60); await this.rest(); return null;
  }
}
/** One page: all it holds, and what each press does. Then what a press brought up, and what that does, three presses deep. All windows work on it together. */
async function page(wins, how) {
  await wins[0].start(how);
  const first = await wins[0].controls(), seen = new Set(Object.keys(first)), found = { "": { controls: first } }, todo = Object.keys(first).map((k) => [k]);
  // A big page in pieces, for short turns in a line: LIOS_PART=2/6 presses what hangs under every sixth place. The pieces are joined in one file.
  const [piece, pieces] = (how.wide && process.env.LIOS_PART ? process.env.LIOS_PART : "0/1").split("/").map(Number);
  const mine = (path) => path.length < 2 || [...path.slice(0, 2).join(" > ")].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % pieces === piece;
  let busy = 0;
  const names = (c) => Object.keys(c).sort().join("|");
  const parent = (path) => path.slice(0, -1).join(" > ");
  const work = async (win, there) => {
    let stands = there ? "" : null; // what is open in this window, with the controls it had at first: what hangs on the same place is pressed without a new start
    for (;;) {
      const same = todo.findIndex((p) => parent(p) === stands), path = same >= 0 ? todo.splice(same, 1)[0] : todo.shift(); if (!path) { if (!busy) return; await wait(50); continue; }
      busy++;
      const key = path.at(-1), did = {};
      try {
        for (const hand of ["mouse", "key"]) {
          if (stands !== parent(path)) { stands = null; await win.start(how); for (const step of path.slice(0, -1)) await win.press("mouse", step); stands = parent(path); }
          const before = await win.controls(); if (before[key]?.n === before[key]?.off) { did[hand] = "off"; continue; }
          await win.ask("calls()"); const stood = await win.ask("top()");
          const no = await win.press(hand, key), after = (await win.ask(`open(${JSON.stringify(win.root)})`)) ? await win.controls() : null;
          const host = (await win.ask("calls()")).map(([c, a]) => `${c} ${a}`).filter((c) => !READS.test(c)), top = await win.ask("top()"), more = after ? Object.keys(after).filter((k) => !before[k]) : [];
          did[hand] = no ?? ([host.join(" | "), top !== stood ? (top ? `opens ${top}` : "") : "", after ? "" : "closes the page", more.length ? `shows ${more.sort().join("; ")}` : ""].filter(Boolean).join(" → ") || "nothing seen");
          if (hand === "mouse" && path.length < 3) for (const k of more) { const once = how.wide ? k : [...path, k].join(" > "); if (!seen.has(once) && !seen.has(k) && mine([...path, k])) { seen.add(once); todo.push([...path, k]); } }
          if (!(!key.startsWith("list") && after !== null && top === stood && names(before) === names(after) && !(await win.ask("popped()")))) stands = null;
        }
      } catch (e) { did.mouse ??= `stopped: ${String(e).slice(0, 120)}`; did.key ??= did.mouse; stands = null; }
      found[path.join(" > ")] = did; busy--;
    }
  };
  await Promise.all(wins.map((w, i) => work(w, i === 0)));
  return Object.fromEntries(Object.entries(found).sort(([a], [b]) => (a < b ? -1 : 1)));
}
/** `keep` is told after each page what is known so far. */
export async function everything(port, only, keep = () => {}, hands = 3) {
  const names = Object.keys(PAGES).filter((p) => !only || only.includes(p)), out = {}, wins = await Promise.all(Array.from({ length: hands }, () => Window.open(port)));
  for (const name of names) {
    const began = Date.now(); out[name] = await page(wins, PAGES[name]).catch((e) => ({ "": { problem: String(e).slice(0, 200) } }));
    console.log(`      ${name}: ${Object.keys(out[name]).length - 1} pressed (${((Date.now() - began) / 1000).toFixed(0)} s)${out[name][""].problem ? ` ${out[name][""].problem}` : ""}`); keep(out);
  }
  for (const w of wins) w.page.close();
  if (Window.again) console.log(`      ${Window.again} times a page came only with the second press`);
  return out;
}
/** Which chat of the list was pressed first is chance, and its day is not its name: both sides are read without them. */
const plain = (t) => t.replace(/ \d{1,2} (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)$/, "").replace(/copy of .*$/, "copy of a chat");
/** New since 17.1: every call names the run it belongs to (ipc.rs checks it). */
const anyChat = (t) => t.replace(/"(resume|sessionId)":"(copy-of-)?s\d"/g, '"$1":"a chat"').replace(/"message":"\\n"/g, '"message":""').replace(/"entryId":"\d+"/g, '"entryId":"a place"').replace(/,?"run":\d+/g, "").replace(/\{,/g, "{");
/** Main's lines against ours, by kind: what is gone first. */
export const KINDS = ["NOT JUDGED", "REMOVED", "CANNOT BE REACHED", "DOES NOT SHOW", "SWITCHED OFF", "UNDER SOMETHING", "STANDS OTHERWISE AT FIRST", "DOES SOMETHING ELSE", "LIST OF ORDERS"];
export function compare(main, ours) {
  const wrong = [], used = new Set(), say = (kind, text) => wrong.push(`${kind}: ${text}`);
  for (const [name, was] of Object.entries(main)) {
    const is = ours[name], order = ORDERED[name] ?? {}; if (!is) { say("NOT JUDGED", `${name}: this page was not read here`); continue; }
    if (was[""].problem) { say("NOT JUDGED", `${name}: main itself could not be read: ${was[""].problem}`); continue; }
    if (is[""].problem) { say("NOT JUDGED", `${name}: ${is[""].problem}`); continue; }
    const here = (k) => { if (k in order) { used.add(`${name} ${k}`); return order[k].here; } return plain(k); };
    const every = new Map(), held = Object.fromEntries(Object.entries(is[""].controls).map(([k, c]) => [plain(k), c]));
    for (const [p, d] of Object.entries(is)) if (p) { const k = plain(p.split(" > ").at(-1)); every.set(k, [...(every.get(k) ?? []), d]); }
    for (const [k, c] of Object.entries(was[""].controls)) {
      const mine = here(k); if (mine === null) continue;
      const got = held[mine] ?? (every.has(mine) ? { n: c.n, off: c.off, on: c.on } : null);
      if (!got) { say("REMOVED", `${name}: "${k}"`); continue; }
      if (got.n < c.n) say("REMOVED", `${name}: "${k}" stands ${c.n} times in main, ${got.n} times here`);
      if (got.off > c.off) say("SWITCHED OFF", `${name}: "${k}"`);
      if (c.on !== undefined && got.on !== c.on) say("STANDS OTHERWISE AT FIRST", `${name}: "${k}" is ${got.on}, in main ${c.on}`);
    }
    for (const [path, did] of Object.entries(was)) {
      if (!path) continue;
      const k = path.split(" > ").at(-1), mine = here(k); if (mine === null || order[k]?.does) continue;
      const got = every.get(mine); if (!got) { if (!(k in was[""].controls)) say("CANNOT BE REACHED", `${name}: "${path}"`); continue; }
      for (const hand of ["mouse", "key"]) {
        if (/^stopped|^is not there/.test(did[hand])) { say("NOT JUDGED", `${name}: "${path}" by ${hand}: main ${did[hand]}`); continue; }
        // The same control can stand at two places: one of them must do what main's does, else the nearest is named.
        const parts = (t) => { const all = t.split(" → "), shows = all.find((x) => x.startsWith("shows ")); return { does: all.filter((x) => x !== shows).map((x) => anyChat(x.split(" | ").filter((c) => !/^(list_\w+|get_\w+|account_kept|setting_defs|session_\w+|stats?) \{/.test(c)).join(" | "))).filter(Boolean).join(" → "), shows: shows ? shows.slice(6).split("; ") : [] }; };
        const a = parts(did[hand]), faults = got.map((g) => {
          if (/^stopped|^is not there/.test(g[hand])) return [["NOT JUDGED", `ours ${g[hand]}`]];
          if (g[hand] === "lies under something" && did[hand] !== g[hand]) return [["UNDER SOMETHING", ""]];
          const b = parts(g[hand]), shown = b.shows.map(plain), out = [];
          for (const s of a.shows) { const h = here(s); if (h !== null && !shown.includes(h) && !held[h]) out.push(["DOES NOT SHOW", `"${s}"`]); }
          // A list of the browser itself takes no press in a window without a screen, so main's says nothing there.
          if (a.does !== b.does && !(a.does === "takes no keyboard" || a.does === "nothing seen" && !a.shows.length)) out.push(["DOES SOMETHING ELSE", `in main ${a.does || "opens something"}, here ${b.does || "opens something"}`]);
          return out;
        }).sort((x, y) => x.length - y.length)[0];
        for (const [kind, text] of faults) say(kind, `${name}: "${path}" by ${hand} ${text}`);
      }
    }
  }
  for (const [p, all] of Object.entries(ORDERED)) for (const k of Object.keys(all)) if (ours[p] && !used.has(`${p} ${k}`)) say("LIST OF ORDERS", `${p}, "${k}" is not needed any more`);
  const rank = (w) => KINDS.indexOf(w.slice(0, w.indexOf(":")));
  return wrong.sort((a, b) => rank(a) - rank(b));
}
export const byKind = (wrong) => KINDS.map((k) => `${k} ${wrong.filter((w) => w.startsWith(`${k}:`)).length}`).join(", ");

if (import.meta.main) {
  const args = process.argv.slice(2), only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null, port = Number(process.env.LIOS_WINDOW_PORT ?? 1474);
  const write = args.indexOf("--write"), root = write >= 0 ? args[write + 1] : new URL("../..", import.meta.url).pathname, server = await serve(root, port);
  let code = 0;
  try {
    // What is known of the pages before this run stays, so one page can be read again alone.
    const file = write >= 0 ? args[write + 2] : process.env.LIOS_SAME_OUT, before = file && only && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    const got = await everything(port, only, (out) => { if (!file) return; const all = { ...before }; for (const [name, got] of Object.entries(out)) all[name] = process.env.LIOS_PART && before[name] ? { ...before[name], ...got } : got; writeFileSync(file, `${JSON.stringify(all, null, 1)}\n`); });
    if (write < 0) { const wrong = compare(JSON.parse(readFileSync(new URL("../../tests/pages/presses-as-main.json", import.meta.url), "utf8")), got); console.log(wrong.length ? `${byKind(wrong)}\n${wrong.map((w) => `WRONG ${w}`).join("\n")}` : "ok    same presses"); code = wrong.length ? 1 : 0; }
  } finally { server.stop(); }
  process.exit(code);
}
