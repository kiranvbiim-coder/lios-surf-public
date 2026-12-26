// The team's screens inside LiOS-Surf, scene by scene: the way in, every screen, every state. Is all of it on the screen, readable, and in our look?
import { profile } from "./places.mjs";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** What is cut off or too small to hit; and which words stand there. */
const LOOK = `(() => { const box = document.querySelector(".teampart"); if (!box) return JSON.stringify({ bad: ["the team is not there"], text: "" });
  const w = box.getBoundingClientRect(), bad = [], shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden" && +getComputedStyle(e.closest(".tools") ?? e).opacity > 0;
  if (box.scrollWidth > box.clientWidth + 1) bad.push("wider than its place: " + box.scrollWidth + " in " + box.clientWidth);
  for (const e of box.querySelectorAll("button, input, textarea, h1, h2, h3, p")) { if (!shown(e) || e.closest(".k-tabs, [popover]")) continue; const r = e.getBoundingClientRect(); if (!r.width) continue;
    if (r.right > w.right + 1 || r.left < w.left - 1) bad.push("out at the side: " + (e.innerText || e.placeholder || e.getAttribute("aria-label")).slice(0, 40));
    if (e.tagName === "BUTTON" && r.height < 24) bad.push("too low to hit (" + Math.round(r.height) + "): " + (e.innerText || e.getAttribute("aria-label")).slice(0, 40)); }
  const font = getComputedStyle(box.querySelector(".team")).fontFamily; if (font !== getComputedStyle(document.body).fontFamily) bad.push("another font: " + font);
  return JSON.stringify({ bad: [...new Set(bad)], text: box.innerText }); })()`;

