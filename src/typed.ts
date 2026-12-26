import { appAction, bareCommand, appCommandFor, exportCommand, TERMINAL_ONLY_NAMES, type AppAction } from "./appCommands";
import { shellLine, shellShortcut } from "./extrasLogic";
import { ux } from "./uxText";

/** Other names of the commands the engine keeps for its own terminal (slash-commands/builtin-*.ts, `aliases`). */
const ALSO: Record<string, string> = { providers: "setup", subagents: "hub", rewind: "branch", q: "quit" };
/** What is typed after these can be a password, a key or a private address: it leaves the box at once and is kept nowhere. */
const SECRET = ["login", "logout", "secrets", "join", "collab"];
/** The question before the chat on screen is deleted, as a screen of the app. */
export const DELETE_CHAT = "delete-chat";
/** Whether what stands in the box may be such a secret. */
export const mayBeSecret = (text: string): boolean => { const name = commandName(text); return name !== null && SECRET.includes(ALSO[name] ?? name); };
/** Commands of the engine that the app takes out of the list; the host answers them (`session_html.rs`). */
const UNLISTED = ["share", "export", "dump", "stats", "trace", "forget-approvals", "ratchet", "autoresearch"];

/** The aim in `/goal set Sort the notes` or `/goal Sort the notes`; `null` when the words are an order about the goal there is ("pause"). */
export const aimIn = (words: string): string | null => { const aim = words.replace(/^set(\s+|$)/i, "").trim(); return aim && !/^(show|get|pause|resume|drop|clear|off|budget(\s.*)?)$/i.test(aim) ? aim : null; };

export interface Shell { command: string; shown: string; python: boolean; hidden: boolean }
/** Where a typed text goes. Only `message` and `engine` leave the window, and `engine` only while no turn runs: then the engine itself takes the line as a
 *  command. While one runs the engine would hand the line to the AI as words, so it waits in the box. */
export type Typed =
  | { to: "message" } | { to: "engine" }
  | { to: "export"; name: "export" | "share"; place: string }
  | { to: "side"; question: string }
  /** A job of its own, in a copy of this chat that works beside it. */
  | { to: "beside"; words: string }
  | { to: "queue"; text: string }
  | { to: "shell"; run: Shell }
  /** The app's own answer. `keep`: the words after the command stay in the box, nothing used them. */
  | { to: "app"; name: string; act: AppAction; keep: boolean; /** The aim that was typed after `/goal`: it is written into the page. */ aim?: string }
  /** The chat goes on in another folder, or in a second copy of this one on a new branch. */
  | { to: "move"; branch?: string; folder?: string }
  | { to: "wait"; say: string }
  | { to: "unknown"; say: string };

/** The command a line begins with, in small letters: up to the first space or `:`, as the engine reads it (helpers/parse.ts). A path or a number is none. */
export function commandName(text: string): string | null {
  const name = /^\/([^\s:]*)/.exec(text.trim())?.[1];
  return name && /^[a-z][\w-]*$/i.test(name) ? name.toLowerCase() : null;
}

/** `engine`: the commands it listed, `null` before they came. `sure`: the person pressed Enter on this very text again after it was called an unknown command. */
export function whereTo(typed: string, engine: { name: string; source?: string | null; aliases?: string[] }[] | null, busy: boolean, sure = false): Typed {
  const text = typed.trim();
  const list = engine ?? [];
  const page = exportCommand(text);
  if (page) return { to: "export", ...page };
  const shell = shellShortcut(text);
  if (shell) return busy ? { to: "wait", say: ux.runsWhenDone(text.split(/\s/)[0]) } : { to: "shell", run: { command: shellLine(shell), shown: shell.code, python: shell.kind === "python", hidden: shell.hidden } };
  const name = commandName(text);
  if (!name) return { to: "message" };
  const words = text.slice(name.length + 1).replace(/^[\s:]+/, "").trim();
  if (name === "btw" && words) return { to: "side", question: words };
  if (name === "tan") return words ? { to: "beside", words } : { to: "wait", say: ux.besideWhat };
  if (name === "queue" && words) { const inside = whereTo(words, engine, busy, sure); return inside.to === "message" ? { to: "queue", text: words } : inside; }
  // The engine deletes at once here; its own terminal asks first (selector-controller.ts 2470). So do we, and the chat list does the rest.
  if (name === "delete" || (name === "session" && words.toLowerCase() === "delete"))
    return busy ? { to: "wait", say: ux.runsWhenDone(text) } : { to: "app", name: "session delete", act: { kind: "screen", tab: DELETE_CHAT }, keep: false };
  if (["wt", "worktree", "move", "cd"].includes(name)) {
    if (busy) return { to: "wait", say: ux.runsWhenDone(`/${name}`) };
    if (name === "wt" || name === "worktree") return { to: "move", branch: words };
    return words ? { to: "move", folder: words } : { to: "wait", say: ux.moveWhere };
  }
  const own = ALSO[name] ?? name;
  const listed = list.some((c) => c.source !== "app" && [c.name, ...(c.aliases ?? [])].some((n) => n.toLowerCase().replace(/:$/, "") === name) && !SECRET.includes(own));
  const aim = name === "goal" && !listed ? aimIn(words) : null;
  if (aim) return { to: "app", name, act: appAction(name) ?? { kind: "terminal" }, keep: false, aim };
  if (TERMINAL_ONLY_NAMES.includes(own) && !listed) return { to: "app", name: own, act: appAction(own) ?? { kind: "terminal" }, keep: words !== "" && !SECRET.includes(own) };
  const bare = bareCommand(text)?.toLowerCase();
  const act = bare ? appCommandFor(bare, list) : null;
  if (bare && act) return { to: "app", name: bare, act, keep: false };
  // The engine's list of commands has not come yet (it is starting): what this one is, nobody can say, so it stays in the box.
  if (!engine) return { to: "wait", say: ux.runsWhenStarted(`/${name}`) };
  const known = listed || UNLISTED.includes(name) || list.some((c) => c.source !== "app" && c.name.toLowerCase().split(":")[0] === name);
  if (!known && !sure) return { to: "unknown", say: ux.unknownCommand(`/${name}`) };
  if (!known) return { to: "message" };
  return busy ? { to: "wait", say: ux.runsWhenDone(`/${name}`) } : { to: "engine" };
}
