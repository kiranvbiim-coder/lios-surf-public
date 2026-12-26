// Settings of the shipping app, pressed as a person does it: the profile at the foot of the chats, then one word of the list
// (src/shell/SettingsPanel.tsx, src/Settings.tsx, src/Advanced.tsx). `A` is what connect() of ax.mjs gives.
// Everything is read first, and what is already so is not pressed. What cannot be read is no answer: it throws, nothing is pressed.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BUTTON = /^AXButton$/, LIST = /PopUp|ComboBox/, TICK = /CheckBox|Switch/;
const CLOSE = /^Close Settings$/, BACK = /^All of the settings$/, PROFILE = /Profile and settings$/, CHATS = /^Your chats/;
const MAY = { ask: "Ask me first", auto: "Act on its own", talk: "Only talk" };

/** The name of the button that closes the page that is open ("Close Settings", "Close Git", "Close"), as it stands in the words on screen; "" when nothing is open. */
export const closerIn = (text) => /(?:^|\n)(Close(?: Settings| Git| History| the side question)?)(?=\n|$)/.exec(text)?.[1] ?? "";

export function settingsOf(A) {
  /** [role, name, description, value] of everything on the screen, in page order. */
  const read = async () => (await A.dump()).split(/\n(?=AX\w* \| )/).map((l) => l.split(" | "));
  const named = (l, name) => l.slice(1).some((w) => name.test(w.trim()));
  const find = (all, role, name, from = 0) => all.findIndex((l, i) => i >= from && role.test(l[0]) && named(l, name));
  const press = async (all, at) => {
    const role = all[at][0], name = all[at][1] || all[at][2];
    await A.click(name, { exact: true, role: `^${role}$`, nth: all.slice(0, at).filter((l) => l[0] === role && (l[1] || l[2]) === name).length });
    await sleep(700);
  };
  /** Waits until `look(all)` finds a place, and gives the reading and the place. */
  const wait = async (what, look, ms = 12000) => {
    for (const end = Date.now() + ms; ; await sleep(600)) { const all = await read(), at = look(all); if (at >= 0) return [all, at]; if (Date.now() > end) throw new Error(`not on the screen: ${what}`); }
  };

  /** Settings, and one of its pages by its word in the list ("Safety", "Usage and limits", "Help", "All settings", …). Without a word: the list. */
  async function open(word) {
    let all = await read();
    if (find(all, BUTTON, CLOSE) < 0) {
      if (find(all, BUTTON, PROFILE) < 0) { const chats = find(all, BUTTON, CHATS); if (chats >= 0) await press(all, chats); } // the list of chats is put away
      await press(...await wait("the profile, which opens Settings", (now) => find(now, BUTTON, PROFILE)));
      [all] = await wait("Settings", (now) => find(now, BUTTON, CLOSE));
    }
    const back = find(all, BUTTON, BACK);
    if (back >= 0) await press(all, back);
    if (!word) return;
    const line = new RegExp(`^${word}`); // the word is followed by what is set there: "Safety Ask first". A chat of the same name stands before the cross.
    await press(...await wait(`"${word}" in Settings`, (now) => { const cross = find(now, BUTTON, CLOSE); return cross < 0 || find(now, BUTTON, BACK) >= 0 ? -1 : find(now, BUTTON, line, cross); }));
    await wait(`the page "${word}" of Settings`, (now) => find(now, BUTTON, BACK));
  }
  async function close() { const all = await read(), at = find(all, BUTTON, CLOSE); if (at >= 0) await press(all, at); }

  /** What a control says, once it says the same twice: the page is drawn before the app has answered. */
  async function settled(what, now, ms = 15000) {
    let was = null;
    for (const end = Date.now() + ms; ; await sleep(800)) { const is = await now(); if (is !== null && is === was) return is; was = is; if (Date.now() > end) throw new Error(`Settings do not say ${what}`); }
  }
  async function reached(want, now) { for (const end = Date.now() + 8000; ; await sleep(600)) { if (await now() === want) return true; if (Date.now() > end) return false; } }

  /** Safety > What the AI may change: "ask", "auto" or "talk". Gives what it was, and whether it reads so now. */
  async function may(want) {
    const name = /^What the AI may change/, list = (all) => find(all, LIST, name);
    const now = async () => { const all = await read(), at = list(all); return at < 0 ? null : Object.keys(MAY).find((k) => all[at].slice(1).some((w) => w.includes(MAY[k]))) ?? null; };
    await open("Safety");
    try {
      const before = await settled("what the AI may change", now);
      if (before === want) return { before, after: true };
      await press(...await wait("the list of what the AI may change", list));
      const [all, at] = await wait(`"${MAY[want]}" in the list`, (now) => now.findLastIndex((l) => /StaticText|MenuItem/.test(l[0]) && named(l, new RegExp(`^${MAY[want]}`)))); // the open list is the last thing on the page
      if (/MenuItem/.test(all[at][0])) await press(all, at);
      else { const words = all[at][1] || all[at][2]; await A.click(words, { exact: true, role: "StaticText", nth: all.slice(0, at).filter((l) => /StaticText/.test(l[0]) && (l[1] || l[2]) === words).length }); await sleep(700); }
      return { before, after: await reached(want, now) };
    } finally { await close(); }
  }
  /** Puts a switch or a tick on or off; nothing is pressed when it stands so already. Gives whether it reads so now. */
  async function put(name, on, what) {
    const now = async () => { const all = await read(), at = find(all, TICK, name), v = at < 0 ? "" : all[at][3]; return /^(1|true)$/.test(v) ? true : /^(0|false)$/.test(v) ? false : null; };
    if (await settled(what, now) === on) return true;
    await press(...await wait(what, (all) => find(all, TICK, name)));
    return reached(on, now);
  }
  /** Safety > Pause the AI. */
  async function pause(on) { await open("Safety"); try { return await put(/^Pause the AI$/, on, "whether the AI is paused"); } finally { await close(); } }
  /** Help > Advanced > Developer mode. */
  async function developer(on) {
    await open("Help");
    try { await press(...await wait("Advanced", (all) => find(all, BUTTON, /^Advanced/, find(all, BUTTON, CLOSE)))); return await put(/^Developer mode/, on, "whether Developer mode is on"); } finally { await close(); }
  }
  return { open, close, may, pause, developer };
}
