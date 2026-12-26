import { forThisWindow } from "./reportText";

/** A way the AI works in, switched by a command of the engine. The engine keeps most of these to itself, so what is on is known only from what it answers. */
export interface Mode {
  id: string; name: string; says: string;
  /** What a press costs or reaches beyond this chat: it stands there without being asked for. */ always?: string;
  /** The commands, exactly as they would be typed. */ on?: string; off: string; ask?: string;
  onWord?: string; offWord?: string;
  /** What an answer of the engine, to whichever command, says of this mode: on, off, or nothing. */ read: (answer: string) => boolean | null;
}

/** Off is looked for first: "enabled, but no model" is not on. */
const either = (answer: string, off: RegExp, on: RegExp): boolean | null => (off.test(answer) ? false : on.test(answer) ? true : null);

export const MODES: readonly Mode[] = [
  { id: "fast", name: "Fast", says: "Quicker answers. It costs more with most providers, and not every model has it.", on: "/fast on", off: "/fast off", ask: "/session info", read: (a) => either(a, /^Fast tier: (off|Ultrafast)|^Fast mode disabled|^Fast is unavailable/m, /^Fast tier: Fast|^Fast mode enabled|fell back to Fast/m) },
  { id: "ultrafast", name: "Ultrafast", says: "The quickest answers, where the model has them. It costs the most.", on: "/ultrafast on", off: "/ultrafast off", ask: "/session info", read: (a) => either(a, /^Fast tier: (off|Fast)|^Ultrafast mode disabled|^Ultrafast is unavailable/m, /^Fast tier: Ultrafast|^Ultrafast mode enabled/m) },
  { id: "slow", name: "Slow", says: "Answers may wait and cost less, where the provider offers it.", on: "/slow on", off: "/slow off", ask: "/session info", read: (a) => either(a, /^Slow mode:? off|has no slow mode/m, /^Slow mode(: | on)/m) },
  { id: "advisor", name: "A second AI reads along", says: "It looks at every turn and writes notes to the first. That uses more. Its model is chosen in Settings, All settings: search for advisor.", on: "/advisor on", off: "/advisor off", ask: "/advisor status", read: (a) => either(a, /^Advisor (is )?disabled|^Advisor setting (is )?enabled, but/m, /^Advisors? (is )?enabled/m) },
  { id: "context", name: "Room for longer chats", says: "Uses the larger memory a model offers.", always: "For all chats, until you switch it off. Every later chat can cost more.", on: "/extended-context on", off: "/extended-context off", ask: "/extended-context status", read: (a) => either(a, /^Extended context (is off|disabled)/m, /^Extended context (is on|enabled)/m) },
  { id: "skills", name: "Tell the AI which skills there are", says: "Off: the AI is not told of them, and you can still use one by its name. For this chat.", on: "/skillful on", off: "/skillful off", ask: "/skillful status", read: (a) => either(a, /^Skill listing(: off| disabled)/m, /^Skill listing(: on| enabled)/m) },
  { id: "prewalk", name: "Plan with one model, work with another", says: "The AI plans with the model in use and changes to the other when it begins to change files.", on: "/prewalk", off: "/prewalk off", read: (a) => either(a, /^Prewalk (off:|already off)|nothing to switch/m, /^Prewalk (on:|restarted:)/m) },
  { id: "browser", name: "Show the AI's browser", says: "While the AI looks at web pages you see the browser it uses, or it works out of sight.", always: "For all chats, until you switch it off.", on: "/browser visible", off: "/browser headless", onWord: "Show it", offWord: "Out of sight", read: (a) => either(a, /^Browser mode: headless/m, /^Browser mode: visible/m) },
  // Before the first use the person is asked in the chat, in every way of working (before-tool.js).
  { id: "computer", name: "Mouse and keyboard", says: "The AI can then use the mouse, the keyboard and the screen of this computer. For this chat.", always: "It asks you in the chat before it begins.", on: "/computer on", off: "/computer off", ask: "/session info", read: (a) => either(a, /^Computer use(: | )disabled/m, /^Computer use(: | )enabled/m) },
];

export type Known = Record<string, boolean | null | undefined>;
/** What is known after an answer: one answer may speak of several modes, and what it does not name stays as it was. */
export function afterAnswer(known: Known, answer: string): Known {
  const next = { ...known }, told: Known = {};
  for (const m of MODES) { const is = m.read(answer); if (is !== null) next[m.id] = told[m.id] = is; }
  // One setting with two speeds: the one that comes on takes the place of the other, and /fast off ends both.
  if (told.ultrafast) next.fast = false;
  else if (told.fast !== undefined && told.ultrafast === undefined && (told.fast || known.ultrafast)) next.ultrafast = false;
  return next;
}
/** What the chat's own state adds without a question: it names the speeds only, and says "fast" for Ultrafast too. A field it does not send changes nothing. */
export function fromState(known: Known, state: { fastModeEnabled?: unknown; slowModeEnabled?: unknown } | null | undefined): Known {
  const next = { ...known };
  if (state?.fastModeEnabled === false) next.fast = next.ultrafast = false;
  else if (state?.fastModeEnabled === true && !known.fast && !known.ultrafast) next.fast = next.ultrafast = undefined;
  if (typeof state?.slowModeEnabled === "boolean") next.slow = state.slowModeEnabled;
  return next;
}
export const standing = (is: boolean | null | undefined): string => (is === true ? "On" : is === false ? "Off" : "Not asked yet");
/** The answer as the page shows it. */
export const shownAnswer = (answer: string): string => forThisWindow(answer).trim() || "It gave no answer.";
