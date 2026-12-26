import { wish } from "./wish";
import { newLook } from "../newlook/look";
import { showCalendar } from "../calendar/view";
import { showMyDay } from "../day/store";
import { showMail } from "../mail/store";
import { showBoards } from "../board/view";
import { showSea } from "../sea/view";
import { showRecordings } from "../recordings/view";
import { openOffice } from "../office/open";
import { TERMINAL_ONLY } from "../appCommands";
import { brand } from "../brand";
import { helpEntries, helpPart } from "../help/list";
import type { CommandChoice, FileEntry, GoalView, Project, SessionSummary, SettingDef } from "../ipc";
import { jobsNow } from "../jobs/store";
import { openJob, openPastWork, openSavedJobs } from "../jobs/view";
import { together } from "../share/together";
import { openTeamAt } from "../together/offer";
import { MORE_TABS, visibleMoreTabs } from "../moreTabs";
import { canDropGoal } from "../planLogic";
import { describe, groupOf, label as settingName } from "../settingGroups";
import type { RowAction } from "../sessionRow";
import { chatTime } from "../sidebarGroups";
import { whereTo } from "../typed";
import { ux } from "../uxText";
import { LOOKS, lookLabel } from "./looks";
import type { Entry } from "./searchLogic";
import type { PageId } from "./stageNav";
import { ago } from "./workDone";

/** Everything the search over everything can find, made anew each time it opens, out of what the window knows just now. Each entry calls the handler the button of the same thing calls (`do`);
 *  what asks first there asks here too. A function that is not possible now stands there with the reason. */
export interface SearchFrom {
  dev: boolean; /** The full terminal is in this build. */ support: boolean; now: number;
  projects: Project[]; projectId: string | null; sessions: SessionSummary[]; /** The chat on the screen. */ chatId: string | null; /** Something was said in it. */ said: boolean;
  /** The AI works, or a question waits for an answer. */ running: boolean; /** The chat the engine works on. */ workingId: string | null; /** A chat is being opened. */ starting: boolean; /** The message box can be written in. */ ready: boolean;
  /** Another chat is read, or a new one written, beside the one at work. */ beside: boolean; /** Not at the newest line. */ away: boolean; listOpen: boolean; /** Something came out of the last request. */ result: boolean;
  tabs: { id: string; label: string }[]; canBack: boolean; canForward: boolean;
  goal: GoalView | null; helpersWork: boolean; openUrl: string | null; waiting: number; team: { on: boolean; off: boolean } | null; /** People: whether this person is in a team, or this build has none. */ people: "no" | "off" | "on"; levels: string[]; level: string | null;
  /** So many messages the person has sent in the chat in front. */ messages?: number;
  /** What Home offers to ask. */ tries: { text: string; note?: string }[];
  do: {
    list: () => void; alone: () => void; files: () => void; back: () => void; forward: () => void; page: (page: PageId, part?: string) => void; tab: (id: string) => void;
    result: () => void; addFolder: () => void; folder: (id: string) => void; removeFolder: (id: string) => void; newChat: () => void; chat: (projectId: string, id: string) => void; chatAct: (a: RowAction, s: SessionSummary) => void; deleteHere: () => void;
    /** Something the list of chats does itself. */ inList: (what: string, id?: string) => void; /** The same for the message box and its line. */ inBox: (what: string, words?: string) => void;
    latest: () => void; find: () => void; steps: () => void; goBack: () => void; team: () => void; history: (kind: "tree" | "rewind") => void; fork: () => void; /** Left out while there is nothing to print. */ print?: () => void; copyReply: () => void; stop: () => void; status: () => void;
    /** "Only talk" on; answers the way back to what held before. */ talkOnly: () => Promise<() => void>; goal: (op: "pause" | "resume" | "drop") => void; stopHelpers: () => void; openUrl: () => void; ask: (text: string) => void; people: () => void; file: (path: string) => void; terminal?: () => void;
  };
}
/** What is asked of the host when the search opens, and with each word that is typed. Everything else can be found before it has come. */
export interface SearchAsked { /** Files with a password, passed over. */ locked?: string[]; /** Scanned PDF files, without words. */ pictures?: string[]; commands: CommandChoice[]; settings: Record<string, SettingDef>; /** The top of the folder. */ top: FileEntry[]; /** Files with the typed words in their name. */ files: string[]; /** Files with the typed words inside, and where. */ inside: { path: string; words: string }[]; /** Not every file could be looked inside. */ partly: boolean; /** Chats of all folders with the typed words in them. */ chats: { id: string; title: string; snippet: string; projectId: string; projectName: string }[] }
export const NOTHING_ASKED: SearchAsked = { commands: [], settings: {}, top: [], files: [], inside: [], partly: false, chats: [] };

const NO_FOLDER = "Choose a folder first.", NOTHING_SAID = "Nothing has been said in this chat yet.", BESIDE = "Go back to the chat at work first.", NOT_READY = "The AI is not ready yet. Open a chat, or wait a moment.", WAIT = `${ux.waitsForRun}.`;
/** The files of a folder that were changed last. The host knows no time for "opened", only for "changed". */
export const changedLast = (top: FileEntry[], most = 3): FileEntry[] => top.filter((f) => !f.isDir && f.modified > 0 && !f.name.startsWith(".")).sort((a, b) => b.modified - a.modified).slice(0, most);
/** A chat somebody wrote in; an empty one is never listed. */
const written = (s: SessionSummary) => s.title !== "New conversation";