/** Scene, tab, what is pressed there, words that must be there. */
const SCENES = [
  ["off", null, [], ["Start a team", "I have an invitation"]],
  ...["asking", "unreachable", "answer", "answer_over", "same_wifi", "numbers", "entering", "failed"].map((s) => [`start:${s}`, null, [], s === "numbers" ? ["1234 5678 9012"] : []]),
  ["normal", "Messages", ["Shop opening"], ["The printer sends"]], ["normal", "Tasks", [], ["Book the electrician"]], ["normal", "People", [], ["Priya Nair", "Ravi"]],
  ["alone", "Messages", [], []], ["alone", "People", [], []], ["member", "People", [], []], ["twins", "People", [], []], ["crowded", "People", [], []],
  ["claim", "Messages", [], []], ["claimed", "Messages", [], []], ["offline", "Messages", ["Shop opening"], []], ["main_off", "Messages", ["Shop opening"], []], ["disk_full", "Messages", ["Shop opening"], []], ["failure", "Messages", ["Shop opening"], []],
  ["many", "People", [], []], ["out", null, [], []], ["two", "Messages", [], []],
  // What someone has to understand who knows nothing of computers: inviting, who is in, taking out, going, going on alone.
  ["normal", "People", ["Invite someone"], []], ["normal", "People", ["Check who it is"], []], ["normal", "People", ["Asha Rao"], []], ["member", "People", ["Leave this team"], ["Stay in the team"]], ["restored", "Messages", ["I am the only one in this team"], ["Go on alone?", "never find together again"]], ["stuck", "Messages", ["Put it in order"], ["Put your team's words in order again?", "Every word is kept."]],
  ["first", "Messages", [], ["FileVault is off"], ["Should messages still arrive"]], ["first", "Messages", ["Not now"], ["Shop opening"], ["FileVault is off"]],
  ["rescue", null, [], ["Your rescue key", "LiOS keeps no copy"]], ["rescue", null, ["Do it later"], ["Your rescue key is not kept safe yet."]], ["rescue", null, ["Print", "type:WRONG1"], ["That is not the end of your key"]], ["rescue", null, ["Print", "type:Q7RZ4K", "Next"], ["Shop opening"], ["rescue key"]],
  ["making", null, [], ["Your team is being made"], ["Start a team", "I have an invitation"]],
  ["off", null, ["Start a team"], []], ["off", null, ["I have an invitation"], []],
  ["at:starting", null, [], ["Opening your team"]], ["at:keys", null, [], ["Try again"]], ["at:again", null, [], ["Try again"]], ["at:broken", null, [], ["Try again"]], ["damaged", null, [], ["Repair"]],
  // The team's documents.
  ["normal", "Documents", [], ["Launch plan", "The whole team", "1 proposal waits", "Not shared yet", "You are no longer in these"]], ["docs_none", "Documents", [], ["No documents yet", "New document"]], ["docs_failed", "Documents", [], ["Your documents didn't open", "Try again"]],
  ["normal", "Documents", ["New document"], ["Who can read and write it?", "Only people I choose"]],
  ["normal", "Documents", ["Launch plan"], ["We open the new shop", "Saved for everyone"]], ["normal", "Documents", ["Launch plan", "AI (1)"], ["Take it", "Leave it out", "we borrow two from Mehta"]], ["normal", "Documents", ["Launch plan", "Share"], ["This document belongs to the whole team"]],
  ["normal", "Documents", ["Launch plan", "History", "See how it was"], ["How it was then", "Back to the list"]], ["normal", "Documents", ["Rota for March"], ["Some of your words were not added", "Copy the words"]], ["normal", "Documents", ["Supplier prices", "Share"], ["Take off", "Share with the whole team"]],
  // As it is today: no AI is connected to a team, so no button promises one.
  ["docs_noai", "Documents", ["Supplier prices"], ["History", "Share"], ["AI"]], ["docs_noai", "Documents", ["Launch plan"], ["AI (1)"]],
  // Its shared folder, on the screen People: none, all well, and everything that can be wrong with it.
  ["folder:none", "People", [], ["Shared folder", "Use a shared folder"]], ["folder:none", "People", ["Use a shared folder"], ["Share it with everybody in the team", "Choose the folder"]], ["folder:ok", "People", [], ["Also used by Priya Nair", "Not seen there yet: Ravi"]], ["folder:ok", "People", ["Stop using it"], ["Stop using the shared folder on this computer?", "Keep it"]],
  ["folder:away", "People", [], ["The shared folder is not there", "LiOS goes on looking for it"]], ["folder:full", "People", [], ["There is no room in the shared folder"]], ["folder:emptied", "People", [], ["Most files are gone from the shared folder", "Write everything again"]],
  ["folder:foreign", "People", [], ["This folder belongs to another team"], ["Also used by"]], ["folder:lost", "People", [], ["A file is lost", "Ask Ravi what is missing"]], ["folder:access", "People", [], ["Take Vikram's access to the shared folder away", "I have done it"]],
];
export async function teamScreens(browser, { port, width, height, shots }) {
  const wrong = [];
  for (const [n, [scene, tabName, presses, words, gone = []]] of SCENES.entries()) {
    const at = `${scene}${tabName ? ` ${tabName}` : ""}${presses.length ? `, ${presses[0]}` : ""}`, tab = await browser.open({ name: `team-${width}-${n}`, url: `http://127.0.0.1:${port}/?mock&team=${scene}`, viewport: { width, height } });
    try {
      await tab.waitForSelector(".chat-row", { timeout: 15000 });
      if (scene === "normal" && tabName === "Messages" || scene === "off") { // the way a person goes
        await wait(2500); if (!(await tab.count(".side-foot"))) await tab.click("[data-testid=list-button]"); await wait(400);
        if (scene === "off") { await profile(tab, "Work with other people"); }
        else await profile(tab, "Your team");
      } else await tab.evaluate(`window.__mock.openTeam(); 1`);
      await tab.waitForSelector(".teampart", { timeout: 8000 }); await wait(500);
      if (tabName && tabName !== "Messages") await tab.click(`xpath/.//*[@role="tab"][starts-with(., "${tabName}")]`);
      for (const p of presses) { await wait(200); if (p.startsWith("type:")) { await tab.fill(".rescue input", p.slice(5)); continue; } const button = `[...document.querySelectorAll(".teampart button")].find((b) => b.getClientRects().length && b.innerText.includes(${JSON.stringify(p)}))`; for (let i = 0; i < 40 && !(await tab.evaluate(`!!${button}`)); i++) await wait(100); await tab.click(`js/${button}`); }
      await wait(500);
      for (let i = 0; i < 25 && !(await tab.evaluate(`${JSON.stringify(words)}.every((w) => document.querySelector(".teampart")?.innerText.includes(w))`)); i++) await wait(100); // an open document comes from the disk
      const { bad, text } = JSON.parse(await tab.evaluate(LOOK));
      for (const b of bad) wrong.push(`${at}: ${b}`);
      for (const w of words) if (!text.includes(w)) wrong.push(`${at}: "${w}" is not there`);
      for (const w of gone) if (text.includes(w)) wrong.push(`${at}: "${w}" is still there`);
      if (shots) await tab.screenshot({ path: `${shots}/team-${width}-${String(n).padStart(2, "0")}-${at.replace(/\W+/g, "-")}.png` });
      if (scene === "rescue" && !presses.length && tab.view.cdp) { // the sheet of paper: only the key, black on white, all of it
        await tab.view.cdp("Emulation.setEmulatedMedia", { media: "print" }); await wait(300);
        const sheet = JSON.parse(await tab.evaluate(`(() => { const p = document.querySelector(".rescue-paper"), r = p.getBoundingClientRect(), svg = p.querySelector("svg")?.getBoundingClientRect(), pre = p.querySelector("pre"); return JSON.stringify({ others: [...document.querySelectorAll("button, input, h1, canvas")].filter((e) => e.getClientRects().length).length, at: Math.round(r.top), wide: Math.round(r.width), qr: Math.round(svg?.width ?? 0), key: pre.innerText.replace(/\\s/g, "").length, cut: pre.scrollWidth > innerWidth, ground: getComputedStyle(document.body).backgroundColor }); })()`));
        if (sheet.others || sheet.qr < 200 || sheet.key < 400 || sheet.cut) wrong.push(`${at}: the paper is not right: ${JSON.stringify(sheet)}`);
        if (shots) await tab.screenshot({ path: `${shots}/team-${width}-paper.png` });
        await tab.view.cdp("Emulation.setEmulatedMedia", { media: "" }); await wait(200);
      }
      if (await tab.count(".teampart dialog[open]")) { // it holds every press until it is closed; closing it leaves the team where it was
        await tab.click(`js/document.querySelector(".teampart dialog[open] header button")`); await wait(300); if (await tab.count(".teampart dialog[open]")) wrong.push(`${at}: the question does not close`); }
      await tab.click("text/Back to your chats"); await wait(200);
      if (await tab.count(".teampart")) wrong.push(`${at}: the way back does not lead back`);
    } catch (e) { wrong.push(`${at}: ${String(e).slice(0, 160)}`); } finally { await tab.close?.(); }
  }
  return [...wrong, ...await documentWorks(browser, { port, width, height })];
}

