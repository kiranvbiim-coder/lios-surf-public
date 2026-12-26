import { flushSync } from "react-dom";
import { openOnce, type Opening } from "./openingOnce";
import { brokeForTheNet, NetWait, unsureSteps } from "./goOnAfterNet";
import { useControl } from "./control";
import { instead, quiet, tell, orElse } from "./failed";
import { Transcript, buildWhole } from "./Transcript";
import { heldForKey, KeyInMessage, type KeyAsk } from "./KeyInMessage";
import { isCommand, flushDrafts, draftOf, dueMessage, forgetDrafts, giveBack, holdSent, loadDraft, newChatDraft, noAi, refused, saveDraft, takeOut, taken, type Waiting } from "./drafts";
import { forgetSent } from "./sentMessages";
import { QuitAsk } from "./QuitAsk";
import { NewChatBeside, ReadChat, focusCard, type Reading } from "./ReadChat";
import { startProject } from "./startProject";
import { ux } from "./uxText";
import { skipsQuestion } from "./chatLines";
import { open as chooseFolder } from "./dialog";
import { modulesWaiting, listModules, engineCommand, setAutonomy } from "./ipc";
import { humanError, humanErrorOr } from "./humanError";
import { failureSentence } from "./suiteDirectory";
import { toggleExpandAll } from "./expandAll";
import { HistorySheet, setting, type HistoryPicker, type MoveTo } from "./HistorySheet";
import { writtenFile } from "./stepFilesLogic";
import { UsageChip } from "./UsageLimit";
import { dollars, restartNotes } from "./usageLimitLogic";
import { useDevView } from "./devView";
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { keepable, DialogView } from "./Dialogs";
import { AfterCrash } from "./AfterCrash";
import { UpdateOffer } from "./Updates";
import { BrowserWatch, GIVEN_BACK } from "./BrowserWatch";
import { usesBrowser } from "./chat/webSteps";
import { SideBySide, type ColumnAct } from "./groupsurf/SideBySide";
import { keepSide, notePeer, sideChoice, useWide } from "./groupsurf/side";
import { Surf, type Offer } from "./groupsurf/Surf";
import { DROP, dragChat, type Dragged } from "./groupsurf/drag";
import { counted, hasTab, heldKey, keepGroup, loadGroup, movedTab, tabNames, unwrittenTab, withTab, withoutTab, type Group, type Tab } from "./groupsurf/tabs";
import { readPictures, savePictures } from "./groupsurf/pictures";
import { keepPictures, onPictures, picturesOf } from "./drafts";
import { FolderTrust } from "./FolderTrust";
import { pressFor, traceFor, watchInput } from "./answerTrace";
import { changedSince, loadHistory as loadSteps } from "./historyLogic";
import { History } from "./History";
import { FilesButton, PanelFrame, usePanels } from "./PanelHost";
import { Office } from "./office/Office";
import { HelpersPane, HelpersStrip, stopEveryHelper } from "./Helpers";
import { canStopAll, tabLabel as helpersTabLabel } from "./helpersLogic";
import { Composer } from "./Composer";
import { PlanFirst } from "./PlanFirst";
import { PlanPane, PlanStrip, changeGoal } from "./Plan";
import { hasAnything } from "./planLogic";
import { emptyView } from "./EmptyState";
import { FOLLOWING, NEAR_PX, afterJump, afterSend, jumpVisible, shouldScrollOnNew } from "./scrollLogic";
import { Acts, afterMove, watchActs } from "./acts";
import { ReadingPlace, SETTLES_MS } from "./readingPlace";
import { Files } from "./Files";
import { ComposerBar } from "./ComposerBar";
import { Tour } from "./tour/Tour";
import type { Example } from "./tour/chapters";
import { showBoards } from "./board/view";
import { showSea } from "./sea/view";
import { SeaHost } from "./sea/Sea";
import { showJobs } from "./jobs/view";
import { teamReopen, teamSwitchBlocked } from "./Team";
import { TeamPlace, openTeam, useTeamHere } from "./teampart/TeamSwitch";
import { Voice } from "./Voice";
import { thoughtLine, type ModuleName } from "./steps";
import { alreadyNew, changesFooter, startingNow } from "./composerLogic";
import { goesOnAlone } from "./composerKeys";
import { AppShell } from "./shell/AppShell";
import { copyLastReply } from "./shell/ChatTools";
import { Home, type HomeRow } from "./shell/Home";
import { DoneView } from "./shell/DoneView";
import { Changes, Result, Sources, WrittenPage } from "./shell/Page";
import { Dock } from "./hud/Dock";
import { StatusSheet } from "./StatusSheet";
import { Mark } from "./Mark";
import { Stage, type StageTab } from "./shell/Stage";
import { TitleBar } from "./shell/TitleBar";
import { NewBar } from "./newlook/NewBar";
import { OpenBeside } from "./Markdown";
import { PAGE_TITLE, type PagesApi, StagePage } from "./shell/pages";
import { SettingsPanel } from "./shell/SettingsPanel";
import { isSettings } from "./shell/stageNav";
import { type PageId, resultComes, without } from "./shell/stageNav";
import { tabsFor } from "./panelLogic";
import { TodoList } from "./shell/TodoList";
import type { AppAction } from "./appCommands";
import type { View } from "./shell/ViewChange";
import { chatTime } from "./sidebarGroups";
import { SearchAll } from "./shell/Search";
import { searchList, NOTHING_ASKED, changedLast, type SearchFrom } from "./shell/searchList";
import { useWish, wish } from "./shell/wish";
import { useShell, useShellKeys } from "./shell/useShell";
import { Marks } from "./kit/Marks";
import { watchRightClick } from "./shell/rightClick";
import { useRuns } from "./RunTimeline";
import { changedFiles, inFolder, lastDone, writtenText, doingNow, beingWritten, thingMade, short, ago } from "./shell/workDone";
import { firstJobs } from "./start/examples";
import { jobRows, type JobCard } from "./home/jobRows";
import { hearJobs, listJobs, openSavedJobs, runAgain } from "./jobs";
import { jobNow } from "./jobs/store";
import { IconButton } from "./kit/parts";
import { LiveStatus } from "./LiveStatus";
import { ExtrasAbove, ExtrasBelow, openAsked, type ShellRun } from "./Extras";
import { AskFirst } from "./kit/AskFirst";
import { AiChanges } from "./screens/AiChanges";
import { tellAsks } from "./office/asks";
import { LinkOffer } from "./office/link/LinkOffer";
import { answerScreenAsk } from "./screens/ai";
import { noteRepeat, SEND as REPEAT_SEND } from "./jobs/repeat";
import { Repeating } from "./jobs/Repeating";
// Saved jobs (src/jobs).
import { DoEveryTime } from "./jobs/DoEveryTime";
import { Finished } from "./newlook/Finished";
import { newLook } from "./newlook/look";
import { JobsHost } from "./jobs/JobsHost";
import { CalendarHost } from "./calendar/CalendarPage";
import { MailHost } from "./mail/MailPage";
import { MyDayHost } from "./day/MyDay";
import { useDayScreen } from "./day/screen";
import { useMailScreen } from "./mail/screen";
import { useCalendarScreen } from "./calendar/screen";
import { RecordingsHost } from "./recordings/RecordingPage";
import { BoardsHost } from "./board/BoardPage";
import { AiWaits } from "./AiWaits";
import { useBarPage } from "./newlook/barPage";
import { useTimedJobs } from "./jobs/timed";
import { useJobsScreen } from "./jobs/screen";
import { useTeamScreen } from "./together/screen";
import { openTeamAt } from "./together/offer";
import { offerValuation, VALUATION_REQUESTS } from "./office/valuation";
import { together } from "./share/together";
import { noteJobChats, runningChats, whereOfJob } from "./jobs/store";
import { unmarked } from "./marks";
import { DELETE_CHAT } from "./typed";
import { useBoxCatchesPresses, useOnceBoxStands } from "./chat/boxGlide";
import { RunningCommands } from "./chat/Running";
import { PausedLine } from "./chat/PausedLine";
import { Waiting as WaitingStack } from "./chat/Waiting";
import { looksOf, atWork, atWorkAs, begunNow, beside as chatsBeside, broughtFront, cutNews, finished as doneBeside, frontNews, heard, inFront, letGo, listed as listedChats, mayGo, ONE_CHAT, renumbered, restOver, roomFor, started, stillBegun, titleOf, withChat, type Begun, type Chats, type WaitsForRoom } from "./severalChats";
import { GROUP } from "./notices";
import { useNotices } from "./useNotices";
import { ChatNews } from "./chat/ChatNews";
import { keepAtWork, keepNews, newsFromBefore, ofFolders, withNews } from "./awayNews";
import { callsForAttention, marksIcon } from "./shell/windowChrome";
import { backInTheBox, unanswered, wokenTurn, withoutMessages, chatSetters, line, settled, turnId, turnsFromHistory, endOnly, working as chatWorks, type ReadLines, type Tool, type Turn } from "./chatState";
import { awaitingFirstBlock } from "./liveTurn";
import { brand } from "./brand";
import { stands } from "./motion";
import { RemoveFolderAsk, Sidebar } from "./Sidebar";
import type { RowAction } from "./sessionRow";
import { initSignIn, onConnected } from "./signin";
import { connectedWords, switchedLine } from "./signinLogic";
import { namesHidden, withoutNames } from "./accountNames";
import { Icon } from "./icons";
import {
 type DialogAnswer, type Project, type SessionSummary, type Sequenced, type Refused, type Started, type UiEvent, type FileEntry, listFiles, nowOpen, inRun, chatsAtWork, bringFront, letChatGo,
  moveChat, openInTerminal, sessionView, abortPrompt, addProject, exampleFolder, needsModel, needsModelHere, answerDialog, NOT_TAKEN, modelAnswers, modelErrorIsUnavailable, modelFallback, onPanelDialog, queueMessage, type Attachment, demoPrompt, demoSettings, demoStop, lastView, listProjectSessions, listProjects, setTeamMode,
  loadHistory, removeProject, sendPrompt, readChat, readChatEnd, renameSession, valuationRun, type PermissionMode, setPermissionMode, getPermissionMode, pinSession, deleteSession, exportSessionHtml, printChat, copyBeside, forkChat, startConversation, stopConversation,
  terminalWrite, tabChats,
} from "./ipc";

/** The full terminal is a support build only (design note L-patch-terminal): with the constant false the lazy import is dropped, so the
 *  terminal library is not in a shipping bundle at all. */
const TerminalView = __SUPPORT_TERMINAL__ ? lazy(() => import("./TerminalView").then((m) => ({ default: m.TerminalView }))) : null;

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
/** The live line while the AI works: a spinner, the seconds so far and what it is doing, like the terminal's "Working…". */
function Working({ since, activity, onStop, stepShown }: { since: number; activity: string; onStop: () => void; stepShown: boolean }) {
  const [tick, setTick] = useState(0);
  useEffect(() => { const id = setInterval(() => setTick((n) => n + 1), 100); return () => clearInterval(id); }, []);
  const dev = useDevView();
  const secs = Math.max(0, Math.floor((Date.now() - since) / 1000));
  if (!dev && stepShown) return null; // the step line above already says it
  if (!dev) return <div className="working calm" data-testid="working" role="status"><span className="pulse" aria-hidden="true" /> <span>{activity}</span></div>;
  return (
    <div className="working" data-testid="working" role="status">
      <span className="spin">{SPIN[tick % SPIN.length]}</span> <strong>Working…</strong> <span>{secs}s</span> <span className="act">· {activity}</span>
      <button className="link" data-stop onClick={onStop} title="Stop (Esc)">Stop</button>
    </div>
  );
}

/** Not every browser brings a found word into sight itself when it stands far away. What was not drawn yet gets its true height on the way: so it is looked at again. */
function comesInSight(box: Element, again = 3) {
  const found = getSelection(), at = found?.rangeCount && box.contains(found.anchorNode) ? found.getRangeAt(0).getBoundingClientRect() : null, seen = box.getBoundingClientRect();
  if (!at || (at.top >= seen.top && at.bottom <= seen.bottom)) return;
  box.scrollTo({ top: box.scrollTop + at.top - seen.top - seen.height / 3, behavior: "instant" });
  if (again) requestAnimationFrame(() => comesInSight(box, again - 1));
}

/** Looks for text in the chat. Enter and Shift+Enter step through the matches; Escape closes. */
function FindBar({ onLook, onClose }: { /** The chat is about to go to what was found. */ onLook: () => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [count, setCount] = useState<number | null>(null);
  const run = (backwards: boolean) => {
    if (!q) return;
    buildWhole(); // also what the window had not come to yet
    const scope = document.querySelector('[data-testid="reading"], [data-testid="transcript"]'); // the chat being read comes first; the one it covers is out of sight
    const total = scope ? (scope.textContent ?? "").toLowerCase().split(q.toLowerCase()).length - 1 : 0;
    setCount(total);
    if (total > 0) onLook();
    if (total > 0) (window as unknown as { find: (s: string, c: boolean, b: boolean, w: boolean) => boolean }).find(q, false, backwards, true);
    if (total > 0) comesInSight(scope!.closest(".scroll") ?? scope!);
  };
  return (
    <div className="findbar" role="search">
      <input autoFocus placeholder="Find in this chat" value={q} onChange={(e) => { setQ(e.target.value); setCount(null); }}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); run(e.shiftKey); } else if (e.key === "Escape") { e.preventDefault(); onClose(); } }} />
      <span className="fine">{count === null ? "" : count === 0 ? "No matches" : `${count} found`}</span>
      <button className="link" onClick={() => run(true)} aria-label="Previous">↑</button><button className="link" onClick={() => run(false)} aria-label="Next">↓</button>
      <button className="link" onClick={onClose}>Close</button>
    </div>
  );
}

