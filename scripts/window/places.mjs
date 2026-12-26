// The ways of the window that many checks take: Settings, the profile, the menu of the chat.
/** The name of what is open: a page beside the chat, or the part of Settings; "Skills and tools" says which of its lists. */
export const HEADING = `(() => { const w = document.querySelector(".sp"); if (w) { if (w.querySelector("[data-testid=settings-words]")) return "Settings"; const name = w.querySelector("h2").textContent.trim(); return name === "Skills and tools" ? ({ Skills: "Skills & extensions", Servers: "Tool servers" })[w.querySelector("[role=tab][aria-selected=true]").textContent.trim()] ?? w.querySelector("[role=tab][aria-selected=true]").textContent.trim() : name; } return document.querySelector(".stage[data-on] .k-page h2")?.textContent.trim() ?? null; })()`;
/** The profile at the foot of the chats opens all settings in the panel beside the chat; `words` then presses one of them ("Suites" and "Library" stand under Skills and tools). */
export const profile = async (tab, words) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), tool = ["Suites", "Library"].includes(words);
  // In a small window the list and the page take turns: the page that gave way is still in the document, out of sight.
  if (!(await tab.count(".stage[data-on] .sp"))) {
    if (!(await tab.count("[data-testid=profile]"))) { await tab.click("[data-testid=list-button]"); await wait(500); }
    await tab.click("[data-testid=profile]"); await wait(400);
  }
  await settingsList(tab); if (words === "Settings") return;
  await tab.click(`js/[...document.querySelectorAll(".sp-word")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(tool ? "Skills and tools" : words)}))`); await wait(500);
  if (tool) await tab.click(`js/[...document.querySelectorAll(".sp [role=tab]")].find((b) => b.textContent.trim() === ${JSON.stringify(words)})`);
};
/** ••• under the message box, and one of its lines. */
export const dots = async (tab, words) => { await tab.click("[data-testid=more-button]"); await new Promise((r) => setTimeout(r, 300)); if (words) await tab.click(`js/[...document.querySelectorAll(".k-menu [role^=menuitem]")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(words)}))`); };
/** The page of the accounts, by the profile. */
export const accountsPage = (tab) => profile(tab, "AI and model");
/** The part Safety, by the button under the message box. */
export const safetyPage = async (tab) => { await tab.click("[data-testid=control-chip]"); await new Promise((r) => setTimeout(r, 300)); await tab.click(`js/[...document.querySelectorAll(".k-menu [role^=menuitem]")].at(-1)`); };
/** The list of Settings, from any of its pages. */
export const settingsList = async (tab) => { if (!(await tab.count(".sp-words"))) { await tab.click(".sp > header button:first-child"); await new Promise((r) => setTimeout(r, 400)); } };
