import coverage from "../engineering/coverage.json";

/** Slash commands the engine only runs in a terminal, and where this app gives them: a screen of its own, or the terminal. */
export const SCREEN: Record<string, string> = {
  goal: "Goal", "guided-goal": "Goal", btw: "Side question", queue: "Queue",
  hub: "Subagents", agents: "Subagents", hotkeys: "Shortcuts", debug: "Stats", copy: "Chat", clear: "Chat", restart: "Chat",
};
const entries = coverage.terminalOnlySlash as Record<string, { status: string }>;
/** Every command the engine answers only in its own terminal; over our connection it hands the line to the AI instead. */
export const TERMINAL_ONLY_NAMES = Object.keys(entries);
export const TERMINAL_ONLY = Object.keys(entries).filter((k) => entries[k].status === "terminal");
/** Commands the app answers itself, not in a tab of More, with what each does. */
const SHEETS: Record<string, string> = {
  git: "Opens the Git screen", skills: "Opens Skills & extensions", extensions: "Opens Skills & extensions", modules: "Opens Suites: add, switch off or remove tool packs",
  mcp: "Opens Tool servers: add, switch off or remove your own", tree: "Navigate session tree (switch branches)", branch: "Rewind to a previous message, keeping the old path as a branch",
  rewind: "Rewind to a previous message, keeping the old path as a branch", fork: "Fork this session",
  status: "What runs now, what is done and what waits for you", session: "Show session info and stats", wrapped: "Opens a look back over your year", memory: "Opens what the AI remembers from chat to chat", usage: "Opens Usage: what is left of your sign-ins, and what all chats used", model: "Switch model for this session", models: "Switch model for this session",
};
/** Commands the app itself handles: they open an app screen or act on the app. */
const DIRECT: Record<string, string> = { export: "Saves this chat as a web page in your Downloads folder", settings: "Opens Settings", setup: "Opens the account and model screen", login: "Opens the account and model screen", logout: "Opens the account and model screen", new: "Starts a new chat" };


export type AppAction = { kind: "screen"; tab: string } | { kind: "terminal" };
export function appAction(name: string): AppAction | null {
  if (DIRECT[name]) return { kind: "screen", tab: name };
  if (SHEETS[name]) return { kind: "screen", tab: name };
  if (SCREEN[name]) return { kind: "screen", tab: SCREEN[name] };
  if (TERMINAL_ONLY.includes(name)) return { kind: "terminal" };
  return null;
}
/** What typing `/name` does: open the app's screen, or `null` to leave it to the engine. A command with a sheet of its own opens that sheet even when the
 *  engine lists one of the same name (over rpc the engine's `/mcp` only prints a help text); for any other name the engine's own command runs when it has one. */
export function appCommandFor(name: string, engine: { name: string; source?: string | null }[]): AppAction | null {
  const action = appAction(name);
  if (!action) return null;
  if (SHEETS[name]) return action;
  return engine.some((x) => x.name === name && x.source !== "app") ? null : action;
}
/** The command a line is when it is one the app may answer: a bare `/name`, or the spelled-out form of what the bare one shows. */
export function bareCommand(text: string): string | null {
  const m = /^\/([\w-]+)(?:\s+(\S+))?\s*$/.exec(text);
  if (!m) return null;
  return !m[2] || (m[1] === "session" && m[2] === "info") || (m[1] === "mcp" && m[2] === "list") ? m[1] : null;
}
/** `/export` and `/share`, with whatever was typed after them: never sent to the engine (the host refuses them too), whose page and link carry the
 *  chat unmasked. The name ends at the first space or `:`, as the engine reads it. */
export function exportCommand(text: string): { name: "export" | "share"; place: string } | null {
  const m = /^\/(export|share)(?:[\s:]+([\s\S]*))?$/i.exec(text.trim());
  return m ? { name: m[1].toLowerCase() as "export" | "share", place: (m[2] ?? "").trim() } : null;
}
/** Commands of the app that need words behind them; typed.ts says where they go. */
const WITH_WORDS = [{ name: "tan", description: "Does a job in a copy of this chat, beside it", hint: "<what is to be done>", aliases: [] as string[], source: "app" }];
export const appCommandChoices = () => [...WITH_WORDS, ...Object.keys({ ...SCREEN, ...SHEETS, ...Object.fromEntries(Object.keys(DIRECT).map((k) => [k, ""])), ...Object.fromEntries((__SUPPORT_TERMINAL__ ? TERMINAL_ONLY : []).map((k) => [k, ""])) }).sort().map((name) => ({
  name, description: DIRECT[name] ?? (SCREEN[name] ? `Opens ${SCREEN[name]}` : SHEETS[name] ?? (__SUPPORT_TERMINAL__ ? "Continues in the support terminal" : "")), hint: null, aliases: [] as string[], source: "app",
}))].sort((a, b) => (a.name < b.name ? -1 : 1));
/** What can be typed after "/": the engine's own commands without those the app answers in another way, and the app's. */
/** Not offered (F93): both run round after round without asking, and autoresearch moves the person's Git folder to a branch of its own; not tried
 *  with a real account yet. Typed, they still run. */
export const NOT_OFFERED = ["autoresearch", "ratchet"];
export const allCommands = <C extends { name: string }>(engine: C[]) => [...engine.filter((x) => !["share", "dump", "stats", "trace", ...NOT_OFFERED].includes(x.name)), ...appCommandChoices().filter((a) => !engine.some((x) => x.name === a.name))];