/** An open document does what it says: what is typed stands in it, a proposal is taken, somebody else's words are taken out, and it goes back to how it was. */
async function documentWorks(browser, { port, width, height }) {
  const wrong = [], tab = await browser.open({ name: `team-doc-${width}`, url: `http://127.0.0.1:${port}/?mock&team=normal`, viewport: { width, height } }), page = (e) => tab.evaluate(e);
  const press = async (words, of = "document.querySelector('.teampart')") => { const button = `[...(${of})?.querySelectorAll("button") ?? []].find((b) => b.getClientRects().length && b.innerText.trim().startsWith(${JSON.stringify(words)}))`; for (let i = 0; i < 40 && !(await page(`!!${button}`)); i++) await wait(100); await tab.click(`js/${button}`); await wait(400); };
  const until = async (words, there, what) => { for (let i = 0; i < 30; i++) { if ((await page(`document.querySelector(".teampart .ProseMirror")?.textContent ?? ""`)).includes(words) === there) return; await wait(100); } wrong.push(`document: ${what}`); };
  const aside = async (name) => { if (await tab.count(".teampart .pane")) await press("Close", "document.querySelector('.teampart .pane')"); await press(name); }, step = (words) => `[...document.querySelectorAll(".teampart .hist > li")].find((l) => l.innerText.includes(${JSON.stringify(words)}))`;
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 }); await page(`window.__mock.openTeam(); 1`); await tab.waitForSelector(".teampart", { timeout: 8000 }); await wait(500);
    await press("Documents"); await press("Launch plan"); await until("Priya writes the invitations.", true, "it does not open");
    await tab.click(`js/[...document.querySelectorAll(".teampart .ProseMirror p")].find((p) => p.textContent.startsWith("Ravi books"))`); await tab.press("X"); await tab.press("Y"); await until("XY", true, "what is typed does not stand in it");
    await aside("AI"); await press("Take it"); await until("we borrow two from Mehta", true, "the proposal is not taken");
    if (!(await page(`document.querySelector(".teampart .pane").innerText`)).includes("Taken in by you")) wrong.push("document: nobody says that the proposal is taken");
    await aside("History"); await press("Take this out", step("a Thursday")); await until("a Thursday", false, "somebody else's words are not taken out");
    await press("See how it was", step("Ravi does it on Monday")); await press("Go back to this"); await press("Go back to this", "document.querySelector('.teampart .pane .ask')"); await until("XY", false, "it does not go back"); await until("Mehta", false, "the AI's words stay after going back"); await wait(300);
    if ((await page(`document.querySelector(".teampart").innerText`)).includes("That didn't work")) wrong.push("document: going back says that it didn't work");
  } catch (e) { wrong.push(`document: ${String(e).slice(0, 160)}`); } finally { await tab.close?.(); }
  return wrong;
}

