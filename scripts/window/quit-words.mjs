// Two small ways of the window: the question at Quit while the AI works, and the grey words behind the cursor.
import { rig, wait, BOX } from "./rows-lib.mjs";

/** Quit while chats are at work: said how many, asked once, and every way to close it means "not now". */
export const quitAsk = (browser, at) => rig(browser, { ...at, name: "quit" }, async ({ tab, calls, forget, tell, press, button, says, shot, check }) => {
  const ASK = "[data-testid=quit-ask]", there = () => tab.count(ASK);
  check((await tell("quit-asked", { chats: 1 })) >= 1, "nobody in the window hears that Quit was pressed"); check(await says("The AI is still working", ASK), "one chat at work is not said"); await shot("one");
  await tab.press("Escape"); await wait(300); check((await there()) === 0 && (await calls("quit_not")).length === 1 && (await calls("quit_now")).length === 0, "Escape does not mean: not now");
  await forget(); await tell("quit-asked", { chats: 2 }); check(await says("in 2 chats", ASK), "two chats at work are not said");
  await tab.press("Enter"); await wait(300); check((await calls("quit_not")).length === 1 && (await calls("quit_now")).length === 0, "Enter at once stops the work");
  for (const how of ["mouse", "keys"]) { await forget(); await tell("quit-asked", { chats: 2 }); await press(how, button("Stop it and quit", ASK)); check((await calls("quit_now")).length === 1, `Stop it and quit by ${how} does nothing`); }
});

export const greyWords = (browser, at) => rig(browser, { ...at, name: "words", before: `localStorage.setItem("lios.history", JSON.stringify(["Please check the totals of the last quarter against the bank file.", "check the totals of the last month"]))` }, async ({ tab, page, shot, check }) => {
  const now = async () => JSON.parse(await page(`JSON.stringify([document.querySelector(${JSON.stringify(BOX)}).value, document.querySelector("[data-testid=suggested] em")?.textContent ?? "", document.activeElement === document.querySelector(${JSON.stringify(BOX)})])`));
  const is = async (want, what) => { await wait(200); const got = await now(); check(JSON.stringify(got) === JSON.stringify(want), `${what}: ${JSON.stringify(got)}`); };
  await tab.click(BOX); await tab.view.type("Please check the "); await is(["Please check the ", "totals of the last", true], "the words that followed before do not stand there"); await shot("grey");
  await tab.press("Escape"); await is(["Please check the ", "", true], "Escape does not put them away");
  await tab.press("Tab"); await wait(200); check((await now())[2] === false, "Tab does not leave the box when nothing stands there"); await tab.press("Shift+Tab"); await tab.press("End");
  await tab.view.type("t"); await is(["Please check the t", "otals of the last", true], "the next letter does not bring them back");
  await tab.press("Tab"); await is(["Please check the totals of the last", "", true], "Tab does not add them");
  await page(`document.querySelector(${JSON.stringify(BOX)}).dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); 1`); await tab.view.type(" "); await wait(200); check((await now())[1] === "", "words stand there while an input method puts letters together");
  await page(`document.querySelector(${JSON.stringify(BOX)}).dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); 1`); await is(["Please check the totals of the last ", "quarter against the bank", true], "they do not come back after it");
});