/** The parts of More: what else a person might call each, and what is done there. */
/** `theirs`: something is allowed, run or connected there, so the engine only names it or opens it for the person. */
const PARTS: Record<(typeof MORE_TABS)[number], [words: string, says: string, who: "shows" | "theirs"]> = {
  Chat: ["chat tools, copy last reply, fork, next model, next thinking level", "Copy the last reply, carry on in a copy, go back, clear, next model.", "theirs"],
  Session: ["session options, steering, interrupt, cache warming, summarise automatically, retry automatically, stop a retry, stop a command, name of the chat", "How messages are taken in, and what goes on by itself.", "theirs"],
  Goal: ["/goal, set a goal, aim, objective, show pause resume drop the goal", "Set an aim the AI keeps working on.", "shows"],
  "Side question": ["/btw, by the way, ask on the side, quick question, earlier side questions", "Ask something without interrupting the work.", "shows"],
  Queue: ["/queue, waiting messages, what waits, send next, remove a message, stop and send, put back in the box", "Messages that wait until the AI is done.", "shows"],
  "Run a command": ["shell, command line, bash, run a program, keep the output from the AI", "Run a command on this computer.", "theirs"],
  Browser: ["chrome, connect my chrome, web pages, hide the bar of chrome", "Let the AI work in your own Chrome.", "theirs"],
  Subagents: ["/hub, /agents, helpers list, message a helper, cancel a helper", "The helpers of this chat, one by one.", "shows"],
  Stats: ["/debug, statistics, figures, numbers, tokens", "The figures of this chat.", "shows"],
  Shortcuts: ["/hotkeys, keys, keyboard, hotkeys", "Every key of this window.", "shows"],
  Console: ["engine commands, parameters, every command with its parameters", "Every command there is, with its parameters.", "theirs"],
};

