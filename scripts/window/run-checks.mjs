// Every check of the window that needs a real page, in one command: `npm run check:window` (all) or `npm run check:window beside starts` (some).
// It serves the browser copy itself and draws it in the system's own WebKit, the engine the app's window uses, without anything on screen (Bun's WebView; macOS,
// Bun 1.4 or newer). Pictures go to $LIOS_SHOTS when that is set; LIOS_ONLY="1300 light"
// keeps only the runs whose name has these words ("|" between several). Ends with 1 when a check found something wrong.
//
// Looked for first: omp's browser (needs an omp session), Playwright and WebDriver (not installed here, and Playwright's WebKit is not the system's).
import { existsSync, mkdirSync } from "node:fs";
import { stepsOpen } from "./steps-open.mjs";
import { manyChats } from "./many-chats.mjs";
import { longChat, longHolds } from "./long-chat.mjs";
import { chatStarts } from "./chat-starts.mjs";
import { readBeside } from "./read-beside.mjs";
import { chatList } from "./chat-list.mjs";
import { keys } from "./keys.mjs";
import { atList } from "./at-list.mjs";
import { early } from "./early.mjs";
import { bar } from "./bar.mjs";
import { asks } from "./asks.mjs";
import { accounts } from "./accounts.mjs";
import { filePages } from "./file-pages.mjs";
import { battery, pressSpeed } from "./press-speed.mjs";
import { undoAsks, undoComesBack } from "./undo-asks.mjs";
import { cards, longest } from "./cards.mjs";
import { hostile } from "./hostile.mjs";
import { folder } from "./folder.mjs";
import { cardAttacks } from "./card-attacks.mjs";
import { questions } from "./questions.mjs";
import { form } from "./form.mjs";
import { models } from "./models.mjs";
import { edges } from "./edges.mjs";
import { kit } from "./kit.mjs";
import { commands } from "./commands.mjs";
import { nothingLost } from "./nothing-lost.mjs";
import { care18 } from "./care18.mjs";
import { chatCare } from "./chat-care.mjs";
import { scene } from "./scene.mjs";
import { asMain } from "./chat-presses.mjs";
import { rows } from "./rows.mjs";
import { sixScreens } from "./six-screens.mjs";
import { webSettings } from "./web-settings.mjs";
import { others, settings, suites, ways } from "./rows-pages.mjs";
import { tools } from "./rows-tools.mjs";
import { more } from "./rows-commands.mjs";
import { box as rowsBox, developer, first } from "./rows-box.mjs";
import { searchDeveloper, searchFrame, searchHome, searchManners, searchPages } from "./rows-search.mjs";
import { work } from "./rows-work.mjs";
import { greyWords, quitAsk } from "./quit-words.mjs";
import { chatMenu } from "./chat-menu.mjs";
import { planFirst } from "./plan-first.mjs";
import { advice } from "./advice.mjs";
import { timeLine } from "./time-line.mjs";
import { panel } from "./panel.mjs";
import { eventRows } from "./event-rows.mjs";
import { passage } from "./passage.mjs";
import { calmFrame, chatEnd, firstStart, frameRises, shell, start, notKnown } from "./shell.mjs";
import { breaks } from "./breaks.mjs";
import { stopGlide } from "./stop-glide.mjs";
import { pausedAsk } from "./paused-ask.mjs";
import { teamKeys, teamRefused, teamScreens, teamTwo } from "./team.mjs";
import { ownEndpoint } from "./own-endpoint.mjs";
import { helperChat } from "./helper-chat.mjs";
import { keyInMessage } from "./key-in-message.mjs";
import { several, severalAnew, severalAway, severalGone, severalHidden, severalQuiet } from "./several.mjs";
import { webTogether } from "./web-together.mjs";
import { plainWords } from "./plain-words.mjs";
import { browser } from "./tab.mjs";

