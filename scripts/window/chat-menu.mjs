// ••• of a chat: clearing it cannot happen by two presses of Enter.
import { dots } from "./places.mjs";
import { rig, wait, BOX } from "./rows-lib.mjs";

export const chatMenu = (browser, at) => rig(browser, { ...at, name: "chat-menu" }, async ({ tab, page, calls, forget, emit, check, shot }) => {
  await tab.fill(BOX, "hello"); await tab.press("Enter"); await emit({ kind: "agentStart" }, { kind: "assistantDelta", text: "Hello." }, { kind: "agentEnd" }, { kind: "sessionSettled" }); await wait(400);
  const first = () => page(`document.activeElement?.textContent ?? ""`);
  await forget(); await dots(tab, "Clear this chat"); await wait(400); await shot("clear"); check((await first()).startsWith("No, keep it"), `the keyboard stands on "${await first()}"`);
  await tab.press("Enter"); await tab.press("Enter"); await wait(300); check((await calls("clear_context")).length === 0, "Enter twice cleared the chat"); await tab.press("Escape"); await wait(200);
  await dots(tab, "Clear this chat"); await wait(400); await tab.press("ArrowDown"); await tab.press("Enter"); await wait(300); check((await calls("clear_context")).length === 1, "Yes, clear it does not clear");
  // Print or save as PDF: this very chat, by mouse and by keys; a refusal is said in the chat.
  for (const how of ["mouse", "keys"]) { await forget(); await dots(tab, how === "mouse" ? "Print or save as PDF" : ""); if (how === "keys") { await tab.press("p"); await tab.press("Enter"); } await wait(300); const got = await calls("print_chat"); check(got.length === 1 && !!got[0].projectId && !!got[0].sessionId, `Print by ${how}: ${JSON.stringify(got)}`); }
  await page(`window.__mock.handlers.print_chat = () => { throw "The page could not be made. Nothing was printed."; }; 1`); await dots(tab, "Print or save as PDF"); await wait(400); check((await tab.text("[data-testid=transcript]")).includes("Nothing was printed."), "a page that could not be printed says nothing"); await shot("print");
});
