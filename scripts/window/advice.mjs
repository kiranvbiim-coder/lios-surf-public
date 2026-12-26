// What the AI that reads along told the AI: one card in the chat, live and when the chat is opened again. It is said to the AI, so nothing waits for the person.
import { rig, wait, BOX } from "./rows-lib.mjs";

const CARD = "[data-testid=advice]", HEAD = `${CARD} .k-fold-head`;
const NOTES = [{ text: "Say the date.", severity: "nit" }, { text: "Is March in it?", severity: "concern" }, { text: "The total leaves out March: averylongnamewithoutanyspacethatgoesonandonandonoverthewholelineofthecard.", severity: "blocker", advisor: "figures" }];

export const advice = (browser, at) => rig(browser, { ...at, name: "advice" }, async ({ tab, page, emit, check, shot }) => {
  await tab.fill(BOX, "Add up the year"); await tab.press("Enter", { selector: BOX }); await wait(300);
  await emit({ kind: "agentStart" }, { kind: "assistantDelta", messageId: "m1", text: "The year came to 12,400." });
  const place = () => page(`document.activeElement === document.querySelector(${JSON.stringify(BOX)})`);
  await tab.focus(BOX); await emit({ kind: "advice", notes: NOTES }); await wait(300);
  const text = await tab.text(CARD), open = () => page(`[...document.querySelectorAll(${JSON.stringify(HEAD)})].map((e) => e.ariaExpanded).join()`);
  check((await tab.count(CARD)) === 1 && text.includes("1 to put right, 1 worth a look, 1 small point"), `three notes said at once are not one card: "${text}"`);
  check(text.indexOf("leaves out March") < text.indexOf("Is March in it?") && text.indexOf("Is March in it?") < text.indexOf("Say the date."), "the heaviest does not stand first");
  check(text.includes("figures") && (await open()) === "true", "who said it is missing, or what has to be put right is closed");
  check(await place(), "the card takes the keyboard out of the message box");
  check(await page(`{ const c = document.querySelector(${JSON.stringify(CARD)}), r = c.getBoundingClientRect(); [...c.querySelectorAll("*")].every((e) => e.getBoundingClientRect().right <= r.right + 1); }`), "a long word stands out of the card");
  check((await page(`Math.round(document.querySelector(${JSON.stringify(`${HEAD} > span`)}).getBoundingClientRect().height)`)) < 24, "the title of the card is squeezed to a column of letters");
  await shot("open");
  // Small points alone stay closed; by mouse and by keys they open and close.
  await emit({ kind: "advice", notes: [{ text: "Shorter, please.", severity: "nit" }] }); await wait(300);
  const small = `js/[...document.querySelectorAll(${JSON.stringify(HEAD)})].at(-1)`, last = () => page(`[...document.querySelectorAll(${JSON.stringify(HEAD)})].at(-1).ariaExpanded`);
  check((await last()) === "false" && !(await page(`document.querySelector("[data-testid=transcript]").innerText`)).includes("Shorter, please."), "a small point alone stands open");
  await tab.click(small); await wait(350); check((await last()) === "true" && (await page(`document.querySelector("[data-testid=transcript]").innerText`)).includes("Shorter, please."), "a press does not open it");
  await page(`[...document.querySelectorAll(${JSON.stringify(HEAD)})].at(-1).focus(); 1`); await tab.press("Enter"); await wait(350); check((await last()) === "false", "Enter does not close it"); await shot("small");
  await emit({ kind: "assistantDelta", messageId: "m2", text: "With March it is 13,100." }, { kind: "agentEnd" }, { kind: "promptResult", id: null, status: "completed", settled: true, error: null }); await wait(500);
  check((await page(`(() => { const t = document.querySelector("[data-testid=transcript]").innerText; return t.indexOf("12,400") < t.indexOf("leaves out March") && t.indexOf("leaves out March") < t.indexOf("13,100"); })()`)), "the card does not stand between the two answers it came between");
  // The same chat opened again from its file.
  await page(`{ const own = window.__mock.handlers.start_conversation, lines = [{ role: "user", text: "Add up the year" }, { role: "assistant", text: "The year came to 12,400." }, { role: "advice", text: "", view: { notes: ${JSON.stringify(NOTES)} } }, { role: "assistant", text: "With March it is 13,100." }]; window.__mock.handlers.read_chat = () => lines; window.__mock.handlers.start_conversation = (a) => ({ ...own(a), history: a.resume ? lines : [] }); } 1`);
  if (!(await tab.count(".chat-row"))) { await tab.click("[data-testid=list-button]"); await wait(400); }
  await tab.click(`js/[...document.querySelectorAll(".chat-row .item-main")].find((b) => b.textContent.includes("Fix the report"))`); await wait(1000);
  const again = await tab.text(CARD); check((await tab.count(CARD)) === 1 && again.includes("1 to put right, 1 worth a look, 1 small point") && again.includes("leaves out March"), `opened again it says "${again}"`); await shot("again");
});