// Tests go through the gate (LIOS-PI-ADVISOR/RULES.md): heavy-mac on the Mac, window-remote.sh for AWS. GitHub has its own.
if (!process.env.LIOS_GATED && !process.env.GITHUB_ACTIONS && existsSync(`${process.env.HOME}/Desktop/LIOS-PI-ADVISOR/RULES.md`)) { console.error("Not started: this check runs through the gate. Use heavy-mac or window-remote.sh (LIOS-PI-ADVISOR/RULES.md)."); process.exit(75); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shots = process.env.LIOS_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const sizes = [[640, 600], [900, 600], [1500, 950]], thirds = [[640, 600], [772, 700], [900, 600], [1024, 700], [1500, 950]];
/** One check at each size (the window has one look). */
const looks = (name, check, at = [[640, 600], [1300, 800]]) => at.flatMap(([width, height]) => ["dark"].map((theme) => [`${name}, ${width} ${theme}`, (port) => check(browser, { port, width, height, theme, shots })]));
const CHECKS = {
  endpoint: looks("own endpoint", ownEndpoint, [[640, 600], [1300, 800]]),
  pausedask: looks("paused and asked", pausedAsk, [[640, 600]]),
  team: looks("team", teamScreens),
  teamrefused: looks("team, refused", teamRefused),
  teamkeys: looks("team, the keyboard", teamKeys),
  teamtwo: looks("team, two teams", teamTwo),
  several: looks("several chats", several),
  plainwords: looks("what goes wrong in plain words", plainWords),
  keyinmessage: looks("a key in a message", keyInMessage),
  severalgone: looks("several chats, just ended", severalGone),
  severalaway: looks("several chats, the app was ended", severalAway),
  severalhidden: looks("several chats, the window hidden", severalHidden),
  severalanew: looks("several chats, window loaded anew", severalAnew),
  severalquiet: looks("several chats, undisturbed", severalQuiet),
  stopglide: looks("Stop while it glides", stopGlide, [[640, 600], [1280, 720], [1440, 900]]),
  breaks: looks("breaks", breaks, [[640, 600], [1280, 720], [1440, 900]]),
  web: looks("searches together and sources", webTogether, [[640, 600], [1440, 900]]),
  helperchat: looks("a helper's own chat", helperChat),
  steps: [["steps", (port) => stepsOpen(browser, { port })]],
  many: [900, 640].map((width) => [`many chats, ${width}`, (port) => manyChats(browser, { port, width })]),
  long: [500, 3000, 12000].map((size) => [`long chat, ${size}`, () => longChat(browser, { size, shots })]).concat([["long chat, nothing lost", (port) => longHolds(browser, { port, shots })]]),
  longlook: [500, 3000, 12000].map((size) => [`long chat, where the time goes, ${size} (judges nothing)`, () => longChat(browser, { size, look: true })]),
  starts: [["chat starts", (port) => chatStarts(browser, { port })]],
  early: looks("before the engine", early, sizes),
  beside: looks("beside a run", readBeside, thirds),
  list: looks("chat list", chatList),
  at: looks("at", atList),
  keys: looks("keys", keys),
  form: looks("form", form, sizes),
  models: looks("models", models, sizes),
  edges: looks("edges", edges, thirds),
  kit: looks("kit", kit, sizes),
  accounts: looks("accounts and models", accounts, sizes),
  undo: looks("undo asks", undoAsks, sizes),
  undoback: looks("undo after coming back", undoComesBack),
  filepages: looks("files as their first pages", filePages, [[640, 600], [1300, 800]]),
  battery: looks("calm while the battery is saved", battery, [[1300, 800]]),
  pressspeed: looks("how fast a press is drawn", pressSpeed),
  folder: looks("folder", folder, [[640, 600], [1024, 700], [1300, 800]]),
  cards: looks("cards", cards, [[640, 600], [1024, 700], [1300, 800]]),
  asks: looks("a question and what waits", asks, [[640, 600], [1280, 720], [1440, 900]]),
  attacks: [["card attacks", (port) => cardAttacks(browser, { port })]],
  longest: looks("longest commands", longest, [[640, 600], [772, 700], [1024, 700], [1440, 900]]),
  hostile: looks("a hostile form", hostile),
  questions: looks("questions", questions, [[640, 600], [1024, 700], [1300, 800]]),
  lost: looks("nothing lost", nothingLost),
  care: looks("chat care", chatCare),
  care18: looks("care of 18", care18),
  quit: looks("quit while it works", quitAsk),
  words: looks("grey words", greyWords),
  menu: looks("menu of the chat", chatMenu),
  advice: looks("the AI that reads along", advice),
  planfirst: looks("plan first, and a job beside the chat", planFirst),
  timeline: looks("the time line of a run", timeLine),
  panel: looks("every page of the panel", panel, [[640, 600], [900, 700], [1300, 820]]),
  events: eventRows.flatMap(([name, check]) => looks(`events of the engine, ${name}`, check)),
  six: looks("six settings screens", sixScreens),
  websettings: looks("web page of the settings", webSettings),
  rows: [["rows of the map", rows], ["rows, settings", settings], ["rows, Suites and companies", suites], ["rows, the other pages", others], ["rows, modes, usage and tasks", ways], ["rows, the parts of More", tools], ["rows, commands of 21", more], ["rows, the message box", rowsBox], ["rows, Developer mode", developer], ["rows, first start and Windows", first], ["rows, the work", work], ["rows, the search, how it behaves", searchManners], ["rows, the search, the chat and the frame", searchFrame], ["rows, the search, pages and commands", searchPages], ["rows, the search, Developer mode", searchDeveloper], ["rows, the search, Home", searchHome]].flatMap(([name, check]) => looks(name, check)),
  search: ["how it behaves", "the chat and the frame", "pages and commands", "Developer mode", "Home"].flatMap((part, i) => looks(`the search, ${part}`, [searchManners, searchFrame, searchPages, searchDeveloper, searchHome][i])),
  scene: [["scene", (port) => scene(browser, { port, shots })]],
  passage: [[1100, 700], [1440, 900]].map(([width, height]) => [`passage, ${width}, waits for its cure`, (port) => passage(browser, { port, width, height, shots })]),
  shell: [...[[640, 600], [770, 700], [772, 700], [900, 700], [1024, 700], [1440, 900]].map(([width, height]) => [`shell, ${width}`, (port) => shell(browser, { port, width, height, shots })]), ["shell, first start", (port) => firstStart(browser, { port, shots })], ...[[640, 600], [1024, 700], [1440, 900]].map(([width, height]) => [`shell, start ${width}`, (port) => start(browser, { port, width, height, shots })]), ["shell, frame", (port) => frameRises(browser, { port, shots })], ...[640, 772, 1024, 1440].map((width) => [`shell, end of the chat ${width}`, (port) => chatEnd(browser, { port, width })]), ...[640, 772, 1024, 1440].map((width) => [`shell, unknown ${width}`, (port) => notKnown(browser, { port, width, shots })]), ["shell, calm frame", (port) => calmFrame(browser, { port })]],
  commands: [["commands", (port) => commands(browser, { port })]],
  presses: [["every press in the chat as in main", (port) => asMain(port)]],
  bar: looks("controls and header", bar, [[640, 600], [772, 700], [900, 600], [1024, 700], [1300, 800], [1500, 950]]),
};

const wanted = process.argv.slice(2);
const unknown = wanted.filter((name) => !CHECKS[name]);
if (unknown.length) { console.error(`No check is called ${unknown.join(", ")}. There are: ${Object.keys(CHECKS).join(", ")}.`); process.exit(2); }
if (!globalThis.Bun?.WebView) { console.error("Run this with Bun 1.4 or newer: npm run check:window"); process.exit(2); }

const port = Number(process.env.LIOS_WINDOW_PORT ?? 1474);
const server = Bun.spawn(["node_modules/.bin/vite", "--port", String(port), "--strictPort", "--host", "127.0.0.1"], { cwd: new URL("../..", import.meta.url).pathname, stdout: "ignore", stderr: "inherit" });
let bad = 0;
try {
  for (const end = Date.now() + 30000; ; await wait(200)) {
    if (server.exitCode !== null) throw new Error(`port ${port} could not be served`);
    if (await fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok, () => false)) break;
    if (Date.now() > end) throw new Error("the page was not served within 30 seconds");
  }
  { // In other letters every width, break and edge is another one: nothing is judged then.
    const tab = await browser.open({ name: "letters", url: `http://127.0.0.1:${port}/?mock`, viewport: { width: 900, height: 600 } });
    const missing = await tab.evaluate(`(async () => { await Promise.all(["Inter Variable", "JetBrains Mono Variable"].map((f) => document.fonts.load('400 14px "' + f + '"', "Abc").catch(() => {}))); await document.fonts.ready; const there = [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, "")); return ["Inter Variable", "JetBrains Mono Variable"].filter((f) => !there.includes(f)).join(" and "); })()`);
    await tab.close(); if (missing) throw new Error(`the window is not drawn in its own letters: ${missing} did not load, so nothing was checked`);
  }
  for (const [name, run] of (wanted.length ? wanted : Object.keys(CHECKS).filter((key) => key !== "longlook")).flatMap((key) => CHECKS[key]).filter(([name]) => (process.env.LIOS_ONLY ?? "").split("|").some((words) => name.includes(words)))) {
    const started = Date.now();
    const wrong = await run(port).catch((e) => [`stopped: ${e}`]);
    bad += wrong.length;
    console.log(`${wrong.length ? "WRONG" : "ok   "} ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)${wrong.map((w) => `\n      ${w}`).join("")}`);
  }
} catch (e) { bad++; console.error(String(e)); }
finally { server.kill(); }
process.exit(bad ? 1 : 0);