export function searchList(from: SearchFrom, asked: SearchAsked): Entry[] {
  const { do: act, projectId, dev } = from, out: Entry[] = [];
  // Every entry says what it is for the engine; without that a new one does not compile.
  const add = (group: Entry["group"], id: string, label: string, run: () => void, more: Omit<Partial<Entry>, "off"> & { engine: Entry["engine"]; off?: string | false | null }) => { out.push({ ...more, group, id, label, run, off: more.off || undefined }); };
  /** Where only the person decides (a right, a key, a limit, a sign-in, code that runs, the last yes): a click does it, the engine only names it or opens it once. */
  const theirs = (why: string, place: () => void) => ({ engine: "person" as const, why, place });
  const HOLDS = "rights, keys, limits, sign-ins and what runs are decided there by you", LAST_YES = "the last yes is yours, on the question it shows; nothing is deleted or cleared yet";
  const toggle = (run: () => void) => ({ engine: "changes" as const, change: () => { run(); return run; } });
  const mine_ = "what goes into your message is yours";
  const noFolder = projectId ? undefined : NO_FOLDER, box = noFolder ?? (from.beside ? BESIDE : from.ready ? undefined : NOT_READY), held = from.running || from.starting ? WAIT : undefined;
  const chats = from.sessions.filter(written), here = chats.find((s) => s.id === from.chatId) ?? null;
  const tab = (id: string) => from.tabs.some((t) => t.id === id);

  // ---- Do
  add("Do", "new-chat", "New chat", act.newChat, { engine: "opens", keys: "mod+n", words: "/new, begin, start again, start over, conversation, write a new one beside it, beside the chat at work", says: "While the AI works in another chat, the new one stands beside it.", off: noFolder });
  // Saved jobs and past work (src/jobs).
  add("Do", "saved-jobs", "Saved jobs", openSavedJobs, { engine: "opens", words: "jobs, run again, do this every time, repeat a job, my jobs, routine", says: "Run again, change or delete what you saved." });
  // Each saved job by its name: its own block.
  for (const job of jobsNow()) add("Do", `job-${job.id}`, job.title, () => openJob(job.id), { engine: "opens", title: job.title, words: "saved job", says: "A saved job." });
  // What the team shares: its own block.
  const team = together();
  if (team) {
    const docs = team.docs.documents(), rooms = team.source.rooms();
    for (const doc of Array.isArray(docs) ? docs : []) add("Do", `team-doc-${doc.id}`, doc.title, () => team.show(doc.id), { engine: "opens", title: doc.title, outside: "your team", words: "shared document, team", says: "A document shared in your team." });
    for (const room of Array.isArray(rooms) ? rooms : []) add("Do", `team-room-${room.id}`, room.name, () => openTeamAt("messages"), { engine: "opens", title: room.name, outside: "your team", words: "conversation, channel, team, messages", says: "A conversation of your team." });
  }
  add("Do", "my-day", "My day", () => showMyDay(), { engine: "opens", words: "my day, today, what to do, to do, notes, note to myself, reminder, agenda", says: "What you have to do today, and what LiOS did for you." });
  add("Do", "mail", "Mail", () => showMail(), { engine: "opens", words: "mail, email, e-mail, gmail, inbox, send a mail, draft", says: "Read your mail and send what you press Send on." });
  add("Do", "calendar", "Calendar", () => showCalendar(), { engine: "opens", words: "calendar, coming up, meetings, free time, appointment, ics, schedule", says: "Your calendar by its private address, read only." });
  add("Do", "surf-board", "Surf board", () => showBoards(), { engine: "opens", words: "board, dashboard, surf board, my money, my business, numbers, chart, sheet summary", says: "Boards that read your sheets and change nothing." });
  add("Do", "recordings", "Recordings", () => showRecordings(), { engine: "opens", words: "record, recording, microphone, meeting, call, sound, audio", says: "Record this computer's microphone to a file." });
  add("Do", "past-work", "Ask my past work", openPastWork, { engine: "opens", words: "past work, what did we do, find old work, earlier chats, remember", says: "Finds old chats by what you remember of them." });
  add("Do", "stop", "Stop the AI", act.stop, { engine: "opens", keys: "mod+.", words: "halt, cancel, abort, interrupt, stop the running task", says: "What waits comes back into the message box.", off: !from.running && "The AI is not working now." });
  add("Do", "write", "Write a message", () => act.inBox("words"), { engine: "opens", words: "message box, text, type, ask", says: "Puts the keyboard into the message box.", off: box });
  add("Do", "picture", "Add a picture", () => act.inBox("picture"), { engine: "person", why: mine_, words: "pictures, image, images, photo, screenshot, attach", says: "For the next message. Four at most.", off: box });
  add("Do", "file", "Add a file to the message", () => act.inBox("file"), { engine: "person", why: mine_, words: "files, attach, mention a file, upload, document, @", says: "You can also type @ in the message box, or drop files on the window.", off: box });
  for (const [id, sign, label, says] of [["type-command", "/", "Type a command", "Lists every command, as when you type / in the message box."], ["type-model", "^", "Name a model in the message", "As when you type ^ in the message box."], ["type-action", "#", "Quick actions for the message", "Copy, clear or bring back the message, as when you type # in the message box."], ["type-shell", "!", "Run a command of this computer from the message box", "Begins the message with !. With !! the AI does not see what came out."], ["type-python", "$", "Work something out with Python", "Begins the message with $."]]) add("Do", id, label, () => act.inBox("sign", sign), { words: `${sign}${sign === "!" ? ", !!" : ""}`, says, off: box, engine: "person", why: mine_ });
  add("Do", "earlier", "Search your earlier messages", () => act.inBox("earlier"), { engine: "opens", keys: "ctrl+r", words: "earlier messages, history of what i typed, sent before, repeat", off: box });
  add("Do", "editor", "A bigger editor for the message", () => act.inBox("editor"), { engine: "opens", keys: "ctrl+g", words: "bigger editor, big editor, long message, large text", off: box });
  if (dev) add("Do", "dictate", "Dictate", () => act.inBox("dictate"), { engine: "person", why: "recording is the person's to start", words: "voice, speak, microphone, dictation, speech", says: "Speak, and the words stand in the message box. Once more to stop.", off: box });
  if (dev) add("Do", "live", "Live voice", () => act.inBox("live"), { engine: "person", why: "recording is the person's to start", words: "voice, talk with the AI, conversation by voice", says: "Talk with the AI. Once more to end it.", off: box });
  add("Do", "find-here", "Find in this chat", act.find, { engine: "opens", keys: "mod+f", words: "search this chat, look for a word, text", off: noFolder });
  add("Do", "latest", "Jump to latest", act.latest, { engine: "opens", words: "newest line, end of the chat, bottom, scroll down", off: from.beside ? BESIDE : !from.away && "You are at the newest line." });
  add("Do", "all-steps", "Show all steps in full", act.steps, { ...toggle(act.steps), keys: "ctrl+o", words: "expand, details, open every step, close every step, tool output", says: "Once more closes them again." });
  add("Do", "to-work", "Back to the chat at work", act.goBack, { engine: "opens", words: "go back, working chat, read a saved chat while another works", off: !from.beside && "You are in it." });
  add("Do", "copy-reply", "Copy last reply", act.copyReply, { engine: "person", why: "your clipboard is yours", words: "/copy, copy the answer, clipboard", off: box ?? (from.said ? undefined : NOTHING_SAID) });
  add("Do", "print", "Print or save as PDF", () => act.print?.(), { engine: "opens", words: "print, pdf, printer, paper, save this chat as a pdf", says: "A clean page of this chat in the system's print dialog.", off: act.print ? from.running ? WAIT : undefined : "Nothing is said in this chat yet." });
  add("Do", "fork", "Fork: carry on in a copy", act.fork, { engine: "asks", words: "/fork, fork, branch off, duplicate this chat, copy of the chat", off: box });
  add("Do", "clear", "Clear the conversation", () => act.page("tools", "Chat"), { ...theirs(LAST_YES, () => act.page("tools", "Chat")), words: "/clear, forget, clean, empty the chat", says: "Opens the place where it is done. It asks first.", off: noFolder });
  add("Do", "list", "Show or hide the list of chats", act.list, { ...toggle(act.list), keys: "mod+b", words: "sidebar, side bar, left pane, chats, hide the list" });
  add("Do", "keep-list", "Keep the list open beside the chat", act.list, { ...toggle(act.list), words: "keep the list, sidebar stays", says: "It stays until you close it, also after a new start.", off: from.listOpen && "It stands there, and stays." });
  add("Do", "files-pane", "Show or hide the files", act.files, { ...toggle(act.files), keys: "mod+alt+b", words: "right pane, hide the files, right side", off: noFolder });
  add("Do", "alone", "Only the chat, and back", act.alone, { ...toggle(act.alone), keys: "mod+shift+f", words: "only the chat, focus, full width, hide everything else, distraction" });
  add("Do", "back", "Back", act.back, { engine: "opens", keys: "mod+[", words: "back and forward, go back a page, previous place", off: !from.canBack && "There is nothing to go back to." });
  add("Do", "forward", "Forward", act.forward, { engine: "opens", keys: "mod+]", words: "next place, go forward", off: !from.canForward && "There is nothing to go forward to." });
  add("Do", "find-chat", "Find a chat", () => act.inList("find"), { engine: "opens", words: "with the found words, search the chats, look for a chat", says: "By a word of its name or of what was said in it.", off: noFolder });
  add("Do", "find-everywhere", "Find in all folders", () => act.inList("find-everywhere"), { engine: "opens", words: "all projects, search everywhere, chats of other folders" });
  add("Do", "add-folder", "Choose another folder…", act.addFolder, { ...theirs("which folder the AI works in is yours to choose", act.addFolder), words: "choose a folder, folder, open a folder, first start, add a folder, workspace, project, change the folder", says: "Choose a folder. The AI works there and saves new files there.", off: held });
  add("Do", "more-model", "Next model", () => act.inBox("next-model"), { ...theirs("which model answers, and what it costs, you choose where both are shown", () => act.page("account", "Models")), keys: "ctrl+p", words: "cycle model, switch model", off: box });
  add("Do", "more-thinking", "Next thinking level", () => act.inBox("next-thinking"), { ...theirs("how much it thinks changes what it costs", () => act.inBox("thinking")), keys: "shift+tab", words: "cycle thinking", off: box ?? (from.levels.length > 1 ? undefined : "This model has no thinking levels to choose from.") });
  add("Do", "thinking", "How much it thinks", () => act.inBox("thinking"), { engine: "opens", words: "thinking level, effort, reasoning, think harder, think longer, smarter, faster answers", says: from.level ? `Now: ${from.level}.` : undefined, off: box ?? (from.levels.length > 1 ? undefined : "This model has no thinking levels to choose from.") });
  for (const level of from.levels) add("Do", `thinking:${level}`, `Thinking: ${level}`, () => act.inBox("thinking", level), { engine: "asks", says: `Now: ${from.level ?? "not set"}. A higher level can cost more per answer.`, quiet: true, words: `think ${level}, effort ${level}`, off: box ?? (level === from.level ? "That is how much it thinks now." : undefined) });
  if (from.team) add("Do", "team", `Helpers: switch them ${from.team.on ? "off" : "on"}`, act.team, { ...(from.team.on ? toggle(act.team) : { engine: "asks" as const }), words: "helpers for bigger jobs, team mode, helpers, bigger jobs", says: ux.teamHint, off: noFolder ?? (from.team.off ? WAIT : undefined) });
  add("Do", "goal-pause", "Pause the goal", () => act.goal("pause"), { engine: "opens", words: "pause", off: from.beside ? BESIDE : from.goal?.canPause ? undefined : "No goal is being worked on." });
  add("Do", "goal-resume", "Resume the goal", () => act.goal("resume"), { engine: "asks", words: "resume, go on with the goal", off: from.beside ? BESIDE : from.goal?.canResume ? undefined : "No goal is paused." });
  add("Do", "goal-drop", ux.goalDrop, () => act.goal("drop"), { engine: "asks", words: "drop, give up the goal, end the goal", off: from.beside ? BESIDE : from.goal && canDropGoal(from.goal) ? undefined : "There is no goal." });
  add("Do", "helpers-stop", "Stop all helpers", act.stopHelpers, { engine: "asks", words: "stop all, stop the helpers", off: from.beside ? BESIDE : !from.helpersWork && "No helpers are working." });
  add("Do", "open-address", "Open the page the AI asks for", act.openUrl, { engine: "asks", words: "address to open, web page, link", says: from.openUrl ?? undefined, off: !from.openUrl && "No page waits to be opened." });
  add("Do", "tree", "Session tree", () => act.history("tree"), { engine: "opens", words: "/tree, branches, versions of this chat, switch branches", off: box });
  add("Do", "rewind", "Rewind", () => act.history("rewind"), { engine: "opens", keys: "esc+esc", words: "/rewind, /branch, go back to an earlier message, undo the conversation, earlier point", off: box });
  // What is done with the chat on the screen; with any other one it stands under Chats.
  const chatOff = here ? (from.starting ? WAIT : undefined) : NOTHING_SAID;
  const mine = (id: RowAction, label: string, words: string, run: (s: SessionSummary) => void, engine: Pick<Entry, "engine" | "change" | "now" | "why" | "place">, off?: string) => add("Do", `${id}-here`, label, () => { if (here) run(here); }, { ...engine, words: here ? `${words}, ${here.title}` : words, off: chatOff ?? off });
  /** Pin and unpin take each other back; "now" is read from the list made anew. */
  const pinning = (id: string, pinned: boolean, s?: SessionSummary | null): Pick<Entry, "engine" | "change" | "now"> => ({
    engine: "changes", change: () => { if (!s) return () => {}; act.chatAct(pinned ? "unpin" : "pin", s); return () => act.chatAct(pinned ? "pin" : "unpin", s); },
    now: (list) => (list.some((e) => e.id === id) ? (pinned ? "It is still pinned." : "It is not pinned yet.") : pinned ? "It is not pinned now." : "It is pinned now."),
  });
  mine("rename", "Rename this chat", "rename, name of the chat, title", (s) => (dev ? act.page("tools", "Session") : act.inList("rename", s.id)), { engine: "opens" });
  if (here?.pinned) mine("unpin", "Unpin this chat", "unpin, pin", (s) => act.chatAct("unpin", s), pinning("unpin-here", true, here)); else mine("pin", "Pin this chat", "pin, keep on top, favourite, star", (s) => act.chatAct("pin", s), pinning("pin-here", false, here));
  mine("export", "Export this chat as a web page", "export as a web page, export, save the chat, download, html, print, share", (s) => act.chatAct("export", s), { engine: "opens" });
  mine("delete", "Delete this chat", "delete, remove the chat, throw away", () => act.deleteHere(), theirs(LAST_YES, () => act.deleteHere()), from.beside ? BESIDE : from.running ? WAIT : undefined);
  if (dev) {
    const now = from.projects.find((p) => p.id === projectId);
    add("Do", "remove-folder", now ? `Remove ${now.name} from the list` : "Remove this folder from the list", () => { if (now) act.removeFolder(now.id); }, { engine: "asks", now: (list) => (list.some((e) => now && e.id === `folder:${now.id}`) ? "The folder is still in the list." : "The folder is removed from the list."), words: "remove a folder, forget the folder", says: "The folder itself is untouched.", off: now ? held : NO_FOLDER });
    add("Do", "all-folders", "All folders at once, dates of the chats", () => act.inList("find"), { engine: "opens", words: "all folders at once, dates of the chats, folders", says: "In Developer mode the list of chats shows both." });
    for (const [id, label, words] of [["auto", "Permissions: run automatically", "permissions, permission mode"], ["project", "Permissions: free in project, ask for the rest", "permissions, permission mode"], ["askAll", "Permissions: ask for all", "permissions, permission mode"], ["plan", "Permissions: read-only (plan)", "permissions, permission mode"]]) add("Do", `permission:${id}`, label, () => act.inBox("permission", id), { engine: "person", why: "what the AI may do is yours to choose", place: () => act.page("settings", "may"), words, off: from.beside ? BESIDE : undefined });
    for (const [id, label, words] of [["fast", "Fast: on or off", "fast mode"], ["slow", "Slow: on or off", "slow mode"], ["compact", "Compact", "summarise the conversation, free room, shorter"]]) add("Do", id, label, () => act.inBox(id), { engine: "asks", words, off: box ?? (from.running && id === "compact" ? WAIT : undefined) });
    add("Do", "terminal", "The full terminal", () => act.terminal?.(), { engine: "person", why: "the full terminal runs anything", place: () => act.page("settings", "developer"), words: "open the full terminal view", off: from.support ? undefined : "It is only in the version for support." });
  }
  add("Do", "backup", "Back up, or move to a new computer", () => act.page("settings", "backup"), { ...theirs("a backup takes your chats and files with it", () => act.page("settings", "backup")), words: "backup, back up, restore, put a backup back, new computer, move, save everything", says: "One file with your chats and files." });
  // Office: its own block.
  add("Do", "sheet-new", "New sheet", () => openOffice({ kind: "sheet", from: "new" }), { engine: "opens", words: "spreadsheet, excel, table, numbers, office, xlsx", says: "A sheet over the whole window, which you and the AI can both change." });
  add("Do", "sheet-open", "Open a sheet…", () => openOffice({ kind: "sheet", from: "file" }), { engine: "opens", words: "open spreadsheet, excel file, xlsx, csv, office" });
  // Slides: its own block.
  add("Do", "slides-new", "New presentation", () => openOffice({ kind: "slides", from: "new" }), { engine: "opens", words: "slides, deck, powerpoint, pptx, present, office", says: "Slides over the whole window, which you and the AI can both change." });
  add("Do", "slides-open", "Open a presentation…", () => openOffice({ kind: "slides", from: "file" }), { engine: "opens", words: "open slides, deck, powerpoint file, pptx, present, office" });
  // Office documents: its own block.
  add("Do", "doc-new", "New document", () => openOffice({ kind: "doc", from: "new" }), { engine: "opens", words: "document, word, docx, letter, write, text, office, pdf", says: "A document over the whole window, which you and the AI can both change." });
  add("Do", "doc-open", "Open a document…", () => openOffice({ kind: "doc", from: "file" }), { engine: "opens", words: "open document, word file, docx, markdown, md, office" });
  // Finance: its own block.
  add("Do", "finance", "Look at a company", () => openOffice({ kind: "finance", from: "new" }), { engine: "opens", words: "finance, stock, share, ticker, company, sec, filings, valuation, dcf", says: "A US company's numbers and filings from the SEC, and its value worked out in a sheet." });
  add("Do", "status", "Status", act.status, { engine: "opens", words: "/status, what is the status, what runs now, how far, how long, what is done, what waits for me, progress", says: "What runs now, what is done and what waits for you. The AI goes on." });
  add("Do", "only-talk", "Only talk, change nothing", () => act.page("settings"), { ...theirs(HOLDS, () => act.page("settings")), words: "talk only, just talk, read only, do not change files, no changes, ask before changes, act on its own", says: "In Settings, under What the AI may change." });
  add("Do", "only-talk-on", "Only talk: switch it on", () => void act.talkOnly(), { engine: "changes", change: () => act.talkOnly(), now: () => "Only talk is on: every change is refused until you choose otherwise.", quiet: true, words: "only talk, stop changing things, read only, do not change anything", says: "The AI reads and answers; every change is refused." });
  for (const t of from.tries) add("Do", `try:${t.text}`, t.text, () => act.ask(t.text), { engine: "person", why: "it writes a message in your name", title: t.text, note: t.note ?? "To try", words: "things to try in this folder, three things to try, example, idea, what can you do", says: "Puts these words into the message box. You send them.", off: noFolder ?? held });

  // ---- Go to
  const page = (who: "shows" | "theirs", id: string, label: string, to: PageId, part: string | undefined, words: string, says?: string, more: Partial<Entry> = {}) => add("Go to", id, label, () => act.page(to, part), { ...(who === "shows" ? { engine: "opens" as const } : theirs(HOLDS, () => act.page(to, part))), words, says, ...more });
  const tabs: [string, string, string, string, string][] = [
    ["home", "Result of the last request", "what came out of the last request, page, files made, what it was based on, outcome", "Nothing has come out of a request yet.", "What was made last, and what it was based on."],
    ["changes", "Changes in this chat", "what the AI changed in this chat, file by file, what changed, difference", NO_FOLDER, "File by file."],
    ["files", "Files", "folders, preview of text, pictures and video, open, show in folder, documents", NO_FOLDER, "Look at them, open them, show them in their folder."],
    ["plan", "Tasks", "tasks and the goal, tasks done, plan, to do, follow, progress", "There are no tasks now.", "What the AI works through, and its goal."],
    ["helpers", "Helpers", "follow the helpers, stop one", "No helpers are there now.", "What each one does. Stop one or all of them."],
    ["sources", "Sources", "what the answer is based on, where it comes from", "The last answer names no sources.", "What the last answer was based on."],
  ];
  for (const [id, label, words, none, says] of tabs) add("Go to", `tab:${id}`, label, () => (id === "home" ? act.result() : act.tab(id)), { engine: "opens", words, says, off: (id === "home" ? from.result : tab(id)) ? undefined : from.beside && projectId ? BESIDE : none });
  const known = new Set([...tabs.map(([id]) => id), "history"]), suitePages = from.tabs.filter((t) => !known.has(t.id));
  for (const t of suitePages) add("Go to", `tab:${t.id}`, t.label, () => act.tab(t.id), { engine: "opens", title: t.label, note: "From a Suite", words: "pages a suite brings, suite page" });
  if (!suitePages.length) add("Go to", "suite-pages", "Pages of your Suites", () => {}, { engine: "opens", words: "pages a suite brings", off: "None of your Suites brings a page." });
  page("theirs", "settings", "Settings", "settings", "mine", "/settings, your settings, preferences, options, configure", "What the AI may do, how it looks, your workspace, safety.", { keys: "mod+," });
  page("theirs", "accounts", "Accounts", "account", "Accounts", "account and model, /login, /logout, /setup, sign in, sign out, log in, log out, provider, add another account, code or key, how much is left, check again, saved reset, which account, hide the names, claude, openai", "Sign in or out, see how much is left, choose which one is used.");
  page("theirs", "models", "Change the model", "account", "Models", "/model, /models, models, model, model for new chats, provider's own list, another AI", "The list of models, and the one for new chats.");
  page("theirs", "order", "When one can't answer", "account", "When one can't answer", "order of the models that go on, when it changes, when it waits, fallback, limit reached, another account goes on", "Which model or account goes on, and when.");
  page("theirs", "endpoint", "Your own endpoint and key", "endpoint", undefined, "own key, api key, own server, custom endpoint");
  page("theirs", "suites", "Suites", "suites", undefined, "/modules, modules, add a suite, update, switch a suite, keys, licence, check, export data, remove a suite, activity, conflicts, plugins", "Add, update, switch and remove them; their keys and licences.");
  page("theirs", "ownhelpers", "Your own helpers", "ownhelpers", undefined, "write a helper, define a helper, own agent, new agent, change a helper, remove a helper", "Write, change and remove helpers of your own.");
  page("theirs", "company", "Connect to a company", "suites", "connect", "company, connection code, employer, limuria company");
  page("theirs", "library", "Library", "library", undefined, "packs, agents, skills, learned, from other apps, add from outside", "Packs, agents, skills, what was learned.");
  page("theirs", "skills", "Skills & extensions", "skills", undefined, "/skills, /extensions, skill, what was loaded, use a skill, add a skill");
  if (from.people !== "no") add("Go to", "people", from.people === "on" ? "Your team" : "Work with other people", act.people, { engine: "opens", words: "team, people, colleagues, start a team, invitation, invite, messages, chat with others, tasks of the team", says: from.people === "on" ? "Messages, tasks and people." : "Start a team, or come in with an invitation." });
  page("theirs", "servers", "Tool servers", "servers", undefined, "/mcp, mcp, server, add a server, keys");
  page("shows", "git", "Git", "git", undefined, "/git, stage, unstage, discard, commit, version control, repository", undefined, { off: noFolder });
  page("shows", "history", "History of your files", "history", undefined, "saved steps, history, see them, go back to one, undo a change, restore a file, earlier version", "Every step is kept. Going back asks first.", { off: noFolder });
  if (newLook()) add("Do", "tour", "Take the tour", () => wish("tour"), { engine: "opens", words: "tour, how to, learn, introduction, guide, what can it do, help me start, examples" });
  if (newLook()) add("Go to", "sea", "Your sea", () => showSea(), { engine: "opens", words: "sea, all chats, cards, overview, everything, jobs and chats", says: "Chats, saved jobs and boards as cards.", off: noFolder });
  page("shows", "usage", "Usage of this chat", "usage", undefined, "/session, usage, how much this chat used, tokens, cost, context, price, money, spent", "Tokens, cost, how full the chat is.");
  page("shows", "usage-all", "Usage of all chats", "usage", "all", "/usage, how much is left, limits, all chats, by day, by model, by folder, money, spent, tokens, this month", "What is left of your sign-ins; what was used by day, model and folder.");
  page("shows", "year", "Your year with the AI", "usage", "year", "/wrapped, year, look back, statistics, how often", "Days, answers, what you used most.");
  page("theirs", "modes", "Modes", "modes", undefined, "/fast, /slow, /ultrafast, /advisor, /extended-context, /skillful, /prewalk, /browser, /computer, speed, second ai, advisor, what is on, switch a mode", "What is on now, and a switch for each.");
  page("shows", "memory", "What LiOS remembers", "memory", undefined, "/memory, memory, remembered, facts, forget, what it knows about me, learned", "Read it, correct it, take it away.");
  page("shows", "bring", "Bring over chats", "bring", undefined, "/resume, import, claude code, codex, antigravity, terminal, other program, old chats, take over", "Go on here with a chat of another AI program.", { off: noFolder });
  page("shows", "waiting", "Waiting messages", "tools", "Queue", "queue, what waits, queued", from.waiting ? `${from.waiting} waiting.` : "Nothing is waiting now.", { keys: "mod+j" });
  page("theirs", "tools", "All chat tools", "tools", "Chat", "more, tools");
  for (const part of visibleMoreTabs(dev)) page(PARTS[part][2], `part:${part}`, part === "Chat" || part === "Session" ? `${part}: more tools` : part, "tools", part, `${part}, ${PARTS[part][0]}`, PARTS[part][1]);
  for (const p of from.projects) add("Go to", `folder:${p.id}`, `Folder ${p.name}`, () => act.folder(p.id), { engine: "opens", title: p.name, note: p.id === projectId ? "Open now" : "Folder", words: `folder, see the folder, open the folder ${p.name}, ${p.shown ?? p.path}`, says: p.shown ?? p.path, off: p.id === projectId ? "You are in it." : held });

  // Help, page by page.
  page("shows", "help", "Help", "settings", "help", "help, how does it work, manual, instructions, guide, explain", "Short pages about each part, and what to do when something is wrong.");
  for (const h of helpEntries) page("shows", helpPart(h.id), `Help: ${h.title}`, "settings", helpPart(h.id), `help, how to${h.words ? `, ${h.words}` : ""}`, undefined, { quiet: true });

  // ---- Chats: the last ones; and what can be done with each, once that is asked for
  for (const s of [...chats].sort((a, b) => b.modified - a.modified)) {
    add("Chats", `chat:${s.id}`, s.title, () => { if (projectId) act.chat(projectId, s.id); }, { engine: "opens", title: s.title, note: from.now - s.modified < 3600 ? ago(s.modified, from.now) : chatTime(s.modified, new Date(from.now * 1000)), words: "open a chat, go on with, last chats, chat, recent" });
    if (s.id === from.chatId) continue;
    const verb = (a: RowAction, word: string, engine: Pick<Entry, "engine" | "change" | "now" | "why" | "place">, run: () => void, off?: string | false) => add("Chats", `${a}:${s.id}`, `${word}: ${s.title}`, run, { ...engine, title: s.title, quiet: true, words: "chat", off: from.starting ? WAIT : off });
    if (!dev) verb("rename", "Rename", { engine: "opens" }, () => act.inList("rename", s.id));
    verb(s.pinned ? "unpin" : "pin", s.pinned ? "Unpin" : "Pin", pinning(`${s.pinned ? "unpin" : "pin"}:${s.id}`, !!s.pinned, s), () => act.chatAct(s.pinned ? "unpin" : "pin", s));
    verb("fork", "Fork", { engine: "asks" }, () => act.chatAct("fork", s), from.running && WAIT);
    verb("export", "Export as a web page", { engine: "opens" }, () => act.chatAct("export", s));
    if (!dev) verb("delete", "Delete", theirs(LAST_YES, () => act.inList("delete", s.id)), () => act.inList("delete", s.id), from.workingId === s.id && WAIT);
  }
  const have = new Set(chats.map((s) => s.id));
  for (const h of asked.chats) if (!(have.has(h.id) && h.projectId === projectId && out.some((e) => e.id === `chat:${h.id}`)) || h.snippet) {
    const same = h.projectId === projectId ? out.find((e) => e.id === `chat:${h.id}`) : undefined;
    if (same) { same.found = true; same.says = h.snippet; } // its name may have none of the words
    else add("Chats", `chat:${h.projectId}/${h.id}`, h.title, () => act.chat(h.projectId, h.id), { engine: "opens", title: h.title, note: h.projectName, says: h.snippet, found: true });
  }

  // ---- Settings
  const set = (who: "shows" | "theirs", id: string, label: string, part: string, words: string, says?: string) => add("Settings", id, label, () => act.page("settings", part), { ...(who === "shows" ? { engine: "opens" as const } : theirs(HOLDS, () => act.page("settings", part))), words, says });
  set("theirs", "set-may", "What the AI may do on its own", "may", "permission, permissions, ask me before every change, act on its own, autonomy, allowed, pause the AI, AI paused, resume, read only, safe", "Ask before every change or act on its own; pause the AI.");
  set("shows", "set-look", "How it looks", "look", "look, appearance, text size, font, larger, smaller, contrast, space between lines, density, see-through, theme, colours, dark");
  set("shows", "set-motion", "Movement: full, calm or off", "look", "movement, motion, animation, animations, still, less movement, dim, calm");
  set("shows", "set-hide", "Hide names and amounts", "look", "share the screen, screen sharing, presentation, privacy, hide the names, hide money, hide costs");
  set("shows", "set-check", "Check my setup", "setup", "check of the setup, workspace, something is wrong, health, problem", "Says in plain lines what works and what does not.");
  add("Settings", "set-limit", "Usage limit", () => act.page("usage", "limit"), { ...theirs(HOLDS, () => act.page("usage", "limit")), words: "limits, usage limit, spending limit, reminder, stop level, budget", says: "A reminder and a stop for what a chat may use." });
  set("theirs", "set-safety", "Safety", "safety", "safety, hidden, secrets, keys, private", "What is hidden from the AI, and when it stops.");
  set("shows", "set-support", "Support file", "support", "support, send to support, log");
  set("theirs", "set-dev", "Developer mode", "developer", "advanced, raw steps, developer", dev ? "It is on." : "For looking into problems. Opens the switch.");
  set("shows", "set-about", "About", "about", "legal notices, version, licence, licences, about lios pi, open source");
  set("theirs", "set-all", "All settings", "all", "every setting, search the settings, reset a setting, advanced settings", "Every setting, with a search and Reset.");
  for (const [key, def] of Object.entries(asked.settings)) add("Settings", `set:${key}`, settingName(key), () => act.page("settings", `all:${key}`), { ...theirs(HOLDS, () => act.page("settings", `all:${key}`)), quiet: true, note: groupOf(key), words: `${key.replace(/[._]/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2")}, ${key}${key === "tui.vimMode" ? ", vim keys, vim" : ""}`, says: describe(def) });

  // How it looks, one entry per choice: done at once, by the person or by the engine, and taken back the same way.
  for (const look of LOOKS) for (const [value, word, words] of look.choices) add("Settings", `look:${look.key}:${value}`, `${look.name}: ${word}`, () => look.set(value), {
    engine: "changes", change: () => { const was = look.get(); look.set(value); return () => look.set(was); }, now: () => `${look.name} is ${lookLabel(look, look.get())} now.`, quiet: true, words,
  });

  // ---- Files
  for (const f of changedLast(asked.top, 5)) add("Files of this folder", `file:${f.name}`, brand(f.name), () => act.file(f.name), { engine: "opens", title: f.name, note: ago(f.modified, from.now), words: "files used last, files changed last, recent files, last files", says: "Changed last in this folder." });
  for (const path of asked.files) if (!out.some((e) => e.id === `file:${path}`)) { const at = path.lastIndexOf("/"); add("Files of this folder", `file:${path}`, brand(path.slice(at + 1)), () => act.file(path), { engine: "opens", title: path, quiet: true, found: true, note: at < 0 ? undefined : brand(path.slice(0, at)), words: path }); }
  for (const { path, words } of asked.inside) if (!out.some((e) => e.id === `file:${path}`)) add("Files of this folder", `file:${path}`, brand(path.slice(path.lastIndexOf("/") + 1)), () => act.file(path), { engine: "opens", title: path, quiet: true, found: true, note: "inside the file", says: words });

  // ---- Commands, as typed in the message box; the box does them
  const listed = new Set(asked.commands.map((c) => c.name)), only = TERMINAL_ONLY.filter((n) => !listed.has(n));
  const also = [{ name: "share", description: "A share link is not made here; it says what to do instead", hint: null, aliases: [], source: "app" }, { name: "session delete", description: "Deletes this chat. It asks first", hint: null, aliases: [], source: "app" }].filter((c) => !listed.has(c.name));
  for (const c of [...asked.commands, ...also, ...only.map((name) => ({ name, description: null, hint: null, aliases: [], source: "app" }))]) {
    const asks = /^</.test(c.hint ?? ""), to = whereTo(`/${c.name}${asks ? " it" : ""}`, asked.commands, from.running), gone = to.to === "app" && to.act.kind === "terminal" && !from.support, own = c.source === "app";
    // With words of its own to come it is only written down; everything else is done at once.
    const words = c.source === "skill" || asks;
    add("Do", `/${c.name}`, `/${c.name}`, () => act.inBox(words ? "sign" : "command", words ? `/${c.name} ` : `/${c.name}`), {
      engine: "person", why: "commands of the engine are not looked at one by one yet", command: true, words: own ? undefined : [c.name, ...c.aliases].join(", "), says: gone ? undefined : brand(c.description ?? "") || undefined, note: c.source === "skill" ? "Skill" : "Command",
      off: gone ? "Not in LiOS-Surf. Nothing is sent to the AI." : box ?? (to.to === "wait" ? WAIT : undefined),
    });
  }
  return out;
}