/** Making a team is refused: the page waits, then says why, and what was typed is still there (24 Dec 2026: nothing was said at all). */
export async function teamRefused(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `team-refused-${width}`, url: `http://127.0.0.1:${port}/?mock&team=off`, viewport: { width, height } }), page = (e) => tab.evaluate(e);
  const seen = () => page(`document.querySelector(".teampart").innerText`), press = (words) => tab.click(`js/[...document.querySelectorAll(".teampart button")].find((b) => b.getClientRects().length && b.innerText.includes(${JSON.stringify(words)}))`);
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`window.__mock.openTeam(); 1`); await tab.waitForSelector(".teampart", { timeout: 8000 }); await wait(500);
    await press("Start a team"); await wait(300);
    await tab.fill(".teampart form label:nth-of-type(1) input, .teampart form input", "Asha"); await page(`[...document.querySelectorAll(".teampart form input")][1].id = "own-name"; 1`); await tab.fill("#own-name", "Quinn");
    await press("Start the team"); await wait(400);
    check((await seen()).includes("Your team is being made") && !(await page(`[...document.querySelectorAll(".teampart form")].some((f) => f.getClientRects().length)`)), `while it is made the page shows: ${await seen()}`);
    await wait(1200);
    const after = await seen();
    check(after.includes("nothing is made here") && !after.includes("being made"), `after a refusal the page says: ${after}`);
    check(await page(`[...document.querySelectorAll(".teampart form input")].map((i) => i.value).join()`) === "Asha,Quinn", "what was typed is gone");
    if (shots) await tab.screenshot({ path: `${shots}/team-refused-${width}.png` });
  } catch (e) { wrong.push(String(e).slice(0, 200)); } finally { await tab.close?.(); }
  return wrong;
}

/** The keyboard belongs to the team while it is open: nothing typed there reaches the AI's box, and no key answers a question of the AI that lies under it. */
export async function teamKeys(browser, { port, width, height }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `team-keys-${width}`, url: `http://127.0.0.1:${port}/?mock&team=normal`, viewport: { width, height } }), page = (e) => tab.evaluate(e), BOX = ".chat-open textarea[aria-label=Message]";
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`{ const h = window.__mock.handlers; window.__told = []; for (const n of ["send_prompt", "answer_dialog", "abort_prompt"]) { const own = h[n]; h[n] = (a) => { window.__told.push(n); return n === "send_prompt" ? new Promise(() => {}) : own?.(a) ?? null; }; } } 1`);
    await tab.click(`js/document.querySelector("[aria-label='New chat']")`); await wait(800); await tab.fill(BOX, "Price it"); await tab.press("Enter", { selector: BOX }); await wait(300);
    await page(`window.__mock.emit({ kind: "agentStart" }); document.querySelector(${JSON.stringify(BOX)}).focus(); 1`); await wait(200);
    await page(`window.__told.length = 0; window.__mock.openTeam(); 1`); await tab.waitForSelector(".teampart", { timeout: 8000 }); await wait(500);
    check(await page(`!!document.activeElement?.closest(".teampart")`), `the keyboard stays in ${await page(`document.activeElement?.tagName + " " + (document.activeElement?.getAttribute("aria-label") ?? "")`)}`);
    check(await page(`document.getElementById("page").inert`), "what lies under the team can still be reached");
    await tab.press("a"); await tab.press("Enter"); await wait(200);
    check(await page(`document.querySelector(${JSON.stringify(BOX)}).value`) === "", "a letter typed over the team landed in the AI's box");
    await page(`window.__mock.emit({ kind: "dialog", id: "d", dialog: { type: "approval", tool: "bash", detail: "Allow tool: bash\\nCommand: rm x", options: ["Approve", "Deny"], toolCallId: null, card: { undoable: false } } }); 1`); await wait(1800);
    for (const key of ["Space", "Enter", "Escape"]) { await tab.press(key); await wait(150); }
    check((await page("JSON.stringify(window.__told)")) === "[]", `keys reached the chat under the team: ${await page("JSON.stringify(window.__told)")}`);
    check((await page(`document.querySelector(".teampart").innerText`)).includes("waits for an answer from you"), "nobody says that the AI asks");
    await tab.click("text/See the question"); await wait(500);
    check(await page(`!document.querySelector(".teampart") && !document.getElementById("page").inert`), "after the team is closed the chat cannot be reached");
    await page("window.__mock.openTeam(); 1"); await tab.waitForSelector(".teampart", { timeout: 8000 }); await wait(300);
    await tab.click(`js/document.querySelector(".titlebar [aria-label='New chat']")`); await wait(400);
    check(await tab.count(".teampart") === 0, "New chat in the bar happens unseen under the team");
  } catch (e) { wrong.push(String(e).slice(0, 200)); } finally { await tab.close?.(); }
  return wrong;
}