/** The project-relative path a write or edit touched, read from the call's own arguments. */
export function touchedPath(tool: Tool, projectPath: string | null): string | null {
  let raw = writtenFile({ ...tool, state: "done" });
  if (!raw) return null;
  if (projectPath && raw.startsWith(`${projectPath}/`)) raw = raw.slice(projectPath.length + 1);
  return raw.startsWith("/") || raw.includes("..") ? null : raw.replace(/^\.\//, "");
}

/** What a waiting card is about, in one line. */
const waitsFor = (p: { dialog: { type: string; title?: string | null; tool?: string } }): string => (p.dialog.type === "approval" ? "The AI asks before it does something" : p.dialog.title || "The AI has a question");

/** How a turn ends that the usage limit turned away or cut off. */
const MOD = /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+";
const LIMITS = ["limit", "limit_requests"];

const requestsIn = (turns: Turn[]): number => turns.filter((t) => t.role === "user").length;
const NO_NEWS: ReturnType<typeof newsFromBefore> = [];
export function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  // The chat on screen, whole: everything that is the chat's own is in this one object, changed by the engine's events (chatState.ts) and by these setters.
  // Others can be at work beside it (severalChats.ts); a late answer goes to the chat it belongs to, by its number.
  const [chats, drawChats] = useState(ONE_CHAT), chat = inFront(chats);
  /** As they are now, also before the window is drawn again: what is answered at once must find the chat it is for. */
  const chatsNow = useRef(chats), setChats = useCallback((to: (all: Chats) => Chats) => { chatsNow.current = to(chatsNow.current); drawChats(chatsNow.current); }, []);
  /** The number of the chat in front, known at once; the engine of each chat; and those that are still held. */
  const front = useRef(0), runs = useRef(new Map<number, number>()), alive = useRef(new Set([0])), mostNow = useRef(1);
  const settersOf = useCallback((key: number) => chatSetters((to) => setChats((all) => withChat(all, key, to))), []);
  /** One chat by its number, for whatever has to wait for an answer: it is still this chat when another one is in front by then. */
  const chatOf = useCallback((key: number) => { const run = runs.current.get(key) ?? 0; return { key, ...settersOf(key), ask: <T,>(what: () => T) => inRun(run, what), now: () => chatsNow.current.held[key]?.chat, isFront: () => front.current === key }; }, [settersOf]);
  const here = useCallback(() => chatOf(front.current), [chatOf]);
  // Group Surf (src/groupsurf): a list of names of chats. The chats in it are this window's own.
  const [group, drawGroup] = useState(loadGroup);
  const groupNow = useRef(group);
  const setGroup = useCallback((to: (g: Group) => Group) => { const next = to(groupNow.current); if (next === groupNow.current) return; groupNow.current = next; keepGroup(next); drawGroup(next); }, []);
  const setTabs = useCallback((to: (tabs: Tab[]) => Tab[]) => setGroup((g) => { const tabs = to(g.tabs); return tabs === g.tabs ? g : { ...g, tabs }; }), [setGroup]);
  const setSurfOn = (on: boolean) => setGroup((g) => (g.on === on ? g : { ...g, on }));
  const inTabs = (sid: string | null | undefined) => hasTab(groupNow.current.tabs, sid);
  /** A chat that is not in a tab is looked at: that is outside Group Surf. */
  const leaveSurfFor = (sid: string | null) => { if (!inTabs(sid)) setSurfOn(false); };
  /** A new chat is being started for a tab: its number is not known yet. */
  const [adding, setAdding] = useState(false);
  const [surfNote, setSurfNote] = useState<string | null>(null);
  const [noRoom, setNoRoom] = useState<ReadonlySet<string>>(new Set());
  /** How many may be at work at once; 1 where the host knows of one only. */
  const [most, setMost] = useState(1); mostNow.current = most;
  /** The host ends what an earlier window left running when it is asked this: no chat is started before it has answered. */
  const newWindow = useRef<Promise<void> | null>(null);
  const [kept, setNews] = useState(newsFromBefore);
  useEffect(() => keepNews(kept), [kept]);
  // Until the folders are read nothing is said of any chat; then what is of no folder here goes for good.
  const news = useMemo(() => (projects.length > 0 ? ofFolders(kept, projects.map((p) => p.id)) : NO_NEWS), [kept, projects]);
  useEffect(() => { if (projects.length > 0) setNews((was) => ofFolders(was, projects.map((p) => p.id))); }, [projects]);
  useEffect(() => keepAtWork(chats), [chats]);
  /** The goal of a chat has rested long enough to be over: nobody says so, the window looks again by itself. */
  const [rested, setRested] = useState(0);
  useEffect(() => { const at = restOver(chats); if (at === null) return; const t = setTimeout(() => setRested((n) => n + 1), at - Date.now() + 50); return () => clearTimeout(t); }, [chats, rested]);
  useEffect(() => {
    newWindow.current ??= chatsAtWork().then((v) => { setMost(Math.max(1, v?.most ?? 1)); void cutNews(v?.ended ?? [], listProjectSessions).then((cut) => { if (cut.length > 0) setNews((was) => withNews(was, cut)); }); }, quiet("one chat at a time then, as before"));
  }, []);
  const { sessionId, turns, phase, activity, turnStart, runSince, pending: allPending, queue, view, helpers, team, running: allRunning, lastLines, plan, extras, usageTick, summarizing, ended, stopping, waitingFor, modulesLate } = chat;
  const pending = useOnceBoxStands(allPending), background = useOnceBoxStands(allRunning); useBoxCatchesPresses();
  // Office: a screen over the chat says on its button that the AI asks something.
  useEffect(() => tellAsks(pending.length > 0), [pending.length]);
  const { setSessionId, setTurns, setPhase, setPending, setQueue, setView, setTeam, setExtras, setModulesLate, setEnded, setStopping } = useMemo(() => chatSetters((to) => setChats((all) => withChat(all, all.front, to))), []);
  // The launch work (the project list, the last chat) is still going: the window is starting even though no chat is.
  const [launching, setLaunching] = useState(true);
  const [mode, setModeState] = useState<"terminal" | "chat">(() => (__SUPPORT_TERMINAL__ && localStorage.getItem("lios.mode") === "terminal" ? "terminal" : "chat"));
  const modeRef = useRef(mode);
  const [finding, setFinding] = useState(false);
  const { paused } = useControl();
  const [online, setOnline] = useState(navigator.onLine);
  const netLostAt = useRef(0), netWait = useRef(new NetWait());
  /** By chat: the step about which it is not known whether it happened. */
  const [unsure, setUnsure] = useState<Record<number, string>>({});
  const sure = useCallback((key: number) => { netWait.current.forget(key); setUnsure((all) => { if (!(key in all)) return all; const { [key]: _, ...rest } = all; return rest; }); }, []);
  const [prefill, setPrefill] = useState<{ text: string; n: number; add?: boolean; ideas?: ReadonlySet<string> } | null>(null);
  const offeredIdeas = useRef(new Set<string>());
  /** Messages that wait for an AI to be chosen, by the box their words stand in. */
  const [forAi, setForAi] = useState<string[]>([]);
  const [term, setTerm] = useState<{ projectId: string; resume: string | null; n: number; start?: string } | null>(null);
  const [modelMissing, setModelMissing] = useState(false);
  const [connectedNote, setConnectedNote] = useState<string | null>(null);
  const refreshViewRef = useRef<() => Promise<void>>(async () => {});
  const [error, setError] = useState<string | null>(null);
  const [filesVersion, setFilesVersion] = useState(0);
  const shell = useShell(sessionId, projectId);
  const { openPage, openTab } = shell;
  const [wide, setWide] = useState<{ title: string; markdown: string } | null>(null);
  const openWide = useCallback((what: { title: string; markdown: string }) => { setWide(what); openPage("beside"); }, [openPage]);
  // The Suites' pages are asked for again whenever a page was opened or closed: Suites are switched there.
  const panels = usePanels(shell.page?.page);
  // What the commands of this chat changed, by name: a file the AI writes is seen in its step, these only in the saved steps, when the turn is over.
  const [written, setWritten] = useState<string[]>([]);
  /** Of all changed files those the person has not seen in the list of files: the Files button counts them until it is opened. */
  const [unseen, setUnseen] = useState<string[]>([]);
  const chatSince = useRef(0), closedSince = useRef(0), filesShown = shell.stageShown && !shell.page && shell.tab === "files", seesFiles = useRef(filesShown);
  seesFiles.current = filesShown;
  useEffect(() => { setWritten([]); chatSince.current = Math.floor(Date.now() / 1000); }, [projectId, sessionId]);
  useEffect(() => { setUnseen([]); closedSince.current = Math.floor(Date.now() / 1000); }, [projectId, sessionId, filesShown]);
  useEffect(() => {
    if (phase !== "ready" || filesVersion === 0 || !projectId) return;
    let stale = false;
    void loadSteps(projectId).then((data) => { if (stale) return; const add = (set: typeof setWritten, since: number) => { const found = changedSince(data, since); if (found.length > 0) set((all) => [...new Set([...all, ...found])]); }; add(setWritten, chatSince.current); if (!seesFiles.current) add(setUnseen, closedSince.current); }).catch(quiet("the frame shows fewer names until the next look"));
    return () => { stale = true; };
  }, [phase, filesVersion, projectId]);
  useEffect(() => { const show = (e: Event) => openPage("account", String((e as CustomEvent<string>).detail)); window.addEventListener("lios-accounts", show); return () => window.removeEventListener("lios-accounts", show); }, [openPage]); // "Change" in a line of the chat about an account or a model
  /** Side by side, finding is done in the one-tab view of the column meant; null otherwise. */
  const findSide = useRef<(() => void) | null>(null);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (document.getElementById("page")?.inert) return; // something lies over the chat: nobody would see what this does
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && ["o", ...(e.ctrlKey && !e.metaKey ? ["t"] : [])].includes(e.key.toLowerCase())) { e.preventDefault(); toggleExpandAll(); }
      else if (((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "f") || (e.altKey && e.key === "/")) { e.preventDefault(); if (findSide.current) findSide.current(); else setFinding(true); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  const [reveal, setReveal] = useState<{ path: string; n: number } | null>(null);
  const projectPathRef = useRef<string | null>(null);
  const toolsRef = useRef<Map<string, Tool>>(new Map());
  const booted = useRef(false);
  const hasRun = useRef(false);
  const demoed = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);

  const listed = useRef<string | null>(null);
  /** Chats begun in this window: their files come only with their first answers, and each keeps its place in the list then. */
  const [begun, setBegun] = useState<Begun[]>([]);
  useEffect(() => setBegun((was) => begunNow(was, chats, Math.floor(Date.now() / 1000))), [chats]);
  /** The folder whose chats are known: before that nobody says that it has none. */ const [chatsOf, setChatsOf] = useState<string | null>(null);
  const refreshSessions = useCallback(async (id: string) => {
    listed.current = id;
    // The answer for a workspace that was left meanwhile is not this one's list.
    try { const found = await listProjectSessions(id); if (listed.current === id) { setSessions(found); setChatsOf(id); } setBegun((was) => stillBegun(was, id, found, chatsNow.current)); } catch (e) { setError(String(e)); }
  }, []);

  /** A saved chat on the screen while the chat above works on, out of sight: read from its file, nothing in it can be changed. */
  const [reading, setReading] = useState<Reading | null>(null);
  /** Or an empty chat to write in while the chat above works. It starts when its message is sent, which has to wait until then; `freshText` is kept meanwhile. */
  const [fresh, setFresh] = useState(false);
  const freshKey = newChatDraft(projectId);
  const [freshText, setFreshWords] = useState("");
  const setFreshText = (text: string) => { setFreshWords(text); saveDraft(freshKey, text); };
  const toSend = useRef<Waiting | null>(null);
  /** The same message as it stands in the chat while it waits. */
  const [early, setEarly] = useState<Turn | null>(null);
  /** The newest start whose Suites are up, or were given up on: a message that waited goes then, as one sent by hand does. */
  const [suitesUp, setSuitesUp] = useState(0);
  /** The start that was just begun takes the message when its chat is open; no other one does. */
  const sendWhenOpen = (text: string, from: string) => { toSend.current = { text, start: front.current, draft: from }; setEarly(line("user", text, { queued: true })); stick.current = afterSend().stick; };
  /** The message waits no longer: its words go back to the box they came from, or to the box of `to`. */
  const takeBack = useCallback((to?: string) => {
    const waiting = toSend.current;
    if (!waiting) return;
    toSend.current = null;
    setEarly(null);
    giveBack(to ?? waiting.draft, waiting.text, waiting.draft);
  }, []);
  const [openingChat, setOpeningChat] = useState<string | null>(null);
  /** Group Surf with no tab's chat in front: the chat there is stays out of sight. */
  const surfAway = group.on && !adding && !hasTab(group.tabs, phase === "starting" ? openingChat : sessionId);
  const beside = reading !== null || fresh || surfAway;
  /** Pressed while another chat was being opened: it comes after that one, and of several the last. Its text is on the screen meanwhile. */
  const [next, setNext] = useState<{ projectId: string; sessionId: string | null } | null>(null);
  const readPlace = useRef(0);
  const goBack = () => { setReading(null); setFresh(false); setNext(null); };
  const working = chatWorks(chat), others = useMemo(() => chatsBeside(chats), [chats]);
  /** Those of them that do something or ask: one resting in a tab is held, not at work. */
  const busyOthers = others.filter((o) => o.waits || atWork(chats.held[o.key].chat));
  /** `open`: what is known of a chat that is open here; it may have no file yet. */
  const read = async (pid: string, sid: string, title: string, open: Turn[] | null = null) => {
    if (!beside) readPlace.current = scroller.current?.scrollTop ?? 0;
    setFresh(false);
    setReading({ projectId: pid, sessionId: sid, title, turns: open, problem: null });
    if (projectId) void refreshSessions(projectId); // a chat begun just now is not in the list yet, and it is the way back
    if (open) return;
    const show = (found: Partial<Reading>) => setReading((r) => (r?.sessionId === sid ? { ...r, ...found } : r));
    const end = await readChatEnd(pid, sid);
    if (end) show({ entries: end, turns: endOnly(turnsFromHistory(end)) });
    await readChat(pid, sid).then((entries) => keepPlace(() => show({ entries, turns: turnsFromHistory(entries) })), (e) => show({ problem: String(e).replace(/^Error:\s*/, "") }));
  };
  /** The person reads on in what they were reading while a chat that waited starts under it. */
  const readsOn = useRef(false);
  useEffect(() => { if (phase === "starting" && !readsOn.current) goBack(); readsOn.current = false; }, [phase]);
  // Back at the working chat: at its newest line when it was followed there or a card waits, which then has the keyboard on its safe answer; else where the
  // person had left it (a hidden box forgets its place).
  useLayoutEffect(() => { 
    if (beside || !scroller.current) return;
    if (pending.length > 0) { stick.current = true; toBottom("instant"); focusCard(); }
    else if (stick.current) follow();
    else scroller.current.scrollTo({ top: readPlace.current, behavior: "instant" });
  }, [beside]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The box each chat's message on its way came from: its words leave the saved draft only when the engine has it. */
  const onItsWay = useRef(new Map<number, string>());
  const arrived = (key: number) => { const from = onItsWay.current.get(key); if (from !== undefined) taken(from); onItsWay.current.delete(key); };
  /** Chats whose last turn was turned away by the usage limit. */
  const atLimit = useRef(new Set<number>());

  /** An event changes the chat (`chatEvent`); here is only what it does outside the chat: a pane, the message box, something read again. */
  const onEvent = useCallback((event: UiEvent, key: number) => {
    setChats((all) => heard(all, key, event, moduleNamesRef.current));
    const it = chatOf(key), seen = it.isFront();
    if (event.kind === "peerMessage") notePeer();
    switch (event.kind) {
      case "agentStart":
        arrived(key);
        break;
      case "sessionChanged":
        if (seen && event.refresh) void refreshViewRef.current();
        break;
      case "toolStart":
        toolsRef.current.set(event.id, { callId: event.id, name: event.name, intent: event.intent, view: event.view, state: "running" });
        break;
      case "toolEnd": {
        const started = toolsRef.current.get(event.id);
        const path = started && !event.isError ? touchedPath(started, projectPathRef.current) : null;
        if (seen && path) { setReveal((r) => ({ path, n: (r?.n ?? 0) + 1 })); if (!seesFiles.current) setUnseen((all) => (all.includes(path) ? all : [...all, path])); }
        setFilesVersion((v) => v + 1);
        break;
      }
      case "promptResult":
        setFilesVersion((v) => v + 1);
        // A model the account cannot use is switched for the next best one, once, and the person is told in words.
        if (LIMITS.includes(event.status)) atLimit.current.add(key);
        if (event.error && !["completed", "limit", "limit_requests"].includes(event.status)) void modelErrorIsUnavailable(event.error).then((no) => (no ? modelFallback() : null)).then((sw) => {
          if (sw) { it.setTurns((all) => [...all, line("notice", switchedLine(sw.model.name))]); if (it.isFront()) void refreshViewRef.current(); }
        }).catch(quiet("the turn already shows why it ended"));
        break;
      case "loop":
        noteRepeat(event);
        break;
      case "screenAsk":
        void answerScreenAsk(event, { projectId: chatsNow.current.held[key]?.projectId ?? null, front: it.isFront(), from: null });
        break;
      case "resync":
        void it.ask(loadHistory).then((entries) => it.setTurns(turnsFromHistory(entries)));
        break;
      case "note":
        // A model switch also changes the name beside the message box, so that is read again.
        if (seen && event.source === "model") void refreshViewRef.current();
        if (event.source === "account") window.dispatchEvent(new Event("lios-account-note"));
        break;
      case "editorText":
        if (seen) setPrefill((p) => ({ text: event.text, n: (p?.n ?? 0) + 1 }));
        else { const of = it.now()?.sessionId; if (of) giveBack(of, event.text, of); }
        break;
    }
  }, [chatOf]);

  useEffect(() => { const up = () => setOnline(true), down = () => { netLostAt.current = Date.now(); setOnline(false); }; window.addEventListener("online", up); window.addEventListener("offline", down); return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); }; }, []);
  // Module tools appear a few seconds after a chat starts. Until they do, Send waits and says why, instead of letting the
  // first message meet a missing tool.
  const dev = useDevView();
  const [moduleNames, setModuleNames] = useState<ModuleName[]>([]);
  const [modulesLoaded, setModulesLoaded] = useState(false);
  const moduleNamesRef = useRef(moduleNames);
  moduleNamesRef.current = moduleNames;
  useEffect(() => { void listModules().then((v) => { setModuleNames(v.modules.map((m) => ({ enabled: m.enabled, id: m.id, name: m.name, servers: m.servers, display: m.display, tools: m.tools, examples: m.examples }))); setModulesLoaded(true); }).catch(quiet("the names of Suites are read again when a page changes")); }, [sessionId, shell.page?.page]); // Suites are switched on their page
  const watchModules = useCallback(async (it = here()) => {
    it.setModulesLate(null);
    const started = Date.now();
    for (;;) {
      if (!it.now()) return; // that chat has gone
      const waiting = await it.ask(modulesWaiting).catch(orElse([] as string[], "nothing is waited for when nobody can say what for"));
      it.setWaitingFor(waiting);
      if (waiting.length === 0) return;
      if (Date.now() - started > 45000) { it.setModulesLate(waiting); it.setWaitingFor([]); return; }
      await new Promise((r) => setTimeout(r, 600));
    }
  }, [here]);
  const focusMessage = () => document.querySelector<HTMLTextAreaElement>("textarea[aria-label=Message]")?.focus();
  const starts = useRef(0);
  /** `/session delete` was typed: the question stands under the chat it is about. */
  const [askDelete, setAskDelete] = useState(false);
  useEffect(() => setAskDelete(false), [sessionId]);
  /** The folder whose removal is being asked about. */
  const [removing, setRemoving] = useState<string | null>(null);
  useEffect(() => setRemoving(null), [projectId]);
  /** We close the chat: what it still says, its end above all, is no news. */
  const leave = useCallback(async () => {
    const key = ++starts.current;
    dropped(front.current); alive.current.add(key); front.current = key;
    setChats((all) => renumbered(all, key)); setEnded(false); setStopping(false);
    await stopConversation();
  }, []);
  const dropped = (key: number) => { alive.current.delete(key); runs.current.delete(key); };
  /** Where each chat beside stood when it was left; null at its newest line. */
  const places = useRef(new Map<number, number | null>());
  /** A new chat is being opened right now (known at once, before the window is drawn again). */
  const openingNew = useRef(false);
  /** Whether the chat in front goes on beside when another one comes. One whose engine was closed has nothing to go on with. */
  const staysBeside = () => mostNow.current > 1 && runs.current.has(front.current) && (atWork(inFront(chatsNow.current)) || inTabs(inFront(chatsNow.current).sessionId));
  /** Chats opened behind this one for a job: how many requests they had then. Until theirs is added they are not done, only not begun. */
  const forJob = useRef(new Map<number, number>());
  /** `why` is for the app's log only. A start that was overtaken by a later one shows nothing. */
  const beginNow = useCallback(async (project: string, resume: string | null, why: string, { known = null, back = false, anew = false }: {
    known?: (ReadLines & { place: number | null }) | null; /** Beside the one in front, which stays. */ back?: boolean;
    /** The chat in front itself is opened anew: its engine ends first, also when a command of it still runs, or the host answers that it is at work already. */ anew?: boolean;
  } = {}): Promise<number | null> => {
    const mine = ++starts.current;
    if (!back) {
      takeBack(); // it was written for the chat that was being opened until now
      setEnded(false); setStopping(false);
      setOpeningChat(resume);
    }
    if (__SUPPORT_TERMINAL__ && modeRef.current === "terminal") {
      // The full terminal runs the chat itself, so the protocol engine stays stopped.
      setTurns([]); setError(null); setSessionId(resume); setPhase("idle");
      setTerm((prev) => ({ projectId: project, resume, n: (prev?.n ?? 0) + 1 }));
      return null;
    }
    // A chat at work goes on beside this one where the host can hold more than one.
    const was = front.current, keep = !back && !anew && staysBeside();
    alive.current.add(mine);
    if (!back) {
      openingNew.current = resume === null;
      setError(null);
      if (keep) places.current.set(was, stick.current ? null : scroller.current?.scrollTop ?? null); else dropped(was);
      front.current = mine;
      // It stands at its newest line, or where the person was already reading it.
      stick.current = known?.place == null;
      setAway(!stick.current);
      if (known?.place != null) readPlace.current = known.place;
      nowOpen(0);
    }
    setChats((all) => started(all, mine, project, { keep, back }));
    // Late words of a start that was overtaken belong to a chat that is not held any more.
    const it = chatOf(mine), gone = () => !alive.current.has(mine);
    // What the chat's file says is on the screen until the engine has the chat open; a file that cannot be read is the engine's to judge.
    let read: ReadLines | null = known, opened = false;
    if (known) it.setTurns(known.turns);
    else if (resume) void readChatEnd(project, resume).then((end) => {
      if (end && !opened && !gone()) it.setTurns(endOnly(turnsFromHistory(end)));
      return readChat(project, resume);
    }).then((entries) => {
      if (opened || gone()) return;
      read = { entries, turns: turnsFromHistory(entries) };
      const turns = read.turns;
      keepPlace(() => it.setTurns(turns));
    }, quiet("the engine opens the chat itself and says when it cannot"));
    const hears = (event: Sequenced) => { if (gone()) return; onEvent(event, mine); if (event.kind === "stopping") it.setStopping(event.on); if (event.kind === "closed") { it.setEnded(true); it.setStopping(false); } };
    const show = (s: Started | Refused) => {
      if (s === "full") throw ux.noRoom;
      if (typeof s === "string") throw ux.atWorkElsewhere;
      opened = true;
      if (gone()) return;
      hasRun.current = true;
      runs.current.set(mine, s.run);
      if (it.isFront()) nowOpen(s.run);
      const lines = settled(read, s.history);
      if (back) forJob.current.set(mine, requestsIn(lines));
      it.setTurns(lines);
      it.setIsNew(!s.resumed);
      it.setSessionId(s.sessionId);
      it.setTeam(s.team === true);
      it.setPhase("ready");
      void watchModules(chatOf(mine)).then(() => { if (it.isFront()) setSuitesUp(mine); });
      if (project === listed.current || !back) void refreshSessions(project);
    };
    try {
      await newWindow.current;
      if (gone()) return null;
      if (anew) { await stopConversation(); if (gone()) return null; }
      let s = await startConversation(project, resume, why, hears, back);
      // Done a moment ago, and this window has let it go already: the host ends its engine now, then the chat opens from its file.
      for (let tries = 0; tries < 10 && !back && typeof s === "string" && s.startsWith("atWork:") && atWorkAs(s, runs.current) === null && !gone(); tries++) {
        await letChatGo(Number(s.slice(7))).catch(quiet("it is still at work; asked again in a moment"));
        await new Promise((r) => setTimeout(r, 150));
        s = await startConversation(project, resume, why, hears, back);
      }
      if (gone()) return null;
      // It is at work already, and this window holds it: that one comes to the front, no second one is opened.
      const held = back ? null : atWorkAs(s, runs.current);
      if (held !== null && !gone()) { bringNow.current(held); return null; }
      show(s);
      return gone() ? null : mine;
    } catch (e) {
      if (gone()) return null;
      opened = true;
      if (back) { dropped(mine); setChats((all) => letGo(all, mine)); throw e; }
      // A chat that could not be opened again stays the chat in front, with what was read of it: no new one takes its place, and what was written for it goes back to the box.
      if (resume) { opened = false; it.setSessionId(resume); it.setEnded(true); setOpeningChat(null); takeBack(); }
      it.setPhase("failed"); setError(String(e)); return null;
    } finally { if (front.current === mine) openingNew.current = false; }
  }, [onEvent, refreshSessions, takeBack, chatOf, watchModules]);

  const opening = useRef<Opening>(new Map());
  const begin = useCallback((project: string, resume: string | null, why: string, how: Parameters<typeof beginNow>[3] = {}): Promise<number | null> => {
    if (!resume || how.anew) return beginNow(project, resume, why, how);
    return openOnce(opening.current, resume, how.back === true, {
      start: () => beginNow(project, resume, why, how), front: () => front.current,
      say: () => { const words = "That chat is opening already. It comes to the front in a moment."; if (groupNow.current.on) setSurfNote(words); else chatOf(front.current).setTurns((all) => [...all, line("notice", words)]); },
      take: (key) => { if (!alive.current.has(key)) return false; forJob.current.delete(key); bringNow.current(key); return true; },
    });
  }, [beginNow, chatOf]);

  /** A chat at work beside comes back to the screen, as it is: nothing is read or started. */
  const bringNow = useRef<(key: number) => void>(() => {});
  const bring = (key: number) => {
    const was = front.current, to = chatsNow.current.held[key];
    if (to) leaveSurfFor(to.chat.sessionId);
    if (key === was || !to || !alive.current.has(key)) return;
    const keep = staysBeside();
    if (keep) places.current.set(was, stick.current ? null : scroller.current?.scrollTop ?? null); else dropped(was);
    const place = places.current.get(key) ?? null, run = runs.current.get(key) ?? 0;
    places.current.delete(key);
    front.current = key;
    setChats((all) => broughtFront(all, key, keep));
    nowOpen(run);
    void bringFront(run).catch((e) => {
      // Its engine ended in this very moment: the chat is in its file, and is opened from there.
      const chat = to.chat;
      if (front.current !== key || !to.projectId || !chat.sessionId) { tell("That chat could not be brought back.")(e); return; }
      setChats((all) => withChat(all, key, (c) => ({ ...c, phase: "ready", running: [], pending: [] })));
      void begin(to.projectId, chat.sessionId, "its engine had just ended");
    });
    takeBack(); goBack(); setOpeningChat(null); setError(null);
    stick.current = place === null; setAway(place !== null);
    if (to.projectId && to.projectId !== projectId) { setTerm(null); setProjectId(to.projectId); void refreshSessions(to.projectId); }
    requestAnimationFrame(() => { if (place === null) toBottom("instant"); else scroller.current?.scrollTo({ top: place, behavior: "instant" }); if (to.chat.pending.length > 0) focusCard(); });
  };
  bringNow.current = bring;

  const selectProject = useCallback(async (id: string) => {
    goBack();
    setSurfOn(false);
    setTerm(null);
    // A chat at work goes on beside; nothing is started in the other folder yet.
    if (staysBeside()) {
      const key = ++starts.current;
      places.current.set(front.current, stick.current ? null : scroller.current?.scrollTop ?? null);
      alive.current.add(key); front.current = key; nowOpen(0);
      setChats((all) => started(all, key, id, { keep: true }));
    } else await leave();
    setProjectId(id);
    setSessionId(null);
    setTurns([]);
    setPhase("idle");
    setError(null);
    await refreshSessions(id);
  }, [refreshSessions]);

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void (async () => {
      const [list, last] = await Promise.all([listProjects(), lastView()]);
      setProjects(list);
      const target = startProject(list, last.projectId);
      if (!target) return;
      setProjectId(target.id);
      void refreshSessions(target.id);
      const chat = target.id === last.projectId ? last.sessionId : null;
      // Tabs of Group Surf come back and wait: nothing is started until the person presses one.
      if (groupNow.current.on) return;
      // Demo builds with a scripted prompt open a conversation straight away so there is something to see. A chat the person has chosen by now stays.
      if ((chat || (await demoPrompt())) && starts.current === 0) void begin(target.id, chat, "at launch");
    })().catch((e) => setError(String(e))).finally(() => setLaunching(false));
  }, [begin, refreshSessions]);

  // Signing in finishes by itself: the banner clears, the model chip updates and a short line says who is connected.
  useEffect(() => {
    void initSignIn();
    return onConnected((e) => {
      setModelMissing(false);
      setConnectedNote(withoutNames(connectedWords(e), namesHidden()));
      void needsModel().then(setModelMissing).catch(quiet("the model button says it when one is missing"));
      void refreshViewRef.current();
    });
  }, []);
  useEffect(() => {
    if (!launching && phase !== "starting") void needsModel().then(setModelMissing).catch(instead(setModelMissing, false, "the engine says itself when a message has no model"));
  }, [phase, launching]);

  const refreshView = useCallback(async () => {
    // An answer about the chat that was open before says nothing about this one.
    const it = here(), seen = await it.ask(sessionView).catch(orElse(null, "the line under the box then names no model"));
    it.setView(seen);
  }, [here]);
  refreshViewRef.current = refreshView;
  useEffect(() => {
    if (phase === "ready") void refreshView();
    if (phase === "idle" || phase === "failed") { setView(null); setQueue({ steering: [], followUp: [] }); }
  }, [phase, refreshView]);

  // Tool results and finished turns can change the todo list and queue.
  useEffect(() => { if (filesVersion > 0 && (phase === "ready" || phase === "busy")) void refreshView(); }, [filesVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const [historyPicker, setHistoryPicker] = useState<HistoryPicker | null>(null);
  /** Moves the chat to another point of its history, as the engine's pickers do: work still running stops first, the chat is drawn again from there, and a
   *  message of the person's own comes back into the message box. Stopping the summary opens the picker again. */
  const moveTo: MoveTo = async (entryId, { summarize, instructions }) => {
    const from = historyPicker, it = here();
    try {
      if (activity !== null) await it.ask(abortPrompt);
      if (summarize) { setHistoryPicker(null); it.setSummarizing(true); }
      const moved = await it.ask(() => engineCommand("navigate_tree", { entryId, summarize, ...(instructions ? { customInstructions: instructions } : {}) })) as { cancelled?: boolean; aborted?: boolean; editorText?: string };
      if (moved.aborted) { setHistoryPicker(from); return null; }
      setHistoryPicker(null);
      if (moved.cancelled) return null;
      const saved = await it.ask(loadHistory);
      it.setTurns(turnsFromHistory(saved));
      if (moved.editorText !== undefined && it.isFront()) setPrefill((p) => ({ text: moved.editorText!, n: (p?.n ?? 0) + 1, add: true }));
      if (it.isFront()) await refreshView();
      return null;
    } catch (e) {
      const why = humanErrorOr(e, ux.didNotFinish);
      if (summarize) it.setTurns((all) => [...all, line("notice", why)]);
      return why;
    } finally { it.setSummarizing(false); }
  };
  /** `/tan`: a copy of this chat, as it was after its last whole answer, does the job beside it. Gives back why it cannot begin now, the words then stay in the box; what goes wrong later brings them back. */
  const besideNow = (words: string): string | null => {
    const it = here(), box = draftKey, tell = (text: string) => it.setTurns((all) => [...all, line("notice", text)]);
    if (!projectId || !sessionId || !turns.some((t) => t.role === "assistant")) return ux.besideNothing;
    if (!roomFor(counted(chats, group.tabs), most)) return ux.noRoom;
    void (async () => {
      const copy = await copyBeside(projectId, sessionId, words), key = await begin(projectId, copy, "a job beside the chat", { back: true });
      if (key === null) throw ux.besideNot;
      await watchModules(chatOf(key));
      try {
        if (chatOf(key).now()?.phase !== "ready") throw ux.besideNot;
        chatOf(key).setView((v) => v && { ...v, sessionId: copy, sessionName: words.replace(/\s+/g, " ").slice(0, 60) }); // as the host names the copy
        tell(ux.besideWorks); // said now: sending is over only when the job is
        await submitIn(key, words, [], copy, true);
      } finally { forJob.current.delete(key); setChats((all) => ({ ...all })); } // what did not begin gives its place free
    })().catch((e) => { tell(String(e)); giveBack(box, `/tan ${words}`); });
    return null;
  };
  /** `/wt` and `/move`: the host closes the chat, moves it and it is opened again there, with the question about that folder if it has one. */
  const moveNow = async (to: { branch?: string; folder?: string }) => {
    const it = here(), from = projectId, id = sessionId;
    if (!from || !id) { say(ux.moveNothing); return; }
    it.setTurns((all) => [...all, line("notice", ux.moving)]);
    try {
      const there = await moveChat(from, id, to);
      setProjects(await listProjects());
      if (!it.isFront()) return;
      setTerm(null); setProjectId(there.projectId);
      void refreshSessions(there.projectId);
      setTabs((tabs) => movedTab(tabs, id, { sessionId: there.sessionId, projectId: there.projectId }));
      await begin(there.projectId, there.sessionId, "moved to another folder");
    } catch (e) { it.setTurns((all) => [...all, line("notice", String(e))]); }
  };
  /** The whole chat as a clean page, with the system's own print dialog; what goes wrong stands in the chat. */
  const printNow = async () => {
    const it = here(); if (!projectId || !sessionId) return;
    try { await printChat(projectId, sessionId); } catch (e) { it.setTurns((all) => [...all, line("notice", String(e))]); }
  };
  const mayPrint = projectId !== null && sessionId !== null && turns.some((t) => t.role === "assistant");
  const forkNow = async () => {
    const it = here();
    try {
      if (activity !== null) await it.ask(abortPrompt);
      await it.ask(forkChat);
      it.setTurns((all) => [...all, line("notice", "Session forked")]);
      if (projectId) await refreshSessions(projectId);
      if (it.isFront()) await refreshView();
    } catch (e) { it.setTurns((all) => [...all, line("notice", String(e))]); }
  };

  const scroller = useRef<HTMLDivElement>(null);
  /** The whole chat takes the place of its end: what the person is reading stays where it is. The line at the top of what is seen is found again by its
   *  number counted from the newest, which the earlier lines do not change. */
  const keepPlace = (apply: () => void) => {
    const box = stick.current ? null : scroller.current;
    const lines = () => (box ? [...box.querySelectorAll<HTMLElement>(".talk-part > *")] : []), top = () => box!.getBoundingClientRect().top;
    const before = lines(), at = box ? before.findIndex((line) => line.getBoundingClientRect().bottom > top()) : -1;
    const fromEnd = before.length - at, was = at < 0 ? 0 : before[at]!.getBoundingClientRect().top - top();
    flushSync(apply);
    if (!box || at < 0) return;
    const hold = () => { const now = lines(), same = now[now.length - fromEnd]; if (same) box.scrollTop += same.getBoundingClientRect().top - top() - was; };
    hold();
    // Again while the earlier parts arrive: they are drawn in the frames that follow.
    requestAnimationFrame(() => requestAnimationFrame(hold));
    setTimeout(hold, 300);
  };
  const stick = useRef(FOLLOWING.stick);
  const lastTop = useRef(0);
  const lastHeight = useRef(0);
  /** What the person does to move the chat; until when our own soft way to the end lasts; whether something in the chat was pressed since the last news: what grows then is a step
   *  they opened, and they want to see its beginning. */
  const acts = useRef(new Acts()), gliding = useRef(0), pressed = useRef(false);
  /** The line read by whoever is further up, and until when a new width may still move it. */
  const place = useRef(new ReadingPlace()), settles = useRef(0);
  const [away, setAway] = useState(FOLLOWING.away);
  const onScroll = () => {
    const el = scroller.current; if (!el) return;
    const now = performance.now(), acting = acts.current.on(now), f = afterMove(el, acting, { stick: stick.current, away: !stick.current, top: lastTop.current, height: lastHeight.current });
    lastTop.current = el.scrollTop; lastHeight.current = el.scrollHeight; stick.current = f.stick; setAway(f.away);
    if (f.stick) place.current.drop(); else if (acting) place.current.note(el); else if (now < settles.current) place.current.restore(el);
    // Moved away by nobody: back to the end.
    if (f.stick && !acting && !pressed.current && now > gliding.current && el.scrollHeight - el.scrollTop - el.clientHeight > 1) toBottom("instant");
  };
  useEffect(() => watchInput(), []);
  useEffect(() => watchRightClick(), []);
  // The chat's own box is scrolled, nothing around it: scrollIntoView would also move the window's frame.
  const toBottom = useCallback((behavior: ScrollBehavior) => { const el = scroller.current; if (!el) return; el.scrollTo({ top: el.scrollHeight, behavior }); gliding.current = behavior === "smooth" ? performance.now() + 1000 : 0; }, []);
  const follow = useCallback(() => { if (shouldScrollOnNew({ stick: stick.current, away: false })) toBottom("instant"); }, []);
  useLayoutEffect(() => { pressed.current = false; follow(); }, [follow, turns, early, activity, pending, background, paused]); // before the picture is drawn: what comes takes its room from the chat above in the same picture
  // A change a Suite's page asked for raises the same card the AI's changes do.
  useEffect(() => {
    let off: (() => void) | undefined;
    void onPanelDialog((p) => setPending((all) => [...all, p]), (id) => setPending((all) => all.filter((x) => x.id !== id))).then((f) => { off = f; }, quiet("no questions from Suites can come without the host"));
    return () => off?.();
  }, []);
  const jumpToLatest = () => { const f = afterJump(); stick.current = f.stick; setAway(f.away); toBottom(stands() ? "instant" : "smooth"); };

  // A tab's words are its own from the first moment, also while nothing is said in it: two new chats never share a box.
  const draftKey = phase !== "starting" && sessionId && hasTab(group.tabs, sessionId) ? sessionId : draftOf({ phase, opening: openingChat, sessionId, said: turns.length > 0 || phase === "failed", projectId });
  /** The chat that was in front when the window was last drawn: words go along only when a new chat gets its number, never to another chat. */
  const frontWas = useRef(chats.front);
  const sameFront = frontWas.current === chats.front;
  useEffect(() => { frontWas.current = chats.front; setHistoryPicker(null); setFinding(false); }, [chats.front]);
  const lastSent = useRef<{ chat: string | null; text: string; images: Attachment[] } | null>(null);
  const submit = (override: string, images: Attachment[] = [], from = draftKey, held = false) => submitIn(front.current, override, images, from, held);
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    const repeat = (e: Event) => void submitRef.current((e as CustomEvent<string>).detail, []);
    window.addEventListener(REPEAT_SEND, repeat);
    return () => window.removeEventListener(REPEAT_SEND, repeat);
  }, []);
  /** `.` alone: the AI takes its work up again from where the chat stands, as after Stop. The AI does not see the letter, so a line says what it did. */
  const goOn = (it: ReturnType<typeof chatOf>, typed: string) => {
    if (it.isFront()) stick.current = afterSend().stick;
    it.setTurns((all) => [...all, line("notice", ux.wentOn(typed))]);
    void it.ask(() => engineCommand("resume")).catch((e) => { it.setTurns((all) => [...all, line("notice", String(e))]); });
  };
  /** False when that chat could not take it: nothing was sent. */
  const [keyAsks, setKeyAsks] = useState<Record<number, KeyAsk>>({});
  const askAboutKey = (key: number, ask?: KeyAsk) => setKeyAsks(({ [key]: _, ...all }) => ask ? { ...all, [key]: ask } : all);
  const submitIn = async (key: number, override: string, images: Attachment[], from: string, held = false): Promise<boolean> => {
    const message = override.trim(), it = chatOf(key), of = it.now();
    if ((!message && images.length === 0) || of?.phase !== "ready" || wokenTurn(of)) return false;
    sure(key);
    const wentAt = Date.now();
    if (goesOnAlone(message, images.length, view?.continueShortcuts)) { goOn(it, message); return true; }
    if (!held) holdSent(from, message);
    onItsWay.current.set(key, from);
    atLimit.current.delete(key);
    // It has its entry, and is written in again: from now on it stands where every other chat would.
    if (sessions.some((s) => s.id === of.sessionId)) setBegun((was) => (was.some((b) => b.id === of.sessionId) ? was.filter((b) => b.id !== of.sessionId) : was));
    // The box on the screen: a chat in which nothing is said (any more) still has the one of a new chat.
    const boxNow = () => (it.now()?.turns.length ? chatOfIt ?? from : from);
    const chatOfIt = of.sessionId, folder = chatsNow.current.held[key]?.projectId ?? projectId;
    lastSent.current = { chat: chatOfIt, text: message, images };
    it.setPhase("busy");
    it.setRunSince(Date.now()); // the "Thinking…" line is drawn from this, before any engine event
    if (it.isFront()) stick.current = afterSend().stick;
    // What a command of one chat writes is not known before: said once, where the second chat in a folder begins.
    const shares = of.turns.length === 0 && Object.entries(chatsNow.current.held).some(([k, h]) => Number(k) !== key && h.projectId === folder && atWork(h.chat));
    it.setTurns((all) => [...all, ...(shares ? [line("notice", ux.sameFolder)] : []), line("user", message, images.length ? { sent: images } : undefined)]);
    try {
      const { status } = await it.ask(() => sendPrompt(message, images));
      if (brokeForTheNet(status, wentAt, netLostAt.current, navigator.onLine)) netWait.current.add(key, wentAt);
      if ((atLimit.current.has(key) || LIMITS.includes(status ?? "")) && unanswered(it.now()?.turns ?? [], message)) {
        // Nothing came of it: it stands in the box again and not in the chat, to be sent when the limit is raised.
        onItsWay.current.delete(key);
        const left = unanswered(it.now()?.turns ?? [], message);
        it.setTurns((all) => unanswered(all, message) ?? all);
        refused(left?.length === 0 ? from : chatOfIt ?? from, message, from, images);
      } else arrived(key);
    } catch (e) {
      if (heldForKey(e)) {
        // It stays on its way, so it is not lost, until the person has said how it goes on.
        it.setTurns((all) => unanswered(all, message) ?? all);
        askAboutKey(key, { message, images, send: (m) => void submitIn(key, m, images, from), back: () => { onItsWay.current.delete(key); refused(boxNow(), message, from, images); } });
        it.setPhase((p) => (p === "busy" ? "ready" : p)); it.setRunSince(null);
        return true;
      }
      // Refused before it began: the words are in the box again, and only there. Once the turn had begun they are in the chat.
      if (onItsWay.current.get(key) === from) {
        onItsWay.current.delete(key);
        const box = unanswered(it.now()?.turns ?? [], message)?.length === 0 ? from : chatOfIt ?? from;
        it.setTurns((all) => unanswered(all, message) ?? all);
        // No AI yet: the choice is opened, and the words go out by themselves once one is chosen.
        if (noAi(e)) {
          giveBack(box, message, from, images);
          setForAi((all) => (all.includes(box) ? all : [...all, box]));
          openAccount();
          it.setPhase((p) => (p === "busy" ? "ready" : p)); it.setRunSince(null);
          return true;
        }
        refused(box, message, from, images);
      }
      // A model that holds too little: the refusal comes with the way to another.
      it.setTurns((all) => [...all, /too small for LiOS-Surf/.test(String(e)) ? line("note", String(e).replace(/^Error:\s*/, ""), { note: { tone: "error", source: "error", chooseAi: true }, unfinished: true }) : line("notice", String(e))]);
    }
    it.setPhase((p) => (p === "busy" ? "ready" : p));
    it.setRunSince(null);
    if (folder && folder === listed.current) void refreshSessions(folder);
    if (it.isFront() && changesFooter(message)) void refreshViewRef.current();
    if (override && it.isFront() && (await demoStop())) { await leave(); setPhase("idle"); }
    return true;
  };

  const busy = phase === "starting";
  /** Another chat has to wait: this one is being opened, or has a message that goes first. */
  const held = busy || early !== null;

  // What was written before its chat was open is sent once it is, to that chat. When another chat was opened before that, it is a draft again.
  useEffect(() => {
    const waiting = toSend.current;
    const due = waiting ? dueMessage(waiting, front.current, phase) : "wait";
    if (!waiting || due === "wait" || (due === "send" && suitesUp !== waiting.start)) return;
    if (due !== "send") { takeBack(); if (waiting.draft === freshKey) setFreshWords(loadDraft(freshKey)); return; }
    toSend.current = null;
    setEarly(null);
    void submit(waiting.text, [], waiting.draft, true);
  }, [phase, openingChat, suitesUp]); // eslint-disable-line react-hooks/exhaustive-deps

  // The chat pressed meanwhile, now that the one before it is open. A message that waited goes first; its answer is not cut off: then the pressed one is beside it.
  useEffect(() => {
    if (!next || held) return; // as drawn: the message that went just now is only known as running from the next drawing on
    setNext(null);
    const isBeside = others.find((o) => o.sessionId !== null && o.sessionId === next.sessionId);
    if (isBeside) { bring(isBeside.key); return; }
    if (working && !(most > 1 && roomFor(counted(chats, group.tabs), most))) return;
    const box = document.querySelector('[data-testid="reading-scroll"]');
    const place = box && box.scrollHeight - box.scrollTop - box.clientHeight >= NEAR_PX ? box.scrollTop : null;
    const known = reading?.entries && reading.turns && reading.sessionId === next.sessionId ? { entries: reading.entries, turns: reading.turns, place } : null;
    if (next.projectId !== projectId) { setTerm(null); setProjectId(next.projectId); void refreshSessions(next.projectId); }
    void begin(next.projectId, next.sessionId, "pressed while another opened", { known });
    if (fresh) requestAnimationFrame(() => requestAnimationFrame(focusMessage));
  }, [next, phase, early, working]); // eslint-disable-line react-hooks/exhaustive-deps

  // The engine gives an unnamed chat a name while it answers: the list of chats shows it at once.
  const chatName = view?.sessionName;
  useEffect(() => { if (projectId && chatName) void refreshSessions(projectId); }, [projectId, chatName, refreshSessions]);
  const engineBusy = extras.working[extras.working.length - 1];
  const firstBlockWaiting = runSince !== null && awaitingFirstBlock(turns);
  /** A command from the message box (`!`, `!!`, `$`, `$$`) through the engine's own user-bash. The engine answers when the command ends (it
   *  streams nothing meanwhile), so the block shows "Running" with a clock and then the whole output and the exit code. */
  const runShell = async (r: { command: string; shown: string; python: boolean; hidden: boolean }) => {
    const id = turnId(), it = here();
    const base: ShellRun = { id, command: r.command, shown: r.shown, python: r.python, hidden: r.hidden, state: "running", output: "", exitCode: null, cancelled: false, truncated: false, startedAt: Date.now() };
    const set = (patch: Partial<ShellRun>) => it.setTurns((all) => all.map((t) => (t.id === id && t.shell ? { ...t, shell: { ...t.shell, ...patch } } : t)));
    it.setTurns((all) => [...all, { id, role: "shell", text: "", shell: base }]);
    try {
      const out = (await engineCommand("bash", { command: r.command, ...(r.hidden ? { excludeFromContext: true } : {}) })) as { output?: string; exitCode?: number; cancelled?: boolean; truncated?: boolean };
      set({ state: "done", output: String(out?.output ?? "").replace(/\s+$/, ""), exitCode: out?.exitCode ?? 0, cancelled: !!out?.cancelled, truncated: !!out?.truncated, ms: Date.now() - base.startedAt });
    } catch (e) { set({ state: "failed", output: brand(String(e)), ms: Date.now() - base.startedAt }); }
  };
  /** The chat to open when this one has ended: itself, if something was said in it. */
  const sameChat = ended && (turns.length > 0 || phase === "failed") ? sessionId : null;
  /** The host takes some settings only while no chat runs: close it, change them, and open the same chat again whatever came of it. */
  const whileClosed = async (change: () => Promise<void>) => {
    if (working || phase === "starting" || busyOthers.length > 0) throw ux.saveWhenDone;
    for (const o of others) await letGoIdle(o.key); // those resting in a tab are opened again when pressed
    const again = (phase === "ready" || ended) && turns.length > 0 ? sessionId : null;
    await leave(); // also one whose AI has ended: the host still holds it
    try { await change(); } finally { if (projectId) void begin(projectId, again, "own endpoint"); }
  };
  /** Stop. What waits for the AI comes back into the box first, as in the terminal (input-controller.ts 1313), so it neither runs nor is lost. */
  const stop = async (it: ReturnType<typeof chatOf> = here(), box: string = draftKey): Promise<string | null> => {
    sure(it.key);
    let failed: string | null = null;
    const say = (e: unknown) => { failed = String(e).replace(/^Error: /, ""); it.setTurns((all) => [...all, line("notice", String(e))]); };
    try {
      const back = backInTheBox(await it.ask(() => engineCommand("abort_and_restore_queue")));
      if (back.messages.length || back.pictures.length) {
        giveBack(box, back.messages.join("\n\n"), box, back.pictures);
        it.setTurns((all) => withoutMessages(all, back.messages));
      }
    } catch (e) { say(e); }
    // The host's own stop as well: it also marks the open tasks as stopped.
    await it.ask(abortPrompt).catch(say);
    return failed;
  };
  /** The engine goes on with the turn that failed or was stopped: the message is not sent twice and finished steps stay done. */
  const retry = async (it: ReturnType<typeof chatOf> = here(), says?: string) => {
    const of = it.now();
    if (of?.phase !== "ready") return;
    const goesOn = of.turns.at(-1)?.unfinished === true;
    sure(it.key);
    it.setPhase("busy"); it.setRunSince(Date.now()); if (it.isFront()) stick.current = afterSend().stick;
    if (says) it.setTurns((all) => [...all, line("notice", says)]);
    try {
      const did = await it.ask(() => sendPrompt("/retry"));
      // A turn cut off by a crash left no failed answer to try again: "." is the engine's own "go on", and says nothing in the chat.
      if (did.status === null && goesOn) { it.setTurns((all) => all.filter((t) => t.text.trim() !== "Nothing to retry.")); await it.ask(() => sendPrompt(".")); }
    } catch (e) { it.setTurns((all) => [...all, line("notice", String(e))]); }
    it.setPhase((p) => (p === "busy" ? "ready" : p)); it.setRunSince(null);
    if (projectId) void refreshSessions(projectId);
  };
  /** F5 while the AI works, as in the terminal: the request in flight is stopped and tried again. */
  const again = useRef(0);
  // Each chat whose turn broke while the internet was gone goes on, once, when the AI's company answers again. Not by itself: with a step whose effect is not
  // known, when the chat stands at its limit or everything is paused, after 12 hours, or when the chat is not open any more.
  const netAsking = useRef(false);
  const goOnNet = useRef(async () => {});
  goOnNet.current = async () => {
    if (netAsking.current || !navigator.onLine) return;
    netAsking.current = true;
    // One after another: a company that does not answer for one chat holds up none of the others.
    for (const key of netWait.current.due(Date.now())) {
      const chat = chatsNow.current.held[key]?.chat;
      if (!chat || paused === true || atLimit.current.has(key)) { netWait.current.forget(key); continue; }
      if (chat.phase !== "ready") continue;
      const it = chatOf(key);
      const back = await it.ask(modelAnswers).catch(quiet("it is asked again later"));
      const now = it.now();
      if (!back || now?.phase !== "ready" || !netWait.current.waits(key)) continue;
      netWait.current.forget(key);
      if (!now.turns.at(-1)?.unfinished) continue;
      const steps = unsureSteps(now.turns);
      if (steps.length) setUnsure((all) => ({ ...all, [key]: steps.map((s) => `“${s}”`).join(" and ") }));
      else void retry(it, "The internet was gone and is back: going on where it broke off. Your message is not sent again.");
    }
    netAsking.current = false;
  };
  useEffect(() => { const id = setInterval(() => void goOnNet.current(), 5000); return () => clearInterval(id); }, []);
  useEffect(() => { if (online) { netWait.current.soon(); void goOnNet.current(); } }, [online]);
  const retryKey = () => { if (phase === "ready") void retry(); else if (phase === "busy") { again.current = front.current; void abortPrompt(); } };
  useEffect(() => { if (phase === "ready" && again.current && again.current === front.current) { again.current = 0; void retry(); } }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastSaid = turns.filter((t) => t.role === "user").at(-1)?.text;
  /** Only a message of this window: of one from a chat opened again the pictures are not at hand. */
  const askAgain = lastSent.current && lastSent.current.text === lastSaid && lastSent.current.chat === sessionId ? () => { const m = lastSent.current; if (m) void submit(m.text, m.images); } : undefined;

  useEffect(() => {
    if (phase !== "ready" || demoed.current) return;
    demoed.current = true;
    void demoSettings().then((s) => { if (s) openPage("account"); });
    void demoPrompt().then((m) => { if (m) void submit(m); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  /** F67: an example job's made-up files in a folder of their own, that folder open, and the request in the box. Nothing is sent. */
  const startExample = async (example: Example) => {
    try {
      const project = await addProject(await exampleFolder(example.folder, example.files));
      setProjects(await listProjects());
      await selectProject(project.id);
      shell.leaveStage(); setTimeout(() => wish("in-box", example.words), 0);
    } catch (e) { setError(humanError(e, "make the example folder")); }
  };

  const add = async () => {
    const chosen = await chooseFolder({ directory: true, multiple: false, title: "Choose a project folder" });
    if (typeof chosen !== "string") return;
    try {
      const project = await addProject(chosen);
      setProjects(await listProjects());
      await selectProject(project.id);
    } catch (e) { setError(humanError(e, "open that folder")); }
  };

  const remove = async (id: string) => {
    try {
      const chats = await listProjectSessions(id).catch(orElse([], "only the drafts of its chats stay behind"));
      await removeProject(id);
      // The host let its resting chats go; the window holds them no longer.
      const gone = Object.entries(chatsNow.current.held).filter(([, h]) => h.projectId === id).map(([key]) => Number(key));
      gone.forEach(dropped);
      setChats((all) => gone.filter((key) => key !== all.front).reduce(letGo, all));
      forgetDrafts([newChatDraft(id), ...chats.map((c) => c.id)]);
      setProjects(await listProjects());
      setProjectId(null); setSessions([]); setSessionId(null); setTurns([]); setPhase("idle");
    } catch (e) { setError(String(e)); }
  };

  /** When a card was last answered, and of which chat. */
  const lastAnswer = useRef({ key: -1, at: 0 });
  /** The answer to a card of the chat with this number. A second press finds the card gone, so one card is answered once. */
  const reply = (key: number, id: string, answer: DialogAnswer, note?: string) => {
    // Above the tabs the next chat's card moves under the pointer when one goes: the second press of a double press is not for it.
    if (lastAnswer.current.key !== key && Date.now() - lastAnswer.current.at < 700) return;
    const it = chatOf(key), waiting = it.now()?.pending ?? [], asked = waiting.find((p) => p.id === id);
    if (!asked) return;
    lastAnswer.current = { key, at: Date.now() };
    // Skipping a question form ends the turn as aborted; remember it so the chat says so instead of a bare "Stopped.".
    if (skipsQuestion(answer, waiting, id)) it.setSkippedAsk(true);
    it.setPending((all) => all.filter((p) => p.id !== id));
    // Not taken by the host (a yes that no press on this card stands behind): the question stays.
    void answerDialog(asked.run, id, answer, traceFor(id), pressFor(id)).then(() => {
      // A form has no place for notes, so they follow as words of the person's own, into the same turn.
      if (note && it.isFront()) queueWords(note, "steer", []); else if (note) it.setTurns((all) => [...all, line("notice", ux.formNoteLost(note))]);
    }).catch((e) => { if (String(e).includes(NOT_TAKEN)) it.setPending((all) => [{ ...asked, note: String(e), draft: keepable(asked.dialog, answer) }, ...all]); else it.setTurns((all) => [...all, line("note", ux.answerLost(String(e)), { note: { tone: "error", source: "answer" } })]); });
  };

  const switchMode = async (next: "terminal" | "chat", start?: string) => {
    if (next === modeRef.current) {
      // Already in the terminal: just type the command into it.
      if (__SUPPORT_TERMINAL__ && next === "terminal" && start) void terminalWrite(`${start}\r`).catch(quiet("the terminal shows itself that nothing was typed"));
      return;
    }
    modeRef.current = next;
    localStorage.setItem("lios.mode", next);
    setModeState(next);
    if (!projectId) return;
    if (next === "chat") {
      setTerm(null); // closes the terminal
      let target = sessionId;
      try { target = target ?? (await listProjectSessions(projectId))[0]?.id ?? null; } catch { /* start a new chat */ }
      await begin(projectId, target, "terminal closed");
    } else {
      await leave();
      setTurns([]); setPhase("idle");
      setTerm((prev) => ({ projectId, resume: sessionId, n: (prev?.n ?? 0) + 1, start }));
    }
  };

  // While the terminal runs, new chats and written files appear in the side panes.
  useEffect(() => {
    if (mode !== "terminal" || !term) return;
    const timer = setInterval(() => { void refreshSessions(term.projectId); setFilesVersion((v) => v + 1); }, 4000);
    return () => clearInterval(timer);
  }, [mode, term, refreshSessions]);

  /** A message for a new chat that waits until there is a place for it. */
  const [forRoom, setForRoom] = useState<WaitsForRoom | null>(null);
  // Looked at once a second while something waits: the AI is chosen on the account page, by signing in or with an own endpoint.
  const forAiNow = useRef<() => void>(() => {});
  forAiNow.current = () => {
    for (const box of forAi) {
      const key = box === draftKey ? front.current : Number(Object.entries(chatsNow.current.held).find(([, h]) => h.chat.sessionId === box)?.[0] ?? NaN);
      const done = () => setForAi((all) => all.filter((b) => b !== box));
      if (!loadDraft(box).trim() && !picturesOf(box).length) { done(); continue; }
      if (Number.isNaN(key) || chatsNow.current.held[key]?.chat.phase !== "ready") continue;
      void chatOf(key).ask(needsModelHere).then((missing) => {
        if (missing || chatsNow.current.held[key]?.chat.phase !== "ready") return;
        done();
        const words = takeOut(box);
        if (words.text || words.pictures.length) void submitIn(key, words.text, words.pictures, box);
      }, quiet("it is looked at again in a second"));
    }
  };
  useEffect(() => {
    if (!forAi.length) return;
    const id = setInterval(() => forAiNow.current(), 1000);
    return () => clearInterval(id);
  }, [forAi.length]);
  const notYet = () => { if (!forRoom) return; const w = forRoom; setForRoom(null); giveBack(w.draft, w.text, w.draft); if (w.draft === freshKey) setFreshWords(loadDraft(freshKey)); };
  useEffect(() => {
    if (!forRoom || !mayGo(forRoom, counted(chats, group.tabs), most, { paused: paused ?? null, opening: held })) return;
    const w = forRoom, looks = fresh;
    setForRoom(null);
    if (!atWork(chat)) {
      // The chat in front is done and makes room; whoever is reading it reads on.
      if (!looks && !reading && sessionId && projectId) { readsOn.current = true; readPlace.current = scroller.current?.scrollTop ?? 0; setReading({ projectId, sessionId, title: titleOf(chat), turns, problem: null }); }
      else if (reading) readsOn.current = true;
      if (w.projectId !== projectId) { setProjectId(w.projectId); void refreshSessions(w.projectId); }
      void begin(w.projectId, null, "waited for a place"); sendWhenOpen(w.text, w.draft);
      return;
    }
    void begin(w.projectId, null, "waited for a place", { back: true }).then(async (key) => {
      if (key === null) return;
      await watchModules(chatOf(key));
      const went = submitIn(key, w.text, [], w.draft, true);
      if (looks) bring(key);
      if (!(await went)) refused(w.draft, w.text, w.draft);
    }).catch((e) => { refused(w.draft, w.text, w.draft); setError(String(e)); });
  }, [forRoom, chats, most, paused, held, rested]); // eslint-disable-line react-hooks/exhaustive-deps
  // Notices of the computer (notices.ts). This stands before the next one, which lets finished chats go: they are seen here first.
  const looks = useMemo(() => looksOf(chats, (sid) => group.on && hasTab(group.tabs, sid)), [chats, group, rested]);
  useNotices(looks, reading?.sessionId ?? (fresh ? null : sessionId), group.on, (to) => {
    if (to === GROUP) { setSurfOn(true); return; }
    const tab = group.tabs.find((t) => t.sessionId === to), held = heldKey(chats, to), gone = news.find((n) => n.sessionId === to);
    if (tab) { setSurfOn(true); openSurfTab(tab); } else if (held !== null) { goBack(); bring(held); } else if (gone?.projectId) void openChat(gone.projectId, to);
  });
  // What came of chats that were not on the screen (`news`). One that is looked at is no news any more.
  useEffect(() => {
    const over = doneBeside(chats).filter(({ key }) => requestsIn(chats.held[key].chat.turns) > (forJob.current.get(key) ?? 0) && !inTabs(chats.held[key].chat.sessionId));
    if (over.length === 0) return;
    for (const { key } of over) { dropped(key); forJob.current.delete(key); }
    setChats((all) => over.reduce((some, { key }) => letGo(some, key), all));
    setNews((was) => withNews(was, over));
    if (projectId) void refreshSessions(projectId);
  }, [chats, rested]); // eslint-disable-line react-hooks/exhaustive-deps
  // Outside the window the system's own mark says that something is done or asks: a bounce of the icon and the number of questions on it, no notice and no permission.
  const asksNow = pending.length + others.filter((o) => o.waits).length, wasThere = useRef({ asks: 0, news: 0, working: false });
  useEffect(() => {
    const was = wasThere.current;
    wasThere.current = { asks: asksNow, news: news.length, working };
    if (!document.hasFocus() && (asksNow > was.asks || news.length > was.news || (was.working && !working))) void callsForAttention(asksNow > was.asks);
  }, [asksNow, news.length, working]);
  useEffect(() => { void marksIcon(asksNow); }, [asksNow]);
  const looksAt = reading?.sessionId ?? (fresh ? null : sessionId);
  // With the window hidden nobody looks at anything: what comes of the chat in front is news too, also for the next start, since LiOS may end by itself then (background.rs).
  const looked = useRef(working), hidden = () => document.visibilityState === "hidden";
  useEffect(() => {
    const was = looked.current; looked.current = working;
    if (was && !working && hidden()) setNews((all) => withNews(all, frontNews(chats)));
  }, [working]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const seen = () => { if (!hidden()) setNews((was) => (was.some((n) => n.sessionId === looksAt) ? was.filter((n) => n.sessionId !== looksAt) : was)); };
    seen(); document.addEventListener("visibilitychange", seen); return () => document.removeEventListener("visibilitychange", seen);
  }, [looksAt]);

  // ---- Group Surf
  const folderOf = (id: string) => projects.find((p) => p.id === id)?.name ?? "another folder";
  const tabTitles = tabNames(group.tabs, chats, folderOf);
  const rowTitle = (title: string) => (title === "New conversation" || !title ? "New chat" : title);
  const addTab = (d: Dragged) => {
    setSurfNote(null);
    setTabs((tabs) => withTab(tabs, { projectId: d.projectId, sessionId: d.sessionId, title: d.title }));
    savePictures(d.sessionId, picturesOf(d.sessionId));
  };
  const openSurfTab = (tab: Tab) => {
    setNoRoom((all) => { if (!all.has(tab.sessionId)) return all; const next = new Set(all); next.delete(tab.sessionId); return next; });
    const key = heldKey(chats, tab.sessionId);
    goBack();
    if (key === null) void openChat(tab.projectId, tab.sessionId); else if (key !== front.current) bring(key);
  };
  /** A chat that does nothing is let go by today's rule; one at work goes on. */
  async function letGoIdle(key: number) {
    const its = chatsNow.current.held[key], run = runs.current.get(key);
    if (!its || key === front.current || atWork(its.chat)) return;
    dropped(key);
    setChats((all) => letGo(all, key));
    if (run !== undefined) await letChatGo(run).catch(quiet("the host ends it by itself a moment later"));
  }
  const closeSurfTab = (tab: Tab) => {
    const key = heldKey(chatsNow.current, tab.sessionId);
    setTabs((tabs) => withoutTab(tabs, tab.sessionId));
    savePictures(tab.sessionId, []);
    if (key !== null) void letGoIdle(key);
  };
  const newSurfChat = async () => {
    if (!projectId || held) return;
    const empty = unwrittenTab(groupNow.current.tabs, chatsNow.current, projectId);
    if (empty) { openSurfTab(empty); requestAnimationFrame(focusMessage); return; }
    goBack(); setAdding(true);
    try {
      const key = await begin(projectId, null, "New chat"), sid = key === null ? null : chatOf(key).now()?.sessionId;
      if (sid) addTab({ projectId, sessionId: sid, title: "New chat" });
    } finally { setAdding(false); }
    requestAnimationFrame(focusMessage);
  };
  // The person wrote in a tab: the others that sleep are started behind it, one after another. Starting an engine asks no model anything.
  const waking = useRef(false);
  const wakeTabs = () => {
    if (waking.current || !groupNow.current.on || mostNow.current < 2 || !inTabs(chatsNow.current.held[front.current]?.chat.sessionId)) return;
    waking.current = true;
    void (async () => {
      const tried = new Set<string>();
      for (;;) {
        const tab = groupNow.current.tabs.find((t) => !tried.has(t.sessionId) && heldKey(chatsNow.current, t.sessionId) === null);
        if (!tab) break;
        tried.add(tab.sessionId);
        try {
          const key = await begin(tab.projectId, tab.sessionId, "a tab of the group", { back: true });
          if (key !== null) forJob.current.delete(key);
        } catch (e) {
          // No room: this one and those after it sleep on, and say so. Anything else is this chat's own.
          if (e !== ux.noRoom) continue;
          setNoRoom(new Set(groupNow.current.tabs.filter((t) => heldKey(chatsNow.current, t.sessionId) === null).map((t) => t.sessionId)));
          break;
        }
      }
    })().finally(() => { waking.current = false; });
  };
  const [offered, setOffered] = useState<Offer[]>([]);
  const readOffers = () => void Promise.all(projects.map((p) => listProjectSessions(p.id).then((found) => found.map((s) => ({ projectId: p.id, sessionId: s.id, title: rowTitle(s.title), folder: p.name })), () => [] as Offer[]))).then((all) => setOffered(all.flat()));
  // A tab follows its chat when that one goes on under another number (a fork, a typed /new).
  const numbers = useRef(new Map<number, string>());
  useEffect(() => {
    for (const [key, { chat: its, projectId: pid }] of Object.entries(chats.held)) {
      const was = numbers.current.get(Number(key)), now = its.sessionId;
      if (!now) continue;
      numbers.current.set(Number(key), now);
      if (was && was !== now) setTabs((tabs) => movedTab(tabs, was, { sessionId: now, ...(pid ? { projectId: pid } : {}) }));
    }
  }, [chats, setTabs]);
  // What waits for the AI in a tab is noted, so that after reopening it stands in that tab's box. Nothing of it is sent by itself.
  useEffect(() => {
    setTabs((tabs) => {
      let changed = false;
      const next = tabs.map((t) => {
        const key = heldKey(chats, t.sessionId);
        if (key === null) return t;
        const { steering, followUp } = chats.held[key].chat.queue, queued = [...steering, ...followUp];
        if (queued.join("\n") === (t.queued ?? []).join("\n")) return t;
        changed = true;
        return { ...t, queued };
      });
      return changed ? next : tabs;
    });
  }, [chats, setTabs]);
  const restored = useRef(false);
  useEffect(() => {
    if (!restored.current) {
      restored.current = true;
      for (const t of groupNow.current.tabs) {
        if (t.queued?.length) giveBack(t.sessionId, t.queued.join("\n\n"));
        void readPictures(t.sessionId).then((list) => { if (list.length && picturesOf(t.sessionId).length === 0) keepPictures(t.sessionId, list); });
      }
      setTabs((tabs) => tabs.map((t) => (t.queued ? { ...t, queued: undefined } : t)));
    }
    return onPictures((chat, list) => { if (inTabs(chat)) savePictures(chat, list); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // A tab whose chat is in the list no more (deleted elsewhere, or never written before the window closed) goes, with a word. The names follow the list.
  const tabFolders = group.tabs.map((t) => t.projectId).join();
  useEffect(() => {
    if (!group.on) return;
    let stale = false;
    for (const pid of new Set(groupNow.current.tabs.map((t) => t.projectId))) {
      void listProjectSessions(pid).then((found) => {
        if (stale) return;
        const gone = (t: Tab) => t.projectId === pid && heldKey(chatsNow.current, t.sessionId) === null && !found.some((s) => s.id === t.sessionId);
        const lost = groupNow.current.tabs.filter(gone);
        if (lost.length > 0) setSurfNote(`${lost.map((t) => `“${t.title}”`).join(", ")} is not there any more, so its tab is gone.`);
        setTabs((tabs) => {
          const next = tabs.filter((t) => !gone(t)).map((t) => { const s = found.find((x) => x.id === t.sessionId); return s && s.title !== "New conversation" && s.title !== t.title ? { ...t, title: s.title } : t; });
          return next.length === tabs.length && next.every((t, i) => t === tabs[i]) ? tabs : next;
        });
      }, quiet("the tabs stay as they are"));
    }
    return () => { stale = true; };
  }, [group.on, tabFolders, sessions, setTabs]);
  // The host keeps the engines of the tabbed chats, and tells the AI the names of those that sleep.
  const toKeep = JSON.stringify(group.tabs.map((t) => ({ projectId: t.projectId, sessionId: t.sessionId, title: tabTitles.get(t.sessionId) ?? t.title, awake: heldKey(chats, t.sessionId) !== null })));
  useEffect(() => { void tabChats(JSON.parse(toKeep)).catch(quiet("an older host keeps only the chats at work")); }, [toKeep]);

  const openAccount = () => openPage("account");
  const openSuites = () => openPage("suites"), connectCompany = () => openPage("suites", "connect");
  /** The chat on the screen, also while it is only being opened. */
  const shownId = busy ? openingChat : sessionId;
  const shownTurns = useMemo(() => (early ? [...turns, early] : turns), [turns, early]);
  const project = projects.find((p) => p.id === projectId) ?? null;
  projectPathRef.current = project?.path ?? null;

  const rowsOfList = useMemo(() => listedChats(sessions, begun, projectId), [sessions, begun, projectId]);
  /** "New chat". While a chat works the new one is only written in; on a chat that is new already the message box takes the keyboard. */
  const newChat = () => {
    if (!projectId) return;
    setSurfOn(false);
    shell.leaveStage();
    if (openingNew.current || (early && turns.length === 0)) { goBack(); requestAnimationFrame(focusMessage); return; }
    if (held) setNext({ projectId, sessionId: null });
    const empty = held || alreadyNew(phase, turns) ? undefined : unwrittenTab(group.tabs, chats, projectId);
    if (empty) { openSurfTab(empty); requestAnimationFrame(focusMessage); return; }
    if ((working && !(most > 1 && roomFor(counted(chats, group.tabs), most))) || held) { if (!beside) readPlace.current = scroller.current?.scrollTop ?? 0; setReading(null); setFreshWords(loadDraft(freshKey)); setFresh(true); requestAnimationFrame(focusMessage); return; }
    goBack();
    requestAnimationFrame(focusMessage);
    if (!alreadyNew(phase, turns)) void begin(projectId, null, "New chat");
  };
  // Saved jobs (src/jobs): a run is an ordinary new chat whose first message is the job in words.
  useEffect(() => noteJobChats(Object.values(chats.held).map((h) => h.chat), early?.text ?? null), [chats, early]);
  const runJob = (pid: string, words: string, name?: string): string | null => {
    if (mode !== "chat") return "Go back to the chat first.";
    if (working || held || forRoom || !roomFor(counted(chats, group.tabs), most)) return "Wait until the work at hand is finished, then press Run.";
    shell.leaveStage(); goBack(); setSurfOn(false);
    if (pid !== projectId) { setTerm(null); setProjectId(pid); void refreshSessions(pid); }
    const draft = newChatDraft(pid), text = words.trim();
    holdSent(draft, text);
    void begin(pid, null, "saved job").then((key) => nameRun(pid, key, name));
    sendWhenOpen(text, draft);
    return null;
  };
  /** A job's chat is called by the job's name and the time, not by the first line of its words. */
  const nameRun = (pid: string, key: number | null, name?: string) => {
    const sid = key === null ? null : chatOf(key).now()?.sessionId;
    if (!name || !sid) return;
    void renameSession(pid, sid, `${name}, ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`).then(() => refreshSessions(pid), quiet("the chat keeps the words it began with as its name"));
  };
  // A job begun by its time goes beside: it never takes the window, where the person may be typing. With no place free it waits.
  const runTimed = (pid: string, words: string, name?: string): Promise<void> | null => {
    if (mode !== "chat" || held || forRoom || !roomFor(counted(chats, group.tabs), most)) return null;
    return (async () => {
      const key = await begin(pid, null, "saved job", { back: true });
      if (key === null) throw new Error("it could not be started");
      await watchModules(chatOf(key));
      nameRun(pid, key, name);
      try {
        if (!(await submitIn(key, words.trim(), [], newChatDraft(pid), true))) throw new Error("it could not be started");
      } finally { forJob.current.delete(key); setChats((all) => ({ ...all })); }
    })().catch((e) => { say(`The saved job did not start. ${String(e)}`); throw e; });
  };
  // "Value it with the AI" (src/office/valuation.ts): a new chat, in front so that it stands beside the sheet, marked by the host before its first message.
  const runValuation = async (name: string, sheet: string, words: string, cells: Record<string, readonly string[]>): Promise<string | null> => {
    if (mode !== "chat") return "Go back to the chat first.";
    if (!projectId) return "Choose a folder first.";
    if (working || held || forRoom || !roomFor(counted(chats, group.tabs), most)) return "Wait until the work at hand is finished, then press it again.";
    goBack(); setSurfOn(false);
    const key = await begin(projectId, null, "a valuation");
    const run = key === null ? undefined : runs.current.get(key), id = key === null ? null : chatOf(key).now()?.sessionId;
    if (key === null || run === undefined || !id) return "The chat for it could not be started.";
    try { await valuationRun(run, sheet, JSON.stringify(cells), VALUATION_REQUESTS); } catch (e) { return String(e); }
    await renameSession(projectId, id, `${name} valuation`).catch(quiet("the chat keeps the name of its first words"));
    return (await submitIn(key, words, [], newChatDraft(projectId))) ? null : "It could not be started. Sign in to an AI in Settings, then press it again.";
  };
  const valuationNow = useRef(runValuation);
  valuationNow.current = runValuation;
  useEffect(() => offerValuation((...given) => valuationNow.current(...given)), []);
  useTimedJobs(runTimed, projects);
  useJobsScreen({ run: runTimed });
  useTeamScreen(openTeamAt, together);
  useCalendarScreen();
  useMailScreen();
  useDayScreen();
  const openChat = async (pid: string, sid: string) => {
    shell.leaveStage();
    leaveSurfFor(sid);
    if (sid === sessionId) { goBack(); return; }
    if (busy && sid === openingChat) { goBack(); return; }
    if (held) setNext({ projectId: pid, sessionId: sid });
    const isBeside = others.find((o) => o.sessionId === sid);
    if (isBeside && !held) { bring(isBeside.key); return; }
    if ((working && !(most > 1 && roomFor(counted(chats, group.tabs), most))) || held) return read(pid, sid, rowsOfList.find((s) => s.id === sid)?.title ?? isBeside?.title ?? "", isBeside ? chatsNow.current.held[isBeside.key]?.chat.turns : null);
    if (pid !== projectId) { goBack(); setTerm(null); setProjectId(pid); void refreshSessions(pid); }
    await begin(pid, sid, "opened from the list");
  };

  /** "Raise the limit for this chat" was pressed and the host raised it: the same chat reopens under the new level. */
  const raiseThisChat = async (view: { stopCents: number | null; stopRequests: number | null }) => {
    if (!projectId || !sessionId) return;
    // The restart stops anything still running and drops what was waiting; the chat itself is kept and the person is told.
    const notes = restartNotes(activity !== null, queue.steering.length + queue.followUp.length);
    await begin(projectId, sessionId, "limit raised", { anew: true });
    if (notes.length > 0) setTurns((all) => [...all, ...notes.map((text) => (line("notice", text)))]);
    setTurns((all) => [...all, line("notice", view.stopCents !== null ? ux.usageRaised(dollars(view.stopCents)) : ux.usageRaisedRequests(view.stopRequests ?? 0))]);
  };

  /** Team mode applies when a chat starts, so the chat on screen is reopened. One with nothing said yet starts afresh. */
  const switchTeam = async (on: boolean) => {
    const open = sessionId !== null && phase === "ready";
    const kept = open ? teamReopen(sessionId, turns) : null;
    try { await setTeamMode(kept, on); } catch (e) { setError(String(e)); return; }
    setTeam(on);
    if (open && projectId) await begin(projectId, kept, "team mode", { anew: true });
  };

  /** `/export` and `/share` as typed: the same page the chat menu saves; nothing goes to the engine. */
  const typedExport = async ({ name, place }: { name: "export" | "share"; place: string }) => {
    const say = (text: string) => setTurns((all) => [...all, line("notice", text)]);
    if (name === "share") return say(ux.noShare);
    if (!projectId || !sessionId || !turns.some((t) => t.role === "user")) return say(ux.nothingToExport);
    try {
      const f = await exportSessionHtml(projectId, sessionId);
      say(ux.savedPage(f.fileName, f.folder) + (place ? ` ${ux.savedPageElsewhere(f.folder)}` : ""));
    } catch (e) { say(humanError(e, "export this chat")); }
  };

  /** A choice from a saved chat's menu. */
  const sessionAction = async (action: RowAction, s: Pick<SessionSummary, "id">, title?: string) => {
    if (!projectId) return;
    const say = (text: string) => setTurns((all) => [...all, line("notice", text)]);
    try {
      if (action === "rename" && title) await renameSession(projectId, s.id, title);
      else if (action === "pin" || action === "unpin") await pinSession(projectId, s.id, action === "pin");
      else if (action === "fork") { await openChat(projectId, s.id); await forkChat(); await refreshView(); }
      else if (action === "export") { const f = await exportSessionHtml(projectId, s.id); say(ux.savedPage(f.fileName, f.folder)); }
      else if (action === "delete") {
        if (s.id === reading?.sessionId) setReading(null);
        if (busyOthers.some((o) => o.sessionId === s.id)) throw ux.saveWhenDone;
        const resting = others.find((o) => o.sessionId === s.id);
        if (resting) await letGoIdle(resting.key);
        if (s.id === sessionId) { await leave(); setSessionId(null); setTurns([]); setPhase("idle"); }
        const said = await readChat(projectId, s.id).catch(orElse([], "its words then stay among the earlier messages"));
        await deleteSession(projectId, s.id);
        forgetSent(said.flatMap((h) => (h.role === "user" ? [h.text] : [])));
        forgetDrafts([s.id]);
        if (inTabs(s.id)) { setSurfNote(`“${tabTitles.get(s.id) ?? "A chat"}” was deleted, so its tab is gone.`); setTabs((tabs) => withoutTab(tabs, s.id)); savePictures(s.id, []); }
      }
      await refreshSessions(projectId);
    } catch (e) { setError(humanError(e, "change that chat")); }
  };

  const say = (text: string) => setTurns((all) => [...all, line("notice", text)]);
  useEffect(() => { const failed = (e: Event) => setTurns((all) => [...all, line("notice", (e as CustomEvent<string>).detail)]); window.addEventListener("lios-failed", failed); return () => window.removeEventListener("lios-failed", failed); }, []);
  useEffect(() => { const stopped = (e: Event) => setTurns((all) => [...all, line("limit", (e as CustomEvent<string>).detail === "limit_requests" ? "stopRequests" : "stop")]); window.addEventListener("lios-limit", stopped); return () => window.removeEventListener("lios-limit", stopped); }, []);
  /** Puts words in the message box, to be sent or changed by the person. */
  const write = (text: string, ideas?: ReadonlySet<string>) => { shell.leaveStage(); setPrefill((p) => ({ text, n: (p?.n ?? 0) + 1, add: true, ...(ideas ? { ideas } : {}) })); };
  /** An idea to try, pressed. */
  const ask = (text: string) => { offeredIdeas.current.add(text); const put = () => write(text, offeredIdeas.current); if (phase === "ready") put(); else if (projectId) void begin(projectId, null, "suggestion").then(put); };
  const running = runSince !== null || activity !== null;

  const [statusShown, setStatusShown] = useState(false);
  /** A command of the app itself, typed in the message box. */
  const appCommand = (name: string, act: AppAction) => {
    const PAGES: Record<string, PageId> = { git: "git", settings: "settings", setup: "account", login: "account", logout: "account", skills: "skills", extensions: "skills", modules: "suites", mcp: "servers", session: "usage", usage: "usage", wrapped: "usage", memory: "memory" };
    if (name === "model" || name === "models") openPage("account");
    else if (act.kind === "screen" && act.tab === DELETE_CHAT) { if (sessionId && turns.length) setAskDelete(true); else say(ux.nothingToDelete); }
    else if (Object.hasOwn(PAGES, name)) openPage(PAGES[name], name === "usage" ? "all" : name === "wrapped" ? "year" : undefined);
    else if (name === "status") setStatusShown(true);
    else if (name === "new") newChat();
    else if (name === "fork") void forkNow();
    else if (name === "tree") setHistoryPicker({ kind: "tree" });
    else if (name === "branch" || name === "rewind") setHistoryPicker({ kind: "rewind" });
    else if (name === "double-escape") void setting<string>("doubleEscapeAction").then((to) => { if (to === "tree" || to === "rewind") setHistoryPicker({ kind: to }); });
    else if (act.kind === "screen") openPage("tools", act.tab);
    else if (__SUPPORT_TERMINAL__) void switchMode("terminal", `/${name}`);
    else say(ux.commandNotHere(`/${name}`));
  };

  const folderGone = error?.includes(ux.chatFolderGone) === true;
  // The chat says in plain words that it did not start. Under the list stands only what says more, and never the raw words of the start (Developer mode has them under Details).
  const sideError = phase !== "failed" || !error ? error : folderGone ? null : failureSentence(error.replace(/^Error:\s*/, ""), "") || null;
  const list = (bare = false) => (
    <Sidebar bare={bare}
      projects={projects} projectId={projectId} sessions={rowsOfList} sessionId={reading?.sessionId ?? (fresh ? null : shownId)} busy={busy} running={[...((working || (most > 1 && atWork(chat))) && sessionId ? [{ id: sessionId, waits: pending.length > 0 }] : []), ...busyOthers.flatMap((o) => (o.sessionId ? [{ id: o.sessionId, waits: o.waits }] : []))]} several={most > 1} error={sideError} loading={projectId !== null && chatsOf !== projectId}
      onAddProject={() => void add()} onSelectProject={(id) => void selectProject(id)} onRemoveProject={askRemove}
      onNewChat={newChat}
      onSessionAction={(a, s, t) => void sessionAction(a, s, t)}
      onOpenSession={(pid, sid) => void openChat(pid, sid)}
      surf={{ on: group.on, tabs: group.tabs.length, onPress: () => pressSurf() }}
      onRowDown={group.on ? (e, x) => { if (projectId) dragChat(e, { projectId, sessionId: x.id, title: rowTitle(x.title) }, addTab); } : undefined}
      onToGroup={(x) => { if (projectId) addTab({ projectId, sessionId: x.id, title: rowTitle(x.title) }); }}
      onClose={shell.toggleList} onConnectCompany={connectCompany} settingsOpen={shell.page !== null && isSettings(shell.page.page)} onProfile={() => (shell.page && isSettings(shell.page.page) ? shell.closePage() : openPage("settings"))}
    />
  );

  const queueWords = (m: string, mode: Parameters<typeof queueMessage>[1], imgs: Parameters<typeof queueMessage>[2]) => queueIn(front.current, m, mode, imgs, draftKey);
  const queueIn = (key: number, m: string, mode: Parameters<typeof queueMessage>[1], imgs: Parameters<typeof queueMessage>[2], box: string) => {
    if (goesOnAlone(m, imgs.length, view?.continueShortcuts)) { goOn(chatOf(key), m); return; }
    const waits = line("user", m, { queued: true, ...(imgs.length ? { sent: imgs } : {}) }), it = chatOf(key);
    it.setTurns((all) => [...all, waits]);
    void it.ask(() => queueMessage(m, mode, imgs)).catch((e) => {
      const asks = heldForKey(e);
      if (asks) askAboutKey(key, { message: m, images: imgs, send: (again) => queueIn(key, again, mode, imgs, box), back: () => refused(box, m, box, imgs) }); else refused(box, m, box, imgs);
      it.setTurns((all) => [...all.filter((t) => t.id !== waits.id), ...(asks ? [] : [line("notice", String(e))])]);
    });
  };
  useWish("in-box", (words) => { if (words) write(words); });
  useWish("choose-ai", () => openPage("account", "Accounts"));
  useWish("from-limuria", (what) => { if (what === "board") showBoards(); else what === "sea" ? showSea() : openPage("history"); });

  const underBox = (
    <ComposerBar onFork={() => void forkNow()} onPrint={mayPrint ? () => void printNow() : undefined} onHistory={(kind) => setHistoryPicker({ kind })} team={projectId ? { on: team, disabled: teamSwitchBlocked(phase, activity !== null, allPending.length, helpers.list), onChange: (on) => void switchTeam(on) } : undefined} view={view} queue={queue} ready={phase === "ready"} starting={phase === "starting"}
      openPage={openPage} folder={project?.name ?? null} onTasks={() => openTab("plan")} onChanged={() => void refreshView()} onProblem={say} />
  );

  // What went wrong with a folder or a chat stands in the list of chats; while that is closed, over the message box. A chat that could not be started says so itself.
  const wentWrong = error && !shell.listOpen && phase !== "failed" && <div className="banner went-wrong" role="alert" data-testid="went-wrong"><span>{brand(humanErrorOr(error, ux.didNotFinish))}</span> <button className="link" onClick={() => setError(null)}>Dismiss</button></div>;

  // Group Surf side by side: every column talks to the chat of its own number (groupsurf/SideBySide.tsx).
  const [sideWanted, setSideWanted] = useState(sideChoice), roomForTwo = useWide(1000);
  /** Menu > Group Surf: with chats in it they stand side by side at once, one of them in front; the empty page is for a group with none. */
  const pressSurf = () => {
    shell.leaveStage(); goBack();
    if (group.on) { setSurfOn(false); return; }
    setSurfOn(true);
    if (group.tabs.length === 0) return;
    setSideWanted(keepSide(true));
    if (!inTabs(sessionId)) openSurfTab(group.tabs.find((t) => heldKey(chats, t.sessionId) !== null) ?? group.tabs[0]);
  };
  const side = newLook() && group.on && sideWanted && roomForTwo && group.tabs.length > 1 && mode === "chat" && !shell.page;
  /** The chat the person means: the column last pressed. It comes to the front, so that every key, Search and Menu reaches it; with none pressed they reach no chat. */
  const [meant, setMeant] = useState<string | null>(null), meantNow = useRef(meant);
  meantNow.current = meant;
  useEffect(() => { if (!side) setMeant(null); }, [side]);
  const unmeant = side && (meant === null || meant !== sessionId || !inTabs(meant));
  /** For what is done to "this chat" from outside the columns. */
  const onMeant = <A extends unknown[]>(act: (...a: A) => void) => (...a: A) => { if (unmeant) setSurfNote("Press the column of the chat you mean first."); else act(...a); };
  /** What is only drawn in the one-tab view switches there first. */
  const alone = <A extends unknown[]>(act: (...a: A) => void) => (...a: A) => { if (side) setSideWanted(keepSide(false)); act(...a); };
  /** Never at once: the question stands in the chat, so the chat is brought into sight. */
  const askRemove = (id: string) => { if (side) setSideWanted(keepSide(false)); shell.leaveStage(); setRemoving(id); };
  const columns: ColumnAct = {
    mean: (tab, key) => { if (meantNow.current !== tab.sessionId) { meantNow.current = tab.sessionId; setMeant(tab.sessionId); } if (key !== null && key !== front.current) bring(key); },
    send: async (tab, key, words) => {
      // A command does what it does in the one-tab box, for this chat: it goes there with the words, and is never sent as a message.
      if (isCommand(words)) { saveDraft(tab.sessionId, words); flushDrafts(); setSideWanted(keepSide(false)); openSurfTab(tab); return true; }
      let to = key;
      if (to === null) {
        try { to = await begin(tab.projectId, tab.sessionId, "a column of the group", { back: true }); } catch (e) { setSurfNote(String(e)); return false; }
        if (to === null) return false;
        forJob.current.delete(to);
        if (meantNow.current === tab.sessionId) bring(to);
      }
      const of = chatsNow.current.held[to]?.chat;
      if (!of) return false;
      if (atWork(of) || of.phase === "busy") { queueIn(to, words, "followUp", [], tab.sessionId); return true; }
      if (of.phase !== "ready" || wokenTurn(of)) return false;
      // Not waited for: it comes back with the END of the answer, and the box takes the next words meanwhile. What it refuses it gives back to the box itself.
      void submitIn(to, words, [], tab.sessionId);
      return true;
    },
    stop: (key, tab) => void stop(chatOf(key), tab.sessionId),
    retry: (key) => void retry(chatOf(key)),
    answer: reply,
    keyAsk: (key) => keyAsks[key], keyDone: (key) => askAboutKey(key),
    open: (tab) => { setSideWanted(keepSide(false)); openSurfTab(tab); },
    waitsForAi: (sessionId) => forAi.includes(sessionId),
  };
  const groupAtWork = group.tabs.filter((tab) => { const key = heldKey(chats, tab.sessionId); return key !== null && atWork(chats.held[key].chat); });
  /** One after another, each by its own Stop. */
  const stopAll = async () => { for (const tab of groupAtWork) await stop(chatOf(heldKey(chatsNow.current, tab.sessionId)!), tab.sessionId); };
  useShellKeys(shell, { newChat: alone(newChat), stop: running && !unmeant ? () => void stop() : null });
  findSide.current = side ? onMeant(alone(() => { shell.leaveStage(); setFinding(true); })) : null;
  const done = useMemo(() => (working ? null : lastDone(turns, project?.path ?? null)), [working, turns, project?.path]);
  const finishedCard = newLook() && !beside && !working && !reading && !!projectId && !!done && !done.stopped && done.made.length > 0 && turns.at(-1)?.unfinished !== true;
  /** The one message box: under the chat, or in the column that is meant. */
  const messageBox = (
    <Composer next={extras.next} under={underBox} starting={startingNow(phase, launching)} onOpenChat={projectId && !launching && (phase === "idle" || phase === "failed") ? () => { void begin(projectId, sameChat, "typing"); } : undefined} voice={(api) => <Voice {...api} run={runs.current.get(chats.front) ?? 0} box={draftKey} onProblem={say} />} prefill={prefill} commandsVersion={extras.commands} waits={early !== null} draftKey={draftKey} bornFrom={openingChat === null && sameFront ? newChatDraft(projectId) : null} view={view} projectId={projectId} onChanged={() => void refreshView()} onExport={(typed) => void typedExport(typed)} onAppCommand={appCommand} ready={phase === "ready" && waitingFor.length === 0} busy={phase === "busy" || (phase === "ready" && activity !== null) /* also a turn nobody typed, so that it can be stopped */} onSend={(m, imgs) => { void submit(m, imgs); wakeTabs(); }} 
        onEarly={busy && early === null ? (m) => { holdSent(draftKey, m); sendWhenOpen(m, draftKey); } : undefined}
        onQueue={(m, how, imgs) => { queueWords(m, how, imgs); wakeTabs(); }}
        onMove={(to) => void moveNow(to)} onBeside={besideNow} onShell={(r) => void runShell(r)} onStop={() => void stop()} onRetry={retryKey} onProblem={say} />
  );
  const center = (
    <div className="center">
      <JobsHost projects={projects} projectId={projectId} run={runJob} openChat={(pid, sid) => void openChat(pid, sid)} />
      {__SUPPORT_TERMINAL__ && mode === "terminal" && <div className="banner"><button className="link" onClick={() => void switchMode("chat")}>Back to chat</button></div>}
      {TerminalView && mode === "terminal" ? (
        term ? <Suspense fallback={null}><TerminalView key={term.n} projectId={term.projectId} resume={term.resume} start={term.start} onRestart={() => setTerm((p) => (p ? { ...p, n: p.n + 1 } : p))} /></Suspense>
          : <section data-testid="transcript">{!project ? <p className="hint">Add a project folder on the left to begin.</p> : <p className="hint">Choose a chat, or start a new one.</p>}</section>
      ) : (<>
      {group.on && <Surf tabs={group.tabs} chats={chats} names={tabTitles} front={beside ? null : side ? meant : shownId} frontKey={beside ? null : chats.front} opening={busy ? openingChat : null} noRoom={noRoom} note={surfNote} modules={moduleNames}
        onOpen={openSurfTab} onClose={closeSurfTab} onNew={() => void newSurfChat()} onAdd={addTab} offers={offered} onOffers={readOffers} onAnswer={reply} onDismiss={() => setSurfNote(null)} side={newLook() && roomForTwo && group.tabs.length > 1 ? sideWanted : null} onSide={(on) => setSideWanted(keepSide(on))} onStopAll={newLook() && groupAtWork.length > 0 ? () => void stopAll() : null} />}
      {side && <SideBySide tabs={group.tabs} chats={chats} names={tabTitles} noRoom={noRoom} opening={busy ? openingChat : null} modules={moduleNames} act={columns} meant={meant} paused={paused === true} box={side && !unmeant ? messageBox : null} />}
      {surfAway && !side && !reading && !fresh && <div className="surf-empty" data-testid="surf-empty" {...DROP}><p className="hint">{group.tabs.length === 0 ? "Drag a chat from your list here, or press + above." : "Press a tab to open its chat."}</p>{newLook() && group.tabs.length === 0 && <button type="button" className="surf-empty-add" onClick={() => document.querySelector<HTMLElement>(".surf-add button")?.click()}>Add a chat</button>}</div>}
      {finding && !(reading?.turns ?? turns)?.[0]?.partial && <FindBar onLook={() => acts.current.begin(performance.now(), 700)} onClose={() => setFinding(false)} />}
      {beside && wentWrong}
      {fresh && <NewChatBeside working={working} next={next !== null} waits={pending.length > 0} text={freshText} onText={setFreshText} onBack={goBack}
        full={most > 1 ? most : null} waiting={forRoom?.text ?? null} paused={paused === true} onTakeBack={notYet}
        onSend={() => { if (!projectId) return; const text = freshText.trim(); holdSent(freshKey, text); setFreshWords(""); if (working && most > 1) { setForRoom({ projectId, text, draft: freshKey }); return; } void begin(projectId, null, "New chat"); sendWhenOpen(text, freshKey); }} />}
      {reading && <ReadChat reading={reading} modules={moduleNames} working={working} next={next !== null} waits={pending.length > 0} onBack={goBack} onOpen={() => void openChat(reading.projectId, reading.sessionId)} />}
      <div className="chat-open" hidden={beside || side}>
      {sessionId && !beside && <Marks key={sessionId} view={scroller} what=".talk-part > p.user" label="Your questions in this chat" least={4} onGo={() => acts.current.begin(performance.now(), 700)} />}
      <div className="scroll" ref={scroller} onScroll={onScroll}>
      <section aria-live="polite" data-testid="transcript" className="col">
        {busy && openingChat && turns.length === 0 && <p className="notice late">{ux.openingChat}</p>}
        {phase === "failed" && (
          <div className="notice" role="alert">
            <p>{folderGone ? ux.chatFolderGone : sessionId ? ux.chatNotReopened : ux.engineCouldNotStart}</p>
            {sessionId && !folderGone && error && <p>{brand(error.replace(/^Error:\s*/, ""))}</p>}
            <div className="module-actions"><button onClick={() => { if (projectId) void begin(projectId, sessionId, "Try again", { anew: sessionId !== null }); }}>Try again</button>{folderGone && <button onClick={() => void add()}>Choose a folder…</button>}</div>
            {dev && <details><summary>Details</summary><pre>{brand(error ?? "")}</pre></details>}
          </div>
        )}
        <Transcript whole={!stick.current} turns={shownTurns} modules={moduleNames} projectId={projectId} sessionId={shownId} working={working} onOpened={follow} onRaised={raiseThisChat} onRetry={phase === "ready" ? () => void retry() : undefined} onAskAgain={phase === "ready" ? askAgain : undefined} live={!busy} />
        {finishedCard && projectId && done && <Finished work={done} turns={turns} folder={project?.path ?? null} projectId={projectId} onAskAgain={phase === "ready" ? askAgain : undefined} />}
        {!side && !dev && pending[0] && pending[0].dialog.type === "approval" && pending[0].dialog.card && <div className="card-in-flow" data-dot="question"><DialogView key={`${pending[0].run}:${pending[0].id}`} modules={moduleNames} pending={pending[0]} tool={turns.find((t) => t.tool && t.tool.callId === (pending[0].dialog as { toolCallId?: string | null }).toolCallId)?.tool} answer={(a) => reply(chats.front, pending[0].id, a)} /></div>}
        {(engineBusy || (!dev && runSince !== null)) && !(pending[0]?.dialog.type === "approval" && pending[0].dialog.card) && <LiveStatus since={runSince ?? 0} heard={chat.heard} activity={activity} thought={turns.at(-1)?.role === "thinking" && turns.at(-1)?.live ? thoughtLine(brand(turns.at(-1)!.text), "newest") : undefined} first={firstBlockWaiting} row={engineBusy} />}
        {removing !== null && <div className="notice remove-folder"><RemoveFolderAsk name={projects.find((p) => p.id === removing)?.name ?? "this folder"} onNo={() => setRemoving(null)} onYes={() => { setRemoving(null); void remove(removing); }} /></div>}
        {askDelete && sessionId && (
          <div className="notice"><AskFirst started label="Delete this chat" question="Delete this chat? It goes to the Trash." yes="Yes, delete" no="Keep it" onNo={() => setAskDelete(false)}
            onYes={() => { setAskDelete(false); void sessionAction("delete", { id: sessionId }); }} /></div>
        )}
        {ended && phase === "idle" && projectId && !term && (
          <div className="notice" role="alert"><p>{ux.aiEnded}</p><button className="btn" onClick={() => void begin(projectId, sameChat, "it had ended", { anew: true })}>Open this chat again</button></div>
        )}
        {dev && activity !== null && !(pending[0]?.dialog.type === "approval" && pending[0].dialog.card && !dev) && (phase === "busy" || phase === "ready") && <Working since={turnStart || Date.now()} activity={activity} stepShown={turns.some((t) => t.tool?.state === "running")} onStop={() => void stop()} />}
        {chat.held && <div className="answer-actions always held-row"><button className="ghost" onClick={() => void submit("Go on")}>Go on</button></div>}
        <div ref={bottom} className="bottom-anchor" />
      </section>
      </div>
      {statusShown && <StatusSheet chats={chats} onClose={() => setStatusShown(false)} />}
      {historyPicker && <HistorySheet key={historyPicker.kind} picker={historyPicker} sessionName={view?.sessionName} onMove={moveTo} onClose={() => setHistoryPicker(null)} />}
      <div className="dock">
      {jumpVisible({ stick: stick.current, away }, phase === "busy", turns.length) && <button className="jump" onClick={jumpToLatest}><Icon name="arrowDown" size={14} /> {ux.jumpToLatest}</button>}
      <div className="col">
      {!beside && wentWrong}
      {!side && pending.length > 0 && !(!dev && pending[0].dialog.type === "approval" && pending[0].dialog.card) && <div className="dialogs" data-dot="question">{pending.map((p, i) => i === 0 && <DialogView key={`${p.run}:${p.id}`} modules={moduleNames} pending={p} projectId={projectId} answer={(a, note) => reply(chats.front, p.id, a, note)} />)}{pending.length > 1 && <p className="hint-small">{pending.length - 1} more waiting</p>}</div>}
      <ExtrasAbove extras={extras} onCloseBtw={() => setExtras((x) => ({ ...x, btwShown: false }))} onCloseUrl={() => setExtras((x) => ({ ...x, openUrl: null }))} onCloseTool={() => setExtras((x) => ({ ...x, tool: null }))} onTell={(words) => { if (phase === "busy") queueWords(words, "steer", []); else void submit(words, []); }} />
      <FolderTrust key={`trust:${projectId}`} projectId={projectId} seen={sessionId} busy={activity !== null || phase === "busy" || phase === "starting"} empty={turns.length === 0} onReopen={async () => { if (projectId && sessionId) await begin(projectId, teamReopen(sessionId, turns), "folder settings", { anew: true }); }} />
      <RunningCommands key={`run:${sessionId}`} commands={background} last={lastLines} />
      <PlanStrip plan={plan} onOpen={() => openTab("plan")} />
      {!beside && <Repeating onProblem={say} />}
      {!beside && projectId && !working && !finishedCard && <DoEveryTime turns={turns} folder={project?.path ?? null} projectId={projectId} />}
      {!beside && <PlanFirst chat={sessionId} turns={turns} busy={phase === "busy"} ready={phase === "ready" || phase === "busy"} onSend={(words) => void submit(words, [])} onProblem={say} />}
      <HelpersStrip helpers={helpers.list} team={team} projectId={projectId} sessionId={sessionId} onProblem={say} onOpen={() => openTab("helpers")} />
      {connectedNote && <div className="banner ok" role="status" data-testid="connected-note">{connectedNote} <button className="link" onClick={() => { setConnectedNote(null); openAccount(); }}>Add another account</button> <button className="link" onClick={() => setConnectedNote(null)}>Dismiss</button></div>}
      {!side && forAi.includes(draftKey) && <AiWaits />}
      {modelMissing && phase === "ready" && turns.length > 0 && !forAi.includes(draftKey) && (
        <div className="no-model" role="status" data-testid="no-model"><p>{ux.noModel}</p><button type="button" className="big-button" onClick={openAccount}>Choose which AI answers</button><p>{ux.actsOnItsOwn} <button type="button" className="link" onClick={() => void setAutonomy("ask").then(() => { window.dispatchEvent(new Event("lios-control-changed")); }, say)}>Ask me first</button></p></div>
      )}
      {summarizing && <div className="banner" role="status">Summarizing branch… <button className="link" data-stop onClick={() => void engineCommand("abort_branch_summary").catch(tell("That could not be stopped."))}>Stop</button></div>}
      {waitingFor.length > 0 && <div className="banner" role="status">{ux.suiteStarting(waitingFor.join(" and "), waitingFor.length > 1)}</div>}
      {modulesLate && <div className="banner" role="alert">{ux.suiteStopped(modulesLate.join(" and "))} <button className="link" onClick={() => void watchModules()}>Restart it</button> <button className="link" onClick={openSuites}>Show details</button> <button className="link" onClick={() => setModulesLate(null)}>Continue without it</button></div>}
      {phase === "ready" && unsure[front.current] !== undefined && <div className="banner" role="alert">The internet was gone while a step was running. I do not know whether {unsure[front.current]} went through. Look before I go on. <button className="link" onClick={() => void retry(here())}>Go on</button> <button className="link" onClick={() => sure(front.current)}>Stop</button></div>}
      <AfterCrash />
      <UpdateOffer />
      {!beside && <BrowserWatch chat={chats.front} busy={phase !== "ready"} running={turns.some((t) => t.tool?.state === "running" && usesBrowser(t.tool))} onTake={() => void stop()} onBack={() => void submit(GIVEN_BACK, [])} />}
      {!online && <div className="banner" role="status">{ux.offline} <button className="link" onClick={() => setOnline(navigator.onLine)}>{ux.tryAgain}</button></div>}
      <WaitingStack steering={queue.steering} followUp={queue.followUp} onOpen={() => openPage("tools", "Queue")} />
      {paused ? <PausedLine stopping={stopping} /> : paused === null ? <div className="banner" role="status">{ux.pausedUnknown}</div> : null}
      {!side && keyAsks[front.current] && <KeyInMessage ask={keyAsks[front.current]!} onDone={() => askAboutKey(front.current)} />}
      {!side && messageBox}
      <ExtrasBelow extras={extras} />
      </div></div>
      </div>
      </>)}
    </div>
  );

  // The right side: this chat's tabs. What a tab shows is worked out from the chat itself, so an opened chat has it too.
  useRuns({ projectId, folder: project?.path ?? null, sessionId, turns, working, runSince, turnStart });
  const changed = useMemo(() => changedFiles(turns, project?.path ?? null), [turns, project?.path]);
  const alsoChanged = useMemo(() => written.map((p) => inFolder(p, project?.path ?? null)).filter((p) => !changed.some((c) => c.path === p)), [written, changed, project?.path]);
  /** The change to a file that waits for the person's yes. */
  const asks = !beside && pending[0]?.dialog.type === "approval" ? pending[0] : null;
  const asksFor = asks?.dialog.type === "approval" ? asks.dialog.toolCallId : null;
  const waitingFile = useMemo(() => {
    const tool = asks && [...turns].reverse().find((t) => t.tool && (asksFor ? t.tool.callId === asksFor : t.tool.state === "running"))?.tool;
    const path = tool ? writtenFile({ ...tool, state: "done" }) : null;
    return tool && path ? { path: inFolder(path, project?.path ?? null), steps: [tool] } : null;
  }, [asks, asksFor, turns, project?.path]);
  const typingThere = () => !!document.activeElement?.closest(".stage")?.matches(":has(input:focus, textarea:focus, select:focus)");
  // The first tab turns into the result once for each run, and only while nobody is reading or writing at the right side.
  const [result, setResult] = useState<{ chat: string | null; done: NonNullable<typeof done> } | null>(null);
  // A result belongs to a request that was answered: never to the one the AI is at just now.
  const answered = turns.filter((t) => t.role === "user" && !t.queued).length - (working ? 1 : 0);
  const shownResult = result?.chat === sessionId && result.done.run <= answered ? result : null;
  useEffect(() => {
    if (!done || shownResult?.done === done) return;
    if (shownResult?.done.run === done.run || resultComes(shell.nav, done.run, shownResult?.done.run ?? 0, typingThere())) setResult({ chat: sessionId, done });
  }, [done, sessionId, shell.nav]); // eslint-disable-line react-hooks/exhaustive-deps
  // The finished thing stands in the frame, in the place of the page: once for each piece of work that made a file while the person was there. It changes no tab and
  // touches nothing of the chat, and it goes with the next piece of work.
  const [finished, setFinished] = useState<{ chat: string | null; path: string; seconds: number; done: NonNullable<typeof done> } | null>(null);
  const seenWorking = useRef<{ chat: string | null; since: number } | null>(null), lastEnd = useRef(0);
  useEffect(() => {
    if (working) { setFinished(null); lastEnd.current = 0; seenWorking.current ??= { chat: sessionId, since: runSince ?? Date.now() }; return; }
    const began = seenWorking.current;
    seenWorking.current = null;
    if (!began || began.chat !== sessionId || !done || done.stopped || done.made.length + done.named.length === 0 || beside || !projectId) return;
    const path = thingMade(turns, project?.path ?? null), seconds = (Date.now() - began.since) / 1000, still = turnId();
    if (!path || seconds < 10) return; // what took no time needs no moment of its own
    // The saved steps know whether the file was there before; when they are slow to say so nobody waits for them.
    const old = loadSteps(projectId).then((h) => h.steps.some((x) => x.time * 1000 >= began.since - 2000 && x.files.some((f) => f.path === path && f.change === "changed")), orElse(false, "the finished file is shown as a new one"));
    lastEnd.current = still;
    void Promise.race([old, new Promise<boolean>((r) => setTimeout(() => r(false), 400))]).then((was) => { if (!was && lastEnd.current === still) setFinished({ chat: sessionId, path, seconds, done }); });
  }, [working]); // eslint-disable-line react-hooks/exhaustive-deps
  const showFile = (path: string) => { setReveal((r) => ({ path, n: (r?.n ?? 0) + 1 })); openTab("files"); };
  const start = !project || beside ? !reading : shownTurns.length === 0 && !(busy && openingChat);
  const being = beside || waitingFile ? null : beingWritten(turns);
  const nowPath = being && (being.path === null || /\.(md|markdown|txt)$/i.test(being.path)) ? inFolder(being.path ?? "page.md", project?.path ?? null) : null;
  const text = beside ? null : nowPath ?? writtenText(changed);
  const basis = done ?? shownResult?.done;
  const told = shownResult?.done, hasResult = !!told && told.made.length + told.named.length + told.read.length + told.sources.length > 0;
  const plain = () => (shownResult && hasResult ? <Result done={shownResult.done} projectId={projectId} onFile={showFile} onChanges={() => openTab("changes")} /> : null);
  // Which tab has something: the page or the result, else the changes. A tab that has nothing is not offered.
  const begunPage = !!(text && projectId) || (finished !== null && finished.chat === sessionId), hasPage = !beside && !start && (begunPage || hasResult), comes = hasPage && (begunPage || told!.made.length > 0);
  const changes = beside || !project ? 0 : changed.length + alsoChanged.length + (waitingFile ? 1 : 0), { setGives } = shell;
  useLayoutEffect(() => setGives(comes ? "home" : changes > 0 ? "changes" : null, !!projectId, pending.length > 0), [comes, changes > 0, projectId, pending.length > 0, setGives]); // eslint-disable-line react-hooks/exhaustive-deps
  const tabs: StageTab[] = [
    ...(hasPage ? [{ id: "home", label: text || !shownResult ? "Page" : "Result", body: () => (start || reading ? null : text && projectId ? <WrittenPage key={text} projectId={projectId} path={text} version={filesVersion} now={nowPath ? being!.text : null} live={working && !waitingFile}>{plain()}</WrittenPage> : plain()) }] : []),
    ...(project ? [
      ...(beside ? [] : [{ id: "changes", label: "Changes", count: changes, body: () => <Changes waiting={waitingFile} files={changed} also={alsoChanged} projectId={projectId} modules={moduleNames} onHistory={() => openPage("history")} onGit={() => openPage("git")} /> }]),
      { id: "files", label: "Files", full: true, body: () => <Files projectId={projectId} version={filesVersion} reveal={reveal} /> },
      { id: "history", label: newLook() ? "Earlier versions" : "History", body: () => <History projectId={projectId!} version={filesVersion} working={working} /> },
    ] : []),
    ...(!beside && basis && basis.read.length + basis.sources.length > 0 ? [{ id: "sources", label: "Sources", count: basis.read.length + basis.sources.length, body: () => <div className="doc" data-testid="sources-tab"><h1 className="small">What the answer is based on</h1><Sources read={basis.read} sources={basis.sources} onFile={showFile} /></div> }] : []),
    ...(!beside && (hasAnything(plan) || view?.todoPhases?.length) ? [{ id: "plan", label: ux.planTab, body: () => hasAnything(plan) ? <PlanPane plan={plan} projectId={projectId} sessionId={sessionId} onProblem={say} /> : <TodoList phases={view?.todoPhases ?? []} /> }] : []),
    ...(!beside && helpers.list.length > 0 ? [{ id: "helpers", label: helpersTabLabel(helpers.list), body: () => <HelpersPane state={helpers} modules={moduleNames} projectId={projectId} sessionId={sessionId} onProblem={say} /> }] : []),
    ...(beside ? [] : tabsFor(panels).flatMap((t) => (t.panel ? [{ id: t.key, label: t.label, full: true, body: () => <PanelFrame panel={t.panel!} /> }] : []))),
  ];
  const there = tabs.map((t) => t.id).join("\n");
  useEffect(() => shell.setNav((n) => without(n, ["home", ...there.split("\n")])), [there]); // eslint-disable-line react-hooks/exhaustive-deps
  const api: PagesApi = { aiWaits: forAi.length > 0, folder: project?.name ?? null,
    projectId, sessionId, phase, working, filesVersion, beside: wide, open: openPage, close: shell.closePage, run: (id) => { const e = searchList(searched(), NOTHING_ASKED).find((x) => x.id === id); if (!e || e.off) return e?.off ?? "This cannot be opened now."; e.run(); }, whileClosed, onOpenChat: (id) => { if (projectId) { void refreshSessions(projectId); shell.leaveStage(); void openChat(projectId, id); } }, onChatsChanged: () => { if (projectId) void refreshSessions(projectId); }, onChanged: () => void refreshView(),
    onNeedEngine: projectId ? () => { void begin(projectId, sameChat, "Account opened", { anew: sameChat !== null }); } : undefined,
    onUseSkill: (name) => { shell.closePage(); write(`/${name} `); },
    tools: {
      view, queue, goal: plan.goal, tick: usageTick, onChanged: () => void refreshView(), onProblem: say, onStop: () => { shell.closePage(); void stop(); }, onFork: () => { shell.closePage(); void forkNow(); }, onHistory: (kind) => { shell.closePage(); setHistoryPicker({ kind }); },
      onTerminalView: __SUPPORT_TERMINAL__ ? () => void switchMode("terminal") : undefined,
      onTerminal: __SUPPORT_TERMINAL__ ? async () => {
        if (!projectId || !sessionId) return;
        try { await openInTerminal(projectId, sessionId); setPhase("idle"); say("This chat is open in the full terminal. When you are done there, choose it again in the list on the left."); } catch (e) { say(String(e)); }
      } : undefined,
    },
  };
  const page = shell.page && (isSettings(shell.page.page) ? { title: "Settings", tab: "Settings", body: <SettingsPanel page={shell.page.page} part={shell.page.part} api={api} /> }
    : { title: shell.page.page === "beside" && wide ? wide.title : PAGE_TITLE[shell.page.page], body: <StagePage page={shell.page.page} part={shell.page.part} api={api} /> });
  const savedTitle = fresh || surfAway ? undefined : reading ? reading.title : sessions.find((x) => x.id === shownId)?.title;
  const title = beside ? savedTitle : extras.title ?? savedTitle;
  // Until the chat has its name, the person's own first words say which one it is.
  const named = title && title !== "New conversation" ? title : null;
  const shown = named ?? (beside || fresh ? null : unmarked(turns.find((t) => t.role === "user")?.text ?? "").trim().split("\n")[0] || null);
  const calls = (pending.length > 0 && beside) || others.some((o) => o.waits);
  const tasks = (view?.todoPhases ?? []).flatMap((p) => p.tasks);
  const dock = !fresh && (running || pending.length > 0) && mode === "chat" ? (
    <Dock waits={pending.length > 0} since={runSince} next={tasks.find((t) => t.status === "pending")?.content} says={pending.length > 0 ? (pending[0].dialog.type === "approval" ? "Waiting for your yes" : "Waiting for your answer") : brand(tasks.find((t) => t.status === "in_progress")?.content ?? (shell.over ? being ? "Writing the page" : doingNow(turns) ?? "Working" : "Working"))} onStop={shell.over ? () => void stop() : undefined} />
  ) : null;
  useBarPage(!shell.page ? null : isSettings(shell.page.page) ? "Settings" : shell.page.page === "beside" && wide ? wide.title : PAGE_TITLE[shell.page.page]);
  const madeNow = finished && finished.chat === sessionId && !working && !shell.page && shell.tab === "home" ? finished : null;
  // A question on a new chat needs the room of the chat: the words of Home would stand behind it.
  const sight: View = start && !surfAway && !side && (beside || pending.length === 0) && !shell.page && shell.tab === "home" && phase !== "failed" && mode === "chat" ? "home" : shell.stageShown ? "work" : "talk";
  // The words are set anew in another width: whoever was at the newest line stays there.
  useLayoutEffect(follow, [sight, shell.listOpen, shell.rail]); // eslint-disable-line react-hooks/exhaustive-deps
  // And so in a window of another size, when the message box takes more lines, and when the words grow by themselves: a table that is too wide gets its button after it was
  // drawn. What grows because the person opened it is left alone: they want to see its beginning.
  useEffect(() => {
    const el = scroller.current, words = el?.firstElementChild;
    if (!el || !words) return;
    let width = el.clientWidth;
    const watch = new ResizeObserver((all) => {
      if (el.clientWidth !== width) { width = el.clientWidth; pressed.current = false; settles.current = performance.now() + SETTLES_MS; }
      if (!stick.current && performance.now() < settles.current) place.current.restore(el);
      else if (!pressed.current || all.some((one) => one.target === el)) follow();
    });
    const press = () => { pressed.current = true; };
    const deaf = watchActs(el, acts.current);
    watch.observe(el); watch.observe(words); words.addEventListener("click", press, true);
    return () => { watch.disconnect(); deaf(); words.removeEventListener("click", press, true); };
  }, [follow, mode]);
  const steps = useMemo(() => turns.reduce((n, t) => (t.tool ? n + 1 : n), 0), [turns]);
  const light = !online || phase === "failed" || ended ? "fault" : pending.length > 0 && !beside ? "ask" : paused ? "paused" : madeNow && shell.stageShown ? "done" : sight === "home" ? "rest" : running && !beside ? "work" : "idle";
  const nowSeconds = Math.floor(Date.now() / 1000);
  const offers = emptyView(moduleNames, modulesLoaded);
  // What a Suite offers to try comes before the chats of late: those stand in the list as well.
  // The files of the folder itself, for Home: what could be asked about them, and which were changed last.
  const [top, setTop] = useState<{ of: string; files: FileEntry[] } | null>(null), atHome = sight === "home";
  useEffect(() => { if (atHome && projectId) void listFiles(projectId, "").then((files) => setTop({ of: projectId, files }), quiet("Home then names no files")); }, [atHome, projectId, filesVersion]);
  const files = top?.of === projectId ? top?.files ?? null : null;
  // A question waits for the person whichever chat stands in front; a chat that already has a row does not get a second one.
  // A job at work has its own row: its chat gets no second one.
  const jobsChats = runningChats(), homeChats = (fresh ? busyOthers : others.filter((o) => o.waits)).filter((o) => !jobsChats.has(o.sessionId ?? "")), homeShown = new Set([...news.slice(-3), ...homeChats].map((n) => n.sessionId));
  const [jobs, setJobs] = useState<JobCard[]>([]);
  // A job that waits, works or broke off opens its chat, where its question stands; any other one is run.
  const openSaved = (id: string) => {
    const { state, projectId: its, chat } = whereOfJob(id);
    if (state === "idle" || (state === "failed" && !chat)) runAgain(id);
    else if (chat && projects.some((p) => p.id === its)) void openChat(its, chat);
    else openSavedJobs();
  };
  useEffect(() => { const read = () => void listJobs().then(setJobs, quiet("Home then names no saved jobs")); read(); return hearJobs(read); }, []);
  const saved = jobRows(jobs, nowSeconds, openSaved);
  const rows: HomeRow[] = sight !== "home" ? [] : [
    ...(fresh && working && sessionId ? [{ id: "work", title: pending.length > 0 ? waitsFor(pending[0]) : sessions.find((x) => x.id === sessionId)?.title ?? (most > 1 ? titleOf(chat) : "The chat at work"), note: pending.length > 0 ? "Needs you" : "Working", waits: pending.length > 0, onClick: goBack }] : []),
    ...news.slice(-3).reverse().map((n) => ({ id: `news ${n.sessionId}`, away: true, ready: n.how === "done", title: n.title, note: n.how === "done" ? "Done" : n.how === "failed" ? "Did not finish" : "Stopped", onClick: () => { if (n.projectId) void openChat(n.projectId, n.sessionId); } })),
    ...homeChats.map((o) => ({ id: `beside ${o.key}`, title: o.title, note: o.waits ? "Needs you" : "Working", waits: o.waits, onClick: () => bring(o.key) })),
    ...saved,
    ...offers.cards.map((c) => ({ id: c.text, title: c.text, note: c.suite, example: true, onClick: () => ask(c.text) })),
    ...sessions.filter((x) => x.id !== sessionId && !homeShown.has(x.id) && x.title !== "New conversation").sort((a, b) => b.modified - a.modified).slice(0, 3).map((x) => ({ id: x.id, title: x.title, note: nowSeconds - x.modified < 3600 ? ago(x.modified, nowSeconds) : chatTime(x.modified), onClick: () => { if (projectId) void openChat(projectId, x.id); } })),
  ].slice(0, Math.max(3, offers.cards.length + (fresh ? 1 : 0) + homeChats.length + saved.length + Math.min(3, news.length)));
  const tries = offers.cards.map((c) => ({ text: c.text, note: c.suite }));
  // No Suite brings examples and no chat of late stands there: three things to try with what is really in the folder.
  if (atHome && rows.length === 0 && modulesLoaded && files && chatsOf === projectId) for (const t of firstJobs(files.filter((f) => !f.name.startsWith(".")).map((f) => f.name))) { tries.push({ text: t.text, note: "" }); rows.push({ id: t.text, title: t.text, example: true, onClick: () => ask(t.text) }); }
  if (atHome && files) rows.push(...changedLast(files, Math.min(3, 6 - rows.length)).map((f): HomeRow => ({ id: `file ${f.name}`, title: brand(f.name), note: ago(f.modified, nowSeconds), file: true, onClick: () => showFile(f.name) })));
  const first = launching ? null : !project ? { says: "Choose a folder. The AI works there and saves new files there.", label: "Choose a folder…", onClick: () => void add() } : modelMissing ? { says: "One thing first.", more: "Sign in with your own AI account. There is no free AI.", label: "Choose which AI answers", onClick: openAccount } : null;
  const showFiles = () => (filesShown ? shell.toggleAlone() : openTab("files"));
  const teamHere = useTeamHere();
  // Everything the search over everything can do, by the handlers the buttons have.
  const searched = (): SearchFrom => ({
    people: teamHere,
    dev, support: __SUPPORT_TERMINAL__, now: nowSeconds, projects, projectId, sessions, chatId: reading?.sessionId ?? (fresh ? null : sessionId), said: turns.length > 0, running: working || running, workingId: working ? sessionId : null, starting: busy, ready: (phase === "ready" || phase === "busy") && mode === "chat", beside,
    away: jumpVisible({ stick: stick.current, away }, phase === "busy", turns.length), listOpen: shell.listOpen, result: !beside && (hasPage || !!done && done.made.length + done.named.length + done.read.length + done.sources.length > 0), tabs: tabs.map(({ id, label }) => ({ id, label })), canBack: shell.nav.past.length > 0, canForward: shell.nav.next.length > 0,
    goal: plan.goal, helpersWork: canStopAll(helpers.list), openUrl: extras.openUrl?.url ?? null, waiting: queue.steering.length + queue.followUp.length, team: projectId ? { on: team, off: teamSwitchBlocked(phase, activity !== null, allPending.length, helpers.list) } : null,
    messages: turns.filter((t) => t.role === "user").length, levels: view?.thinkingLevels ?? [], level: view?.configuredThinkingLevel ?? view?.thinkingLevel ?? null, tries,
    do: {
      list: shell.toggleList, alone: shell.toggleFocus, files: alone(showFiles), back: shell.back, forward: shell.forward, page: (page, part) => { openPage(page, part); setTimeout(() => wish("settings-part", part ?? page), 30); } /* when the panel stands there with it */, tab: alone(openTab), result: () => { if (done && (!hasPage || shownResult?.done !== done)) setResult({ chat: sessionId, done }); openTab("home"); }, addFolder: () => void add(), folder: (id) => void selectProject(id), removeFolder: askRemove, newChat: alone(newChat), chat: (pid, sid) => void openChat(pid, sid),
      chatAct: (a, s) => void sessionAction(a, s), deleteHere: onMeant(alone(() => appCommand("session delete", { kind: "screen", tab: DELETE_CHAT }))), inList: (what, id) => { if (!shell.listOpen) shell.toggleList(); wish(what, id); }, inBox: onMeant(alone((what: Parameters<typeof wish>[0], words: Parameters<typeof wish>[1]) => { shell.leaveStage(); setTimeout(() => wish(what, words), 0); })),
      latest: alone(() => { shell.leaveStage(); jumpToLatest(); }), find: onMeant(alone(() => { shell.leaveStage(); setFinding(true); })), steps: toggleExpandAll, goBack, team: onMeant(() => void switchTeam(!team)), history: onMeant(alone((kind: HistoryPicker["kind"]) => { shell.leaveStage(); setHistoryPicker({ kind }); })), fork: onMeant(() => void forkNow()), print: mayPrint ? onMeant(() => void printNow()) : undefined, copyReply: onMeant(() => copyLastReply(say)), stop: onMeant(() => void stop()), status: onMeant(alone(() => { shell.leaveStage(); setStatusShown(true); })),
      talkOnly: async () => { const was = await getPermissionMode(); const put = async (m: PermissionMode) => { await setPermissionMode(m); window.dispatchEvent(new Event("lios-control-changed")); }; await put("plan"); return () => put(was); },
      goal: onMeant((op: Parameters<typeof changeGoal>[2]) => { if (projectId && sessionId) changeGoal(projectId, sessionId, op, say); }), stopHelpers: onMeant(() => { if (projectId && sessionId) stopEveryHelper(projectId, sessionId, say); }), openUrl: () => { if (extras.openUrl) openAsked(extras.openUrl.url); }, ask: onMeant(alone(ask)), people: openTeam, file: showFile, terminal: __SUPPORT_TERMINAL__ ? () => void switchMode("terminal") : undefined,
    },
  });
  const barTitle = dev ? <span className="bar-dev ellipsis"><strong>{project?.name ?? "No project"}</strong> {phase === "starting" ? "Starting…" : phase === "busy" ? "Working…" : project?.path ?? ""}</span> : !surfAway && (sight !== "home" || named) && <strong className="ellipsis" data-testid="chat-title" title={shown ? `${shown}, in ${project?.name}` : undefined}>{shown ? short(shown) : "New chat"}</strong>;
  const barNews = <ChatNews waits={others.filter((o) => o.waits).map((o) => ({ key: o.key, title: o.title }))} news={news} later={forRoom && !fresh ? forRoom.text : null} onGo={bring} onOpen={(n) => { if (n.projectId) void openChat(n.projectId, n.sessionId); }} onSeen={(n) => setNews((was) => was.filter((x) => x !== n))} onTakeBack={() => { notYet(); newChat(); }} />;
  const barUsage = !beside && sessionId && <button type="button" className="bar-usage" title="Usage of this chat" onClick={() => openPage("usage")}><UsageChip onlyNear projectId={projectId} sessionId={sessionId} tick={usageTick} /></button>;
  const bar = newLook() ? (
    <NewBar from={searched} title={side ? "Group Surf" : barTitle} news={barNews} calls={calls && !others.some((o) => o.waits) && !shell.listOpen} usage={barUsage} unseen={unseen.length} panels={beside ? [] : panels.map((p) => p.title)} filesShown={filesShown} onFiles={showFiles}
      focus={shell.focus} onFocus={shell.toggleFocus} surf={{ on: group.on, tabs: group.tabs.length, press: () => pressSurf() }} />
  ) : (
    <TitleBar
      left={<>
        <Mark />
        <span className="bar-list"><IconButton dense icon="panelLeft" label={calls ? "Your chats. One needs an answer" : "Your chats"} title={`Your chats (${MOD}B)`} aria-expanded={shell.listOpen} onClick={shell.toggleList} data-testid="list-button" />{!shell.listOpen && <button type="button" className="bar-name" tabIndex={-1} aria-hidden="true" onClick={shell.toggleList}>Your chats</button>}{calls && !shell.listOpen && <i className="bar-dot" aria-hidden="true" />}</span>
        <IconButton dense icon="pencil" label="New chat" title={`New chat (${MOD}N)`} disabled={!projectId} onClick={newChat} />
      </>}
      title={barTitle}
      right={<>
        {barNews}
        {barUsage}
        {project && <FilesButton written={unseen} pages={beside ? [] : panels.map((p) => p.title)} open={filesShown} onOpen={showFiles} />}
        <IconButton dense icon="focus" label={shell.focus ? "Exit focus" : "Focus: chat only"} title="Chat takes the whole window (Cmd/Ctrl+Shift+F)" pressed={shell.focus} onClick={shell.toggleFocus} data-testid="focus-button" />
      </>}
    />
  );
  return <OpenBeside.Provider value={openWide}><Office /><SearchAll asks={allPending.length > 0 && !beside && !shell.over} from={searched} /><AppShell shell={shell} waiting={others.filter((o) => o.waits).length || (calls ? 1 : 0)} view={sight} light={light} step={steps} bar={bar} list={list()} chat={center} stage={<Stage shell={shell} tabs={tabs} page={page} over={madeNow && projectId && <DoneView done={madeNow.done} change={changed.find((f) => f.path === madeNow.path)?.steps.at(-1)} path={madeNow.path} seconds={madeNow.seconds} projectId={projectId} onGo={() => setFinished(null)} onProblem={say} />} dock={dock} working={light === "work"} />}
    home={<Home on={sight === "home"} first={first} suites={project && offers.addSuite ? { onAdd: openSuites, onConnect: connectCompany } : null} rows={rows} />} />{newLook() && <Tour start={(example) => void startExample(example)} show={(place) => {
      const box = (words: string) => { shell.leaveStage(); setTimeout(() => wish("in-box", words), 0); };
      if (place === "ask") box("Make one sheet and slides from my 12 monthly reports.");
      else if (place === "guide") box("Guide me: add this month's invoices to my sheet.");
      else if (place === "tools") openPage("tools", "Browser");
      else if (place === "files") openPage("history");
      else if (place === "group") setSurfOn(true);
      else if (place === "board") showBoards();
      else if (place === "jobs") showJobs({ kind: "list" });
      else openPage("settings", "safety");
    }} />}<MyDayHost
      asks={[
        ...(pending.length > 0 && sessionId ? [{ id: "here", title: waitsFor(pending[0]), says: `Chat “${sessions.find((x) => x.id === sessionId)?.title ?? titleOf(chat)}” has stopped until you answer.`, go: () => { shell.leaveStage(); goBack(); } }] : []),
        ...others.filter((o) => o.waits).map((o) => ({ id: `beside ${o.key}`, title: o.title, says: "This chat has stopped until you answer.", go: () => { shell.leaveStage(); bring(o.key); } })),
      ]}
      ended={news.slice(-5).reverse().map((n) => ({ id: `news ${n.sessionId}`, chat: n.sessionId, title: n.title, says: n.how === "done" ? "The chat is done. Ready to check." : n.how === "failed" ? "The chat did not finish." : "The chat was stopped.", wrong: n.how !== "done", go: () => { if (n.projectId) { shell.leaveStage(); void openChat(n.projectId, n.sessionId); } } }))}
      openChat={(job, id) => { const folder = jobNow(job)?.projectId; return folder && projects.some((p) => p.id === folder) ? () => { shell.leaveStage(); void openChat(folder, id); } : null; }} /><QuitAsk /><SeaHost projectId={projectId} onOpenChat={(id) => { if (projectId) { void refreshSessions(projectId); shell.leaveStage(); void openChat(projectId, id); } }} /><CalendarHost /><MailHost /><RecordingsHost /><BoardsHost folder={project ? { id: project.id, name: project.name } : null} /><AiChanges /><LinkOffer folder={project?.path ?? null} /><TeamPlace work={working ? { asks: pending.length > 0, paused: paused === true, stop } : null} /></OpenBeside.Provider>;
}