/** Somebody in two teams: each shows its own rooms and words only, what is written goes to the one that is open, and what was begun in the other still stands there. */
export async function teamTwo(browser, { port, width, height, shots }) {
  const wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const tab = await browser.open({ name: `team-two-${width}`, url: `http://127.0.0.1:${port}/?mock&team=both`, viewport: { width, height } }), page = (e) => tab.evaluate(e);
  const seen = () => page(`document.querySelector(".teampart").innerText`), BOX = ".teampart textarea", WHICH = ".teampart [role=combobox][aria-label^='Which team']";
  const choose = async (name) => { await tab.click(WHICH); await wait(200); await tab.click(`js/[...document.querySelectorAll("[role=option]")].find((o) => o.innerText.includes(${JSON.stringify(name)}))`); await wait(400); };
  const open = (words) => tab.click(`js/[...document.querySelectorAll(".teampart button, .teampart [role=button], .teampart a")].find((b) => b.getClientRects().length && b.innerText.includes(${JSON.stringify(words)}))`);
  try {
    await tab.waitForSelector(".chat-row", { timeout: 15000 });
    await page(`{ const h = window.__mock.handlers, own = h.team_part_ask; window.__did = []; h.team_part_ask = (a) => { if (a.question.t === "do") window.__did.push([a.question.team, a.question.call]); return own(a); }; } window.__mock.openTeam(); 1`);
    await tab.waitForSelector(".teampart", { timeout: 8000 }); await wait(500);
    const first = "Nair Furniture"; await choose(first);
    await open("Shop opening"); await wait(400); await tab.fill(BOX, "half a sentence"); await wait(200);
    check((await seen()).includes("The printer sends"), "the first team does not show its words");
    await choose("Chess club"); if (shots) await tab.screenshot({ path: `${shots}/team-two-${width}.png` });
    const there = await seen(); check(!/Shop opening|The printer sends|Priya/.test(there), `the second team shows words of the first: ${there.slice(0, 300)}`);
    check(!(await page(`[...document.querySelectorAll(${JSON.stringify(BOX)})].some((b) => b.value.includes("half a sentence"))`)), "what was begun in the first team stands in the second");
    await page("window.__did.length = 0; 1");
    await open("Everyone"); await wait(400);
    await tab.fill(BOX, "e2 to e4"); await tab.press("Enter", { selector: BOX }); await wait(400);
    const did = JSON.parse(await page("JSON.stringify(window.__did)")); check(did.some(([team, call]) => team === "two" && call === "send") && did.every(([team]) => team === "two"), `what was written in the second team went to: ${JSON.stringify(did)}`);
    await choose(first); if (!(await tab.count(BOX))) { await open("Shop opening"); await wait(300); }
    check((await page(`document.querySelector(${JSON.stringify(BOX)}).value`)) === "half a sentence", "what was begun in the first team is gone"); check(!(await seen()).includes("e2 to e4"), "the first team shows words of the second");
  } catch (e) { wrong.push(String(e).slice(0, 300)); } finally { await tab.close?.(); }
  return wrong;
}
