import { askAgain } from "./askAgain";
import { Channel } from "@tauri-apps/api/core";
import type { Press } from "./answerTrace";
import { brandCommands, brandDefs, brandEvent } from "./engineText";
import { quiet, orElse } from "./failed";
import { invoke } from "./host";

/** Mirrors `lios_engine::UiEvent`. The renderer never sees raw engine frames. */
export type UiEvent =
  | { kind: "ready"; protocolVersion: number; pid: number | null }
  | { kind: "agentStart" }
  | { kind: "agentEnd" }
  | { kind: "agentYielded"; awaitingBackgroundWork: boolean }
  | { kind: "answerFooter"; text: string }
  | { kind: "helperSources"; sources: Source[] }
  | { kind: "assistantDelta"; messageId: string | null; text: string }
  | { kind: "toolStart"; id: string; name: string; intent: string | null; view?: ToolPayload | null }
  | { kind: "sessionChanged"; model?: { provider: string; id: string; name: string; contextWindow: number | null; reasoning: boolean }; thinkingLevel?: string; title?: string; refresh: boolean }
  | { kind: "toolDraft"; id: string; name: string; args: string | null; done: boolean }
  | { kind: "toolEnd"; id: string; name: string; isError: boolean; sources?: Source[]; images?: { mimeType: string; data: string }[]; view?: ToolPayload | null }
  | { kind: "toolUpdate"; id: string; view?: ToolPayload | null }
  | ({ kind: "turnTook" } & TurnTook)
  | { kind: "picture"; image: { mimeType: string; data: string } }
  | { kind: "commandsChanged" }
  | { kind: "thinkingDelta"; messageId: string | null; text: string }
  | { kind: "usage"; model: string | null; input: number; output: number; cacheRead: number; cacheWrite: number; totalTokens: number; cost: number }
  | { kind: "queue"; steering: string[]; followUp: string[] }
  | { kind: "dialog"; id: string; dialog: Dialog }
  | { kind: "commandOutput"; text: string }
  | { kind: "subagent"; id: string; agent: string; status: string; description: string | null }
  | { kind: "helpers"; helpers: HelperView[] }
  | { kind: "plan"; plan: PlanView }
  | { kind: "dialogClosed"; id: string }
  | { kind: "changed"; suite: string; text: string }
  | { kind: "decision"; suiteId: string; tool: string; outcome: string; text: string }
  | { kind: "promptResult"; id: string | null; status: string; settled: boolean; error: string | null }
  | { kind: "sessionSettled" }
  | { kind: "stopping"; on: boolean }
  | { kind: "usageWarning" }
  | { kind: "notice"; message: string }
  | { kind: "progress"; message: string; level?: "info" | "warning" | "error" }
  | { kind: "note"; tone: "info" | "warning" | "error"; source: string; text: string; detail?: string; replaces?: boolean }
  | { kind: "working"; key: string; text: string | null; reason?: string; waitMs?: number }
  /** What the AI that reads along told the AI of this chat. In a reopened chat: a line with role `advice` and `view.notes`. */
  | { kind: "advice"; notes: Advice[] }
  | { kind: "running"; commands: RunningCommand[] }
  | { kind: "runningLines"; id: string; lines: string[] }
  | { kind: "status"; key: string; text: string | null }
  | { kind: "widget"; key: string; lines: string[] | null; placement: "aboveEditor" | "belowEditor" }
  | { kind: "title"; text: string }
  | { kind: "editorText"; text: string }
  | { kind: "openUrl"; url: string; instructions: string | null }
  | { kind: "btwDelta"; recordId: string; text: string }
  | { kind: "btw"; record: BtwView }
  | { kind: "screenAsk"; id: string; screen: string | null; action: string | null; input: unknown }
  | { kind: "loop"; state: "waiting" | "running" | "paused" | null; left?: number | null; until?: number | null }
  | { kind: "resync"; droppedBytes: number }
  /** Another chat wrote to this one (`from`: its name; `fromChat`: its number, so that two of one name are told apart). */
  | { kind: "peerMessage"; from: string; fromChat?: string; text: string }
  /** Woken so often without a word from the person that it waits for one. */
  | { kind: "held"; on: boolean }
  /** An event of one helper's own chat, only of the helper asked for with `watchHelper`; `id` as in `helpers`. */
  | { kind: "helperEvent"; id: string; event: UiEvent }
  | { kind: "closed" };

/** A side question (`/btw`): its first turn, the follow-ups, and the steering prompt it produced. Masked. */
export interface BtwTurn { question: string; answer: string; status: "running" | "complete" | "cancelled" | "error" | "interrupted"; error?: string }
export interface BtwView extends BtwTurn { id: string; followUps: BtwTurn[]; inject?: string }

/** One helper the AI started, as the engine names it (agent type + description), masked. A full snapshot of all helpers arrives in each `helpers` event. */
export interface HelperStep { text: string; suite: string | null; failed: boolean }
export interface HelperView {
  /** Opaque; never shown, only passed back to stop the helper. */
  id: string;
  /** The engine's own name for the helper. */
  name: string;
  agent: string;
  job: string;
  status: "working" | "waiting" | "done" | "stopped" | "failed" | "stuck";
  /** Why the host stopped it, e.g. "AI is paused". */
  stopReason: string | null;
  /** The tool running now and when it started (ms since 1970). */
  tool: string | null;
  toolStartedAt: number | null;
  intent: string | null;
  tokens: number;
  cost: number;
  toolCount: number;
  contextTokens: number | null;
  contextWindow: number | null;
  model: string | null;
  /** The engine's line about a retry that waits or gave up. */
  retry: string | null;
  /** Newest first, at most 8. */
  steps: HelperStep[];
  elapsedMs: number;
  /** At most 600 characters. */
  result: string | null;
  canStop: boolean;
}

/** The AI's task list and its goal: a full snapshot in each `plan` event (replace, never merge). Texts are masked plain words. The pinned engine has no plan approval, loop or schedule over rpc-ui (note Q3): nothing here promises one. */
export interface PlanStep { /** The words as the AI wrote them, masked: drawn through `stepText`. */ text: string; /** The part of the list it stands in. */ phase?: string; status: "todo" | "doing" | "done" | "failed" | "skipped"; suite: string | null }
export interface GoalView { text: string; status: "active" | "paused" | "done" | "limit"; canPause: boolean; canResume: boolean; /** Tokens spent on it, and the most it may spend. */ tokensUsed?: number; tokenBudget?: number }
export interface PlanView {
  state: "none" | "running" | "done" | "stopped";
  steps: PlanStep[];
  goal: GoalView | null;
}

/** `to`: a card for a message to another chat says who gets it and what it says, also when that chat is not open. */
export type Dialog =
  | { type: "approval"; tool: string; detail: string; options: string[]; toolCallId: string | null; card?: { undoable: boolean } }
  | { type: "select"; kind?: "cut_off" | "folder" | "computer"; parts?: { cutOff: string[]; askedNow?: string; folder?: { title: string; text: string } }; title: string; options: string[]; details?: (string | null)[]; initialIndex?: number; marker?: "radio" | "checkbox"; checked?: number[]; markable?: number; timeoutMs?: number; to?: { name: string; text: string } }
  | { type: "confirm"; kind?: "cut_off" | "folder"; title: string; message: string; timeoutMs?: number }
  | { type: "input"; title: string; placeholder: string | null; secret: boolean; timeoutMs?: number }
  | { type: "editor"; title: string; prefill: string; /** A short answer: Enter sends it. */ enterSends?: boolean }
  | { type: "ask"; questions: AskQuestion[]; timeoutMs?: number }
  | { type: "team"; helpers: { name: string; kind: string; job: string; files: string | null }[]; most: number }
  | { type: "form"; html: string; timeoutMs?: number };

export interface AskQuestion { id: string; question: string; header?: string; multi: boolean; recommended?: number; options: { label: string; description?: string; preview?: string }[] }
export interface AskAnswer { id: string; selectedOptions: string[]; customInput?: string }

export type DialogAnswer = { type: "value"; value: string } | { type: "confirm"; confirmed: boolean } | { type: "cancel" } | { type: "data"; data: Record<string, string | number | string[]> } | { type: "answers"; answers: AskAnswer[] };

/** `run` is the number of the start whose engine it came from. */
export type Sequenced = UiEvent & { seq: number; run?: number };

/* The open screens (`src/screens`). */
export const screenAnswer = (run: number, id: string, ok: boolean, said: string) => invoke<void>("screen_answer", { run, id, ok, said });
export const screensAsking = (names: string[]) => invoke<void>("screens_asking", { names });
export const pauseRepeating = (run: number) => invoke<void>("pause_repeating", { run });
export const stopRepeating = (run: number) => invoke<void>("stop_repeating", { run });

/** The number of the engine whose chat is on the screen; 0 while there is none. Whatever is pressed goes there or nowhere: the host refuses any other number. */
let openRun = 0;
/** The number of the chat on the screen, for a screen that has to say which chat is meant. */
export const frontRun = () => openRun;
export function nowOpen(run: number): void { openRun = run; (window as unknown as { __liosRun: number }).__liosRun = run; }
/** What `ask` sends goes to the chat of this number, whichever is on the screen by then. `ask` must send at once, not after waiting for something. */
export function inRun<T>(run: number, ask: () => T): T { const was = openRun; openRun = run; try { return ask(); } finally { openRun = was; } }
/** No engine was started: there is no room for one more, or this chat is at work already, in the engine of that number. */
export type Refused = "full" | `atWork:${number}`;
/** A chat whose engine was still running when the window was loaded anew. The host has ended it: nobody could hear it any more. */
export interface CutChat { run: number; projectId: string; sessionId: string | null; working: boolean; waits: boolean }
/** Asked ONCE, before anything is started: for the host it means "a new window", and it ends every chat that still has an engine. `most`: how many chats may be at work
 *  at once. A host that knows of one only has no such command. */
export const memoryNow = () => invoke<"plenty" | "low" | "out" | "unread">("memory_now");
export const chatsAtWork = () => invoke<{ most: number; ended?: CutChat[] }>("chats_at_work");
/** The chats that stand in a tab: their engines are kept, and the AI is told the names of those that sleep. */
export const tabChats = (tabs: { projectId: string; sessionId: string; title: string; awake: boolean }[]) => invoke<void>("tab_chats", { tabs });
export const bringFront = (run: number) => invoke<void>("bring_front", { run });
export const letChatGo = (run: number) => invoke<void>("let_go", { run });
const inChat = <T>(command: string, args: Record<string, unknown> = {}) => invoke<T>(command, { ...args, run: openRun });

/** A tool entry is a step the AI took: `text` is the engine's tool name (never shown), `toolId` its call, `failed` it ended in error. */
/** What a finished turn took: from the person's message to the answer's end (null when nobody's message began it), without what the cache held. */
export interface TurnTook { elapsedMs: number | null; input: number; output: number; cost: number }
export interface HistoryEntry { took?: TurnTook; /** `peer`: another chat wrote; `from` is its name. */ from?: string; /** `ended`: the last turn never finished (`failed`: it broke, `text` is why). */ role: "user" | "assistant" | "tool" | "picture" | "ended" | "advice" | "peer"; text: string; view?: ToolPayload | null; images?: { mimeType: string; data: string }[]; toolId?: string; failed?: boolean; sources?: Source[]; footer?: string }
/** Where a Suite says its figures came from; the host has already checked it (design note J). */
export interface Source { name: string; asOf?: string; url?: string; kind?: string }
export interface Started { /** The engine's number, new for every start of this run of the app. */ run: number; sessionId: string; resumed: boolean; history: HistoryEntry[]; team?: boolean }
/** `sessionId` null is the next new chat. The chat is reopened afterwards: Team mode applies when it starts. */
export const setTeamMode = (sessionId: string | null, on: boolean) => invoke<void>("set_team_mode", { sessionId, on });
export interface PromptView { status: string | null; text: string | null }

export function startConversation(projectId: string, resume: string | null, why: string, onEvent: (event: Sequenced) => void, back = false): Promise<Started | Refused> {
  const channel = new Channel<Sequenced>();
  channel.onmessage = (event) => {
    if (event.kind === "commandOutput") for (const hear of hearing) hear(event.text);
    // A helper's own words change nothing of the chat: they go to whoever reads that helper, and the chat is not drawn again for them.
    if (event.kind === "helperEvent") for (const hear of helperHearing) hear(event.run ?? 0, event.id, brandEvent({ ...event.event, seq: event.seq, run: event.run }));
    else onEvent({ ...brandEvent(event), seq: event.seq, run: event.run });
    acknowledge(event.run ?? 0, event.seq);
  };
  return invoke<Started | Refused>("start_conversation", { projectId, resume, why, back, onEvent: channel }).then((s) => { if (typeof s !== "string") askAgain(); return s; });
}

const helperHearing = new Set<(run: number, id: string, event: UiEvent) => void>();
/** Hears the helper events of every chat, until the answer of this is called. */
export function hearHelpers(hear: (run: number, id: string, event: UiEvent) => void): () => void { helperHearing.add(hear); return () => void helperHearing.delete(hear); }
/** Asks for the events of this one helper of the chat with that number; `null`: of none. Refused by a host that has no such command. */
export const watchHelper = (id: string | null, run: number) => invoke<void>("watch_helper", { id, run });

/** Who waits for what a command prints, besides the chat. */
const hearing = new Set<(text: string) => void>();
/** Hears what every command prints, until the answer of this is called. */
export function hearAnswers(hear: (text: string) => void): () => void { hearing.add(hear); return () => void hearing.delete(hear); }
/** Once, when the next command has printed its answer: the engine tells nobody what a typed `/todo` changed, but it answers when it is done. */
export function onceAnswered(then: () => void): void { const hear = () => { hearing.delete(hear); then(); }; hearing.add(hear); }
/** Sends a command as if it were typed and gives back what the engine printed. The engine ends such a command without a word that it is done, so the
 *  answer is what came until nothing more came for a moment. */
export async function runCommand(command: string): Promise<string> {
  const said: string[] = [], hear = (text: string) => { said.push(text); last = Date.now(); };
  let last = 0;
  hearing.add(hear);
  try {
    await sendPrompt(command);
    const end = Date.now() + 5000;
    last = Math.max(last, Date.now() - 300);
    while (Date.now() < end && (said.length === 0 || Date.now() - last < 400)) await new Promise((r) => setTimeout(r, 50));
    return said.join("\n");
  } finally { hearing.delete(hear); }
}
export const sendPrompt = (message: string, images: Attachment[] = []) => inChat<PromptView>("send_prompt", { message, images });
/** Lets exactly this message through once, although it holds a key. */
export const sendWithItsKey = (message: string) => inChat<void>("send_with_its_key", { message });
export const keysLeftOut = (message: string) => invoke<string>("keys_left_out", { message });
export const stopConversation = () => invoke<void>("stop_conversation");
export const demoPrompt = () => invoke<string | null>("demo_prompt");
export const demoStop = () => invoke<boolean>("demo_stop");

export interface EndpointSettings { baseUrl: string; modelId: string; displayName: string }
export interface SettingsView { endpoint: EndpointSettings | null; hasKey: boolean; /** A key is saved, but for another server than the endpoint. */ keyForAnother: boolean }
export const getSettings = () => invoke<SettingsView>("get_settings");
export const saveSettings = (endpoint: EndpointSettings, apiKey: string | null) =>
  invoke<void>("save_settings", { endpoint, apiKey });
export const clearApiKey = () => invoke<void>("clear_api_key");

export const loadHistory = () => inChat<HistoryEntry[]>("load_history");

// Tell the host what has been handled, at most once per frame, after the render it caused. A view that stops running
// (a stalled WebView) stops acknowledging, and the host stops sending.
const highest = new Map<number, number>();
let scheduled = false;
/** A chat that is not on the screen is answered like the one that is: else its engine would stand still. */
function acknowledge(run: number, seq: number) {
  highest.set(run, Math.max(highest.get(run) ?? 0, seq));
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    setTimeout(() => {
      scheduled = false;
      for (const [of, upTo] of highest) void invoke("ack_events", { run: of, seq: upTo });
      highest.clear();
    }, 0);
  });
}

export interface Project { id: string; name: string; path: string; /** where it is, home as ~ */ shown?: string; lastUsed?: number; /** the folder this one is a second copy of */ copyOf?: string }
export interface SessionSummary { id: string; startedAt: string; title: string; modified: number; pinned?: boolean; /** The start of the last words said in it. */ last?: string }
export interface FileEntry { name: string; isDir: boolean; size: number; modified: number }
export type Preview =
  | { kind: "text"; text: string; truncated: boolean }
  | { kind: "image"; mime: string; base64: string }
  | { kind: "unsupported"; reason: string; size: number };

export const lastView = () => invoke<{ projectId: string | null; sessionId: string | null }>("last_view");
export const listProjects = () => invoke<Project[]>("list_projects");
/** Puts an example job's made-up files into a new folder in Documents and gives the folder's path. */
export const exampleFolder = (name: string, files: { name: string; content: string }[]) => invoke<string>("example_folder", { name, files });
export const addProject = (path: string) => invoke<Project>("add_project", { path });
export const removeProject = (id: string) => invoke<void>("remove_project", { id });
export const listProjectSessions = (projectId: string) => invoke<SessionSummary[]>("list_project_sessions", { projectId });
export const listFiles = (projectId: string, path: string) => invoke<FileEntry[]>("list_files", { projectId, path });
export const previewFile = (projectId: string, path: string) => invoke<Preview>("preview_file", { projectId, path });
/** The first page of a document the window cannot read itself (PDF, Word, Excel, PowerPoint) as a picture; null where this computer cannot draw it. */
export const documentPage = (projectId: string, path: string) => invoke<Preview | null>("first_page", { projectId, path });
/** Opens a project file in the person's own app, or shows it in its folder. The host checks the path is inside the project. */
export const openProjectFile = (projectId: string, path: string) => invoke<void>("open_project_file", { projectId, path });
export const revealProjectFile = (projectId: string, path: string) => invoke<void>("reveal_project_file", { projectId, path });
/** A picture a step names by path (a saved screenshot, an image in the project), read by the host; refuses any other place. */
export const stepPicture = (projectId: string, path: string) => invoke<Preview>("step_picture", { projectId, path });
/** What a file a step named is, when it is a page, picture, document or video inside the project (the host refuses anything else). */
export interface MediaInfo { kind: "video" | "image" | "page" | "document"; mime: string; size: number; playable: boolean }
export const projectMediaInfo = (projectId: string, path: string) => invoke<MediaInfo>("project_media_info", { projectId, path });
/** The bytes of a video saved in the project, for the window's player. The host refuses any other file, any place outside the project and a very large video. */
export const projectVideo = (projectId: string, path: string) => invoke<ArrayBuffer>("project_video", { projectId, path });
export const abortPrompt = () => inChat<void>("abort_prompt");
/** `how` is a content-free note on what reached the card (see answerTrace.ts); the host writes it to its own log beside the answer. */
export const answerDialog = (/** The chat it is from; none for a card of a Suite's page. */ run: number | undefined, id: string, answer: DialogAnswer, how?: string, press?: Press | null) => invoke<void>("answer_dialog", { run: run ?? null, id, answer, how, press });
/** In the host's words when a yes came without a press on its card: the question is still open. */
export const NOT_TAKEN = "so it was not taken";
export interface SearchHit { id: string; title: string; snippet: string; modified: number }
export const searchSessions = (projectId: string, query: string) => invoke<SearchHit[]>("search_project_sessions", { projectId, query });
/** One sign-in card, plainly named by the app host: `popular` ones first, `more` folded away, `developer` only in the Developer view. */
export interface AccountCard { id: string; title: string; connected: boolean; group: "popular" | "more" | "key" | "developer" }
export interface ModelChoice { provider: string; id: string; name: string; reasoning: boolean; contextWindow?: number | null }
export const accountCards = () => invoke<AccountCard[]>("account_cards");
export interface SigninTerms { agreed: Record<string, { at: number; words: number }>; off: string[] }
export const signinTerms = () => invoke<SigninTerms>("signin_terms");
export const signinAgree = (providerId: string, words: number) => invoke<void>("signin_agree", { providerId, words });
export const signinSwitch = (providerId: string, on: boolean) => invoke<void>("signin_switch", { providerId, on });
/** Signs in and returns when it is over; the window follows the `signin` events (see signin.ts). Rejects with plain words. */
export const accountLogin = (providerId: string) => invoke<void>("account_login", { providerId });
export const accountCancel = () => invoke<void>("account_cancel");
export const accountPaste = (code: string) => invoke<void>("account_paste", { code });
export const modelFallback = () => invoke<{ model: { provider: string; id: string; name: string } } | null>("model_fallback");
export const modelErrorIsUnavailable = (error: string) => invoke<boolean>("model_error_is_unavailable", { error });
export interface SignedIn { id: number; label: string; detail: string; active: boolean; key: boolean }
export const accountList = (providerId: string) => invoke<SignedIn[]>("account_list", { providerId });
/** Signs out of one account; `null`: of every account of the provider, after the person said so. */
export const accountLogout = (providerId: string, account: number | null) => invoke<void>("account_logout", { providerId, account }).then(askAgain);
export interface UsageLimit { label: string; leftPercent: number | null; resetsAt: number | null; usedUp: boolean }
export interface AccountUsage { provider: string; account: number | null; who: string | null; limits: UsageLimit[]; signInAgain: boolean; /** Whether it can make pictures; absent: its company draws none. */ pictures?: "should" | "no" | "unknown" | null }
export interface AccountReset { provider: string; account: number; who: string | null; ready: number; expiresAt: string | null }
/** Asks every provider; takes some seconds. */
export const accountUsage = () => invoke<AccountUsage[]>("account_usage");
/** The providers whose sign-in or key makes pictures work now, as the engine says. */
export const pictureProviders = () => invoke<string[]>("picture_providers");
/** One day, one folder, one model of one sign-in: sums over all chats of this app. `calls`: answers; `side`: what the engine asked for by itself. `micro`: millionths of a
 *  dollar, as the engine wrote it, which is the list price also where a subscription covers it. `signIn`: the number of the sign-in, as in `accountList`. */
export interface UsedOnDay { day: string; folder: string; model: string; provider: string; signIn: number | null; calls: number; side: number; input: number; output: number; cached: number; micro: number; unpriced: number }
export const usageDays = () => invoke<UsedOnDay[]>("usage_days");
/** One thing the AI remembers from chat to chat. `summary`: written by the AI from several. `hidden`: a key in it is not shown, so it can only be forgotten. */
export interface Remembered { bank: string; store: "said" | "summary"; id: string; text: string; at: string; folder: string; hidden: boolean }
export interface RememberedNow { memories: Remembered[]; more: boolean }
export const memoryList = () => invoke<RememberedNow>("memory_list");
/** New words for one memory, or `null` to forget it. `false`: it changed since it was read. */
export const changeMemory = (change: { bank: string; store: string; id: string; was: string | null; text: string | null }) => invoke<boolean>("change_memory", { change });
/** A chat of another AI program on this computer. */
export interface OtherChat { id: string; title: string; folder: string; modified: number }
export const otherPrograms = () => invoke<string[]>("other_programs");
export const otherChats = (source: string) => invoke<{ chats: OtherChat[]; more: boolean }>("other_chats", { source });
/** Copies the chat into the folder; the id of the copy comes back. */
/** What the folder's own Git would start: each file with the settings in it, none where the file is the program itself. */
export interface GitPrograms { programs: [string, string][]; fingerprint: string }
export const gitPrograms = (projectId: string) => invoke<GitPrograms | null>("git_programs", { projectId });
export const allowGitPrograms = (projectId: string, fingerprint: string, press: Press | null) => invoke<void>("allow_git_programs", { projectId, fingerprint, press });
/** The finished chat as a clean page with the system's print dialog, where it can be saved as a PDF. */
export const printChat = (projectId: string, sessionId: string) => invoke<void>("print_chat", { projectId, sessionId });
/** `/wt` and `/move`: the chat goes on in the other folder. */
export const moveChat = (projectId: string, sessionId: string, to: { branch?: string; folder?: string }) => invoke<{ projectId: string; sessionId: string }>("move_chat", { projectId, sessionId, branch: to.branch ?? null, folder: to.folder ?? null });
export const bringChat = (projectId: string, source: string, id: string) => invoke<string>("bring_chat", { projectId, source, id });
export const accountResets = () => invoke<AccountReset[]>("account_resets");
export const accountUseReset = (provider: string, account: number) => invoke<void>("account_use_reset", { provider, account });
/** The account chosen for the open chat, by provider. */
export const accountKept = () => inChat<Record<string, number>>("account_kept");
/** `null`: the chat chooses by itself again. */
export const accountKeep = (provider: string, account: number | null) => inChat<void>("account_keep", { provider, account });
export const listModels = () => invoke<ModelChoice[]>("list_models");
export const lookForModels = () => invoke<void>("look_for_models");
export const chooseModel = (provider: string, modelId: string) => inChat<void>("choose_model", { provider, modelId });
export const demoSettings = () => invoke<boolean>("demo_settings");
export interface Attachment { mimeType: string; data: string }
export interface CommandChoice { name: string; description: string | null; hint: string | null; aliases: string[]; source: string | null }
export const queueMessage = (message: string, mode: "steer" | "followUp" | "instead", images: Attachment[]) => inChat<void>("queue_message", { message, mode, images });
export interface ToolDisplay { title?: string; headline: { field: string; label: string; unit?: string; decimals?: number }[] }
/** A Suite's own words for one tool: what it says while it works, what it says after, and example requests. Optional; the host fills them from the manifest. */
export interface ToolHint { doing?: string; done?: string; examples?: string[] }
export interface ModuleRow { tools?: Record<string, ToolHint>; examples?: string[]; display: Record<string, ToolDisplay>; id: string; name: string; version: string; description: string; publisher: string; enabled: boolean; network: string[]; files: string; secrets: string[]; keys?: KeyDecl[]; needsKey?: boolean; licensed: boolean; servers: string[]; canRollBack: boolean; dataBytes: number; reviewed: boolean; signedBy: string | null; licence: LicenceState; licenceBlocked: boolean }
export type LicenceState = { state: "free" } | { state: "valid"; daysLeft: number; licensee: string } | { state: "grace"; daysLeft: number; licensee: string } | { state: "expired"; daysAgo: number } | { state: "missing" } | { state: "invalid"; reason: string };
export interface ModuleProblem { folder: string; errors: string[] }
export interface ModulesView { modules: ModuleRow[]; problems: ModuleProblem[] }
export interface InstalledModule { id: string; version: string; replaced: string | null }
export interface ServerCheck { server: string; ok: boolean; tools: string[]; startMs: number; totalMs: number; warnings: string[]; error: string | null; stderrTail: string }
export const listModules = () => invoke<ModulesView>("list_modules");
/** A key a Suite asks for. */
export interface KeyDecl { /** Words to tick before the key is taken. */ agree?: string; id: string; label: string; help: string; required: boolean }
/** One key and whether it is saved. The host never sends a value: there is no field for one. */
export interface KeyStatus extends KeyDecl { set: boolean }
export const suiteSecretStatus = (id: string) => invoke<KeyStatus[]>("suite_secret_status", { id });
export const suiteSecretSet = (id: string, key: string, value: string, agreed = false) => invoke<KeyStatus[]>("suite_secret_set", { id, key, value, agreed });
export const suiteSecretClear = (id: string, key: string) => invoke<KeyStatus[]>("suite_secret_clear", { id, key });
export interface ConsentNeeded { id: string; name: string; version: string; publisher: string; network: string[]; files: "none" | "module-data" | "project"; secrets: string[]; licensed: boolean; digest: string; changed: boolean }
export type InstallResult = ({ status: "installed" } & InstalledModule) | ({ status: "needsConsent" } & ConsentNeeded) | { status: "unsigned"; reason: string };
export interface ModuleCall { atMs: number; module: string; server: string; tool: string; args: string; ok: boolean; ms: number; output: string }
export const installModule = (path: string, allowDowngrade: boolean, accept?: string, allowUnsigned = false) => invoke<InstallResult>("install_module", { path, allowDowngrade, accept: accept ?? null, allowUnsigned });
export const openLink = (url: string) => invoke<void>("open_link", { url });
export const modulesWaiting = () => inChat<string[]>("modules_waiting");
export const importLicence = (path: string) => invoke<{ product: string; licensee: string; notAfter: string }>("import_licence", { path });
export const verifyModuleFiles = (id: string) => invoke<{ status: "verified" | "unsigned" | "unknownKey" | "tampered"; detail: string }>("verify_module_files", { id });
export const moduleActivity = (id: string, limit: number) => invoke<ModuleCall[]>("module_activity", { id, limit });
export const setModuleEnabled = (id: string, enabled: boolean) => invoke<void>("set_module_enabled", { id, enabled });
/** Another Suite that is on already does the same job as this one: the plain sentence, the button's words and who would be switched off. */
export interface ProviderConflict { suiteName: string; sentence: string; action: string; switchesOff: string[] }
export const suiteProviderConflict = (id: string) => invoke<ProviderConflict | null>("suite_provider_conflict", { id });
export const swapSuiteProvider = (id: string) => invoke<string[]>("use_suite_instead", { id });
export type Prepared = { stageId: string; trust: "verified" | "unsigned" | "unknown-key"; ask: ConsentNeeded };
export const prepareModuleZip = (path: string) => invoke<Prepared>("prepare_module_zip", { path });
export const finishModuleInstall = (stageId: string, allowDowngrade: boolean, accept: string, allowUnsigned: boolean) => invoke<{ id: string; version: string; replaced?: string | null }>("finish_module_install", { stageId, allowDowngrade, accept, allowUnsigned });
export const cancelModuleInstall = (stageId: string) => invoke<void>("cancel_module_install", { stageId });
export const getAutonomyLabel = () => invoke<string>("get_autonomy_label");
export const getAutonomy = () => invoke<"ask" | "auto">("get_autonomy");
export const setAutonomy = (level: "ask" | "auto") => invoke<void>("set_autonomy", { level });
export const getAiPaused = () => invoke<boolean>("get_ai_paused");
export const setAiPaused = (paused: boolean) => invoke<void>("set_ai_paused", { paused });
export const exportModuleData = (id: string, path: string) => invoke<number>("export_module_data", { id, path });
export interface BackupDone { files: number; bytes: number; kept: number; missed: string[]; left: number; setAside: number; jobsUnread: number; window: Record<string, string> }
export const makeBackup = (path: string, window: Record<string, string>) => invoke<BackupDone>("make_backup", { path, window });
export const restoreBackup = (path: string) => invoke<BackupDone>("restore_backup", { path });
export const rollbackModule = (id: string) => invoke<InstalledModule>("rollback_module", { id });
export const checkModuleServers = (id: string) => invoke<ServerCheck[]>("check_module_servers", { id });
export const listCommands = () => inChat<CommandChoice[]>("list_commands").then(brandCommands);
export interface LoadedReport { contextFiles: { path: string; fromOutside: boolean }[]; tools: string[]; mcpTools: string[] }
export const loadedReport = (projectId?: string) => invoke<LoadedReport>("loaded_report", { projectId: projectId ?? null });
/** Instruction files from outside a folder that share one switch: the engine tells them apart by their name alone. `locked`: left out in the settings, everywhere. `inside`: the folder's own, which shares it. `given`: of several in one place the AI is given one. */
export interface OutsideText { id: string; on: boolean; locked: boolean; places: { path: string; inside: boolean; given: boolean }[] }
export const outsideTexts = (projectId: string) => invoke<OutsideText[]>("outside_texts", { projectId });
/** Holds from the next chat on, in this folder only. */
export const switchOutsideText = (projectId: string, id: string, on: boolean) => invoke<void>("switch_outside_text", { projectId, id, on });
export const openInTerminal = (projectId: string, sessionId: string) => invoke<void>("open_in_terminal", { projectId, sessionId });
export const needsModel = () => invoke<boolean>("needs_model");
/** The same of the chat that is asked (`inRun`), not of the one in front. */
export const needsModelHere = () => inChat<boolean>("needs_model");
export interface TodoTask { content: string; status: "pending" | "in_progress" | "completed" | "abandoned" }
export interface TodoPhase { name: string; tasks: TodoTask[] }
export interface SessionView {
  /** The chat the engine has open: a fork, or a typed /new, goes on in another. */
  sessionId?: string;
  model?: { provider: string; id: string; name?: string; contextWindow?: number | null; reasoning?: boolean };
  thinkingLevel?: string;
  configuredThinkingLevel?: string;
  thinkingLevels?: string[];
  isStreaming?: boolean;
  isCompacting?: boolean;
  /** Whether a full chat is summarised by itself; left out or `null` while the engine does not say. */
  autoCompactionEnabled?: boolean | null;
  messageCount?: number;
  queuedMessages?: { steering: string[]; followUp: string[] };
  /** Texts that alone mean "go on" (`goOnAlone`): the person can change them in the settings. */
  continueShortcuts?: string[];
  todoPhases?: TodoPhase[];
  planMode?: boolean | string | null;
  contextUsage?: { tokens: number | null; contextWindow: number; percent: number | null } | null;
  fastModeEnabled?: boolean;
  slowModeEnabled?: boolean;
  sessionName?: string;
}
export const sessionView = () => inChat<SessionView>("session_view");
export const setThinkingLevel = (level: string) => inChat<void>("set_thinking_level", { level });
export interface GlobalHit extends SearchHit { projectId: string; projectName: string }
export const searchAllSessions = (query: string) => invoke<GlobalHit[]>("search_all_sessions", { query });
export type PermissionMode = "auto" | "project" | "askAll" | "plan";
export const setPermissionMode = (mode: PermissionMode) => invoke<void>("set_permission_mode", { mode });
/** "Only talking" off: the host gives back what held before it. */
export const endTalk = () => invoke<void>("end_talk");
export const getPermissionMode = () => invoke<PermissionMode>("get_permission_mode");
export const setFastMode = (on: boolean) => inChat<void>("set_fast_mode", { on });
export const setSlowMode = (on: boolean) => inChat<boolean>("set_slow_mode", { on });
export const compactNow = () => inChat<void>("compact_now");
export interface SettingDef { type: "boolean" | "number" | "enum" | "string" | "array" | "record"; default: unknown; description: string; options?: string[] | null }
export const settingDefs = () => invoke<Record<string, SettingDef>>("setting_defs").then(brandDefs);
export const settingOverrides = () => invoke<Record<string, unknown>>("setting_overrides");
/** value null puts the setting back to its default */
export const changeSetting = (key: string, value: unknown) => invoke<void>("change_setting", { key, value });
export const lastReply = () => inChat<string | null>("last_reply");
export const sessionStats = () => inChat<Record<string, unknown>>("session_stats");
export const clearContext = () => inChat<void>("clear_context");
export const listSubagents = () => inChat<{ id: string; [k: string]: unknown }[]>("list_subagents");
export const stopHelper = (projectId: string, sessionId: string, id: string) => inChat<void>("stop_helper", { projectId, sessionId, id });
/** One helper's own chat, asked for only while it is open; null when nothing was written since `seen`. `entries` stand in the place of all lines from `from` on; `closed`: no more of it can be read, and why. */
export interface HelperChat { from: number; entries: HistoryEntry[]; seen: number; closed?: string }
export const helperChat = (id: string, seen: number) => inChat<HelperChat | null>("helper_chat", { id, seen });
export const stopAllHelpers = (projectId: string, sessionId: string) => inChat<void>("stop_all_helpers", { projectId, sessionId });
/** The AI's goal through the engine's own goal command: `create` (with the objective), `pause`, `resume` or `drop`. Refused while AI is paused or the licence has ended. */
/** Ticks a task of the AI's list or takes the tick away; without one the list is read again. `false`: the task is not there any more. */
/** What can be done with a task besides ticking it. */
export type TaskChange = "add" | "start" | "first" | "skip" | "reopen" | "remove";
export const taskList = (tick: { at: number; of: number; phase: string; text: string; done: boolean; change?: TaskChange } | null) => inChat<boolean>("task_list", { tick });
export const goalOp = (projectId: string, sessionId: string, op: "create" | "pause" | "resume" | "drop", objective?: string) => inChat<void>("goal_op", { projectId, sessionId, op, objective: objective ?? null });
export const cancelSubagent = (id: string) => inChat<boolean>("cancel_subagent", { id });
export const sessionOption = (name: string, value: unknown) => inChat<void>("session_option", { name, value });
export const abortRetry = () => inChat<void>("abort_retry");
export const abortCommand = () => inChat<void>("abort_command");
export const forkChat = () => inChat<void>("fork_chat");
export interface OwnSkill { name: string; scope: "user" | "project"; description: string }
export const ownSkills = (projectId: string) => invoke<OwnSkill[]>("own_skills", { projectId });
export const skillAdd = (projectId: string, scope: "user" | "project", folder: string) => invoke<string>("skill_add", { projectId, scope, folder });
export const skillRemove = (projectId: string, scope: "user" | "project", name: string) => invoke<void>("skill_remove", { projectId, scope, name });
export const mcpServers = (projectId: string) => invoke<import("./serversLogic").ServerRow[]>("mcp_servers", { projectId });
export const mcpAdd = (projectId: string, scope: "user" | "project", kind: "program" | "web", name: string, what: string) => invoke<void>("mcp_add", { projectId, scope, kind, name, what });
export const mcpSetEnabled = (projectId: string, scope: "user" | "project", name: string, on: boolean) => invoke<void>("mcp_set_enabled", { projectId, scope, name, on });
export const mcpRemove = (projectId: string, scope: "user" | "project", name: string) => invoke<void>("mcp_remove", { projectId, scope, name });
export const renameSession = (projectId: string, sessionId: string, title: string) => invoke<void>("rename_session", { projectId, sessionId, title });
export const deleteSession = (projectId: string, sessionId: string) => invoke<void>("delete_session", { projectId, sessionId });
export const pinSession = (projectId: string, sessionId: string, on: boolean) => invoke<void>("pin_session", { projectId, sessionId, on });
/** A saved chat's lines from its file, while the engine works on another one. */
export const readChat = (projectId: string, sessionId: string) => invoke<HistoryEntry[]>("read_chat", { projectId, sessionId });
/** A long chat's end alone, to stand on the screen while the whole is read; null where the chat is not long. Without it the whole is read as ever. */
export const readChatEnd = (projectId: string, sessionId: string) => invoke<HistoryEntry[] | null>("read_chat_end", { projectId, sessionId }).catch(orElse(null, "the whole chat is read next in any case"));
export const exportSessionHtml = (projectId: string, sessionId: string) => invoke<{ fileName: string; folder: string }>("export_session_html", { projectId, sessionId });
export const engineCommand = (name: string, params: Record<string, unknown> = {}) => inChat<unknown>("engine_command", { name, params }).then((answer) => {
  // A side question a usage limit kept from being sent: the chat says it in the words it has for a message.
  const stopped = name === "btw" ? (answer as { stopped?: string } | null)?.stopped : undefined;
  if (stopped) window.dispatchEvent(new CustomEvent("lios-limit", { detail: stopped }));
  return answer;
});
/** False until the engine's own browser, which its first step fetches, has arrived. */
export const browserIsHere = () => invoke<boolean>("browser_is_here");
/** Asks for the next message to be suggested; false where the host may not ask now. */
export const suggestNext = () => inChat<boolean>("suggest_next");
/** A known tool that is being fetched or has arrived (F16): end it, or take it away again. */
export const stopTool = () => inChat<void>("stop_tool");
export const removeTool = (what: string) => invoke<void>("remove_tool", { what });
export const engineCommandNames = () => invoke<string[]>("engine_command_names");

export interface TerminalChunk { data: number[]; exited: boolean }
/** Opens OMP's own terminal for a project. Output arrives on the callback until `exited` is true. */
export function terminalOpen(projectId: string, resume: string | null, cols: number, rows: number, onChunk: (c: TerminalChunk) => void): Promise<void> {
  const onData = new Channel<TerminalChunk>();
  onData.onmessage = onChunk;
  return invoke<void>("terminal_open", { projectId, resume, cols, rows, onData });
}
export const terminalWrite = (data: string) => invoke<void>("terminal_write", { data });
export const terminalResize = (cols: number, rows: number) => invoke<void>("terminal_resize", { cols, rows });
export const terminalClose = () => invoke<void>("terminal_close");

export type BrowserStatus = { enabled: boolean; registered: boolean; extensionDir: string | null; connected: boolean; chromeFound: boolean; ours: boolean };
export const browserStatus = () => invoke<BrowserStatus>("browser_status");
export const browserConnect = () => invoke<{ reused: boolean; message: string }>("browser_connect");
export const browserDisconnect = () => invoke<void>("browser_disconnect");
export const browserHideBar = () => invoke<string>("browser_hide_bar");

/** `isNew`: the last commit does not have it. `was`: its name there, when it was renamed. */
export type GitChange = { path: string; kind: string; staged: boolean; isNew: boolean; was: string | null };
export type GitStatus = { repo: boolean; branch: string | null; changes: GitChange[]; recent: string[] };
export const gitStatus = (projectId: string) => invoke<GitStatus>("git_status", { projectId });
export const gitDiff = (projectId: string, path: string, staged: boolean, untracked: boolean) => invoke<string>("git_diff", { projectId, path, staged, untracked });
export const gitStage = (projectId: string, paths: string[]) => invoke<void>("git_stage", { projectId, paths });
export const gitUnstage = (projectId: string, paths: string[]) => invoke<void>("git_unstage", { projectId, paths });
export const gitDiscard = (projectId: string, path: string) => invoke<void>("git_discard", { projectId, path });
/** The branches, and the copy of the repository elsewhere. `ahead`: commits only here; `behind`: only there, as far as was looked last. */
export interface GitElsewhere { remote: string | null; address: string | null; upstream: string | null; ahead: number; behind: number; branches: string[] }
export const gitElsewhere = (projectId: string) => invoke<GitElsewhere>("git_elsewhere", { projectId });
export const gitLook = (projectId: string) => invoke<void>("git_look", { projectId });
export const gitGet = (projectId: string) => invoke<void>("git_get", { projectId });
export const gitSend = (projectId: string, commits: number) => invoke<void>("git_send", { projectId, commits });
export const gitBranch = (projectId: string, name: string, isNew: boolean) => invoke<void>("git_branch", { projectId, name, new: isNew });
export const gitCommit = (projectId: string, message: string, amend: boolean) => invoke<string>("git_commit", { projectId, message, amend });
export const searchFiles = (projectId: string, query: string) => invoke<string[]>("search_files", { projectId, query });
/** Files with the typed words inside them; `words` is the place found. */
export const searchInside = (projectId: string, query: string) => invoke<{ found: { path: string; words: string }[]; all: boolean; locked?: string[]; pictures?: string[] }>("search_inside", { projectId, query });
export const requestMicrophone = () => invoke<"granted" | "denied">("request_microphone");
export const openMicrophoneSettings = () => invoke<void>("open_microphone_settings");
export const canUndoChange = (id: string, callId: string) => invoke<boolean>("can_undo_change", { id, callId });
export const canUndoFileChange = (callId: string) => invoke<boolean>("can_undo_file_change", { callId });
/** What an Undo came to: put back (`kept`: where the person's own later version is), nothing to undo, or changed since then, so the person is asked first. */
export type Undone = { state: "done"; kept: string[] } | { state: "nothing" } | { state: "changedSince"; what: string };
export const undoFileChange = (callId: string, sure: boolean) => invoke<Undone>("undo_file_change", { callId, sure });
export const undoLastChange = (id: string, callId: string, sure: boolean) => invoke<Undone>("undo_last_change", { id, callId, sure });

/** What a connected Company lets the AI do, in the host's own plain words. */
export interface CompanyItem { what: string; can: string; changesWaitForApproval: boolean }
export interface CompanyConnected { id: string; companyName: string; connectionName: string; actsAs: string; access: string; canChange: boolean; expiresAt: string | null; items: CompanyItem[]; missing: string | null }
/** A sentence and the next step, never a code or a server answer. `kind` only tunes the tone. */
export interface CompanyProblem { kind: "ended" | "unreachable" | "older" | "waiting" | "other"; text: string; nextStep: string }
export const connectCompany = (code: string) => invoke<CompanyConnected>("connect_company", { code });
export const listCompany = () => invoke<CompanyConnected[]>("list_company");
export const checkCompany = (id: string) => invoke<CompanyConnected>("check_company", { id });
export const disconnectCompany = (id: string) => invoke<void>("disconnect_company", { id });

import type { AddEvent, Available } from "./suiteDirectory";
/** `allowOlder` (Developer mode) lists a directory version lower than the one already seen, so it can be reinstalled on purpose. */
export const listAvailableSuites = (allowOlder = false) => invoke<Available>("list_available_suites", { allowOlder });
/** Adds (or, with `allowOlder`, reinstalls an older) Suite from the directory; progress arrives on the callback. */
export function addSuite(id: string, onProgress: (e: AddEvent) => void, allowOlder = false): Promise<void> {
  const channel = new Channel<AddEvent>();
  channel.onmessage = onProgress;
  return invoke<void>("add_suite", { id, onProgress: channel, allowOlder });
}
export const cancelAdd = (id: string) => invoke<void>("cancel_add", { id });
export function updateSuite(id: string, onProgress: (e: AddEvent) => void): Promise<void> {
  const channel = new Channel<AddEvent>();
  channel.onmessage = onProgress;
  return invoke<void>("update_suite", { id, onProgress: channel });
}
/** Keeps the person's data unless `deleteData`; deleting saves a backup zip first and returns where it is. */
export const removeSuite = (id: string, deleteData: boolean) => invoke<{ backupPath: string | null }>("remove_suite", { id, deleteData });
import type { RegistrySettingsView } from "./suiteDirectory";
export const getRegistrySettings = () => invoke<RegistrySettingsView>("get_registry_settings");
/** Saves the Suite directory address and (developer builds only) the trust file. */
export const setRegistrySettings = (url: string, trustPath: string) => invoke<RegistrySettingsView>("set_registry_settings", { url, trustPath });

import type { ChatControlsView, ToolPayload } from "./steps";
/** Settings > Chat. What the host says applies to this workspace (an administrator may turn the AI's thinking off). */
export const getDeveloperAccess = () => invoke<{ allowed: boolean; forbiddenByAdmin: boolean }>("get_developer_access");
export const setDeveloperMode = (on: boolean) => invoke<boolean>("set_developer_mode", { on });
/** Writes the support file to the person's Downloads folder and says where (by its name). */
/** Once per start: whether LiOS-Surf was closed properly the last time. */
export const lastCloseFailed = () => invoke<boolean>("last_close_failed");
export const updatesSetUp = () => invoke<boolean>("updates_set_up");
export const checkUpdate = () => invoke<string | null>("check_update");
export const fetchUpdate = () => invoke<void>("fetch_update");
export const installUpdate = () => invoke<void>("install_update");
export const makeSupportBundle = () => invoke<{ fileName: string; folder: string }>("make_support_bundle");
import type { UsageLimitView } from "./usageLimitLogic";
/** The AI usage limit (design note R), in whole cents. `session` is the chat whose own raised level counts; null is the workspace's. */
export const getUsageLimit = (projectId: string, sessionId: string | null) => invoke<UsageLimitView>("get_usage_limit", { projectId, sessionId });
export const setUsageLimit = (projectId: string, warnCents: number | null, stopCents: number | null, stopRequests: number | null, runMinutes: number | null) => invoke<UsageLimitView>("set_usage_limit", { projectId, warnCents, stopCents, stopRequests, runMinutes });
/** "Raise the limit for this chat": the host raises it (never past an administrator's ceiling); the caller then reopens the same chat. */
export const raiseUsageLimit = (projectId: string, sessionId: string) => invoke<UsageLimitView>("raise_usage_limit", { projectId, sessionId });
export const getChatControls = (projectId: string) => invoke<ChatControlsView>("get_chat_controls", { projectId });

export interface AboutInfo { name: string; version: string; build?: string | null; /** "0.1.0, build 17, abc1234": which build this is. */ buildNumber?: string; dataKey?: string }
export interface SetupLine { id: string; ok: boolean; text: string }
export const checkMySetup = (projectId: string | null) => invoke<SetupLine[]>("check_my_setup", { projectId });
/** The computer saves its battery just now. */
export const savesBattery = () => invoke<boolean>("saves_battery");
export const aboutInfo = () => invoke<AboutInfo>("about_info");
export const readLegalNotices = () => invoke<string>("read_legal_notices");

/** A page a Suite brings for a screen (row 5.1): `title` is the tab's name, `url` where the sandboxed frame loads it from. */
export interface PanelInfo { suiteId: string; suite: string; screenId: string; title: string; url: string; /** An app's own page (app_suite.rs). */ app?: boolean }
/** What an app's page asks of the window: a file to save, show or print, or a paper to print. Answers a sentence for the person, or "". */
export const appHand = (kind: string, name: string, title: string, bytes: Uint8Array) => invoke<string>("app_hand", bytes, { headers: { "lios-kind": kind, "lios-name": encodeURIComponent(name), "lios-title": encodeURIComponent(title) } });
export const appLink = (address: string) => invoke<void>("app_link", { address });
/** What the host answers a page: the Suite's words, or the plain sentence saying why nothing was done. */
export interface PanelAnswer { ok: boolean; text: string; data?: unknown }
export const listPanels = () => invoke<PanelInfo[]>("list_panels");
export const panelCall = (suite: string, screen: string, tool: string, args: Record<string, unknown>) => invoke<PanelAnswer>("panel_call", { suite, screen, tool, args });
/** A change a page asked for needs the person's yes: the host raises the same card the AI's changes use. */
export async function onPanelDialog(open: (p: { id: string; dialog: Dialog }) => void, close: (id: string) => void): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event");
  const a = await listen<{ id: string; dialog: Dialog }>("panel-dialog", (e) => open(e.payload));
  const b = await listen<{ id: string }>("panel-dialog-closed", (e) => close(e.payload.id));
  return () => { a(); b(); };
}

/** What a project folder starts or loosens by itself (row 16-15), each line in words for the person. `docs/ui-needs/folder-trust.md` says what the screen does with it. */
export interface FolderLine { kind: "programs" | "servers" | "codeCheckers" | "rules" | "settings" | "instructions" | "environment" | "words"; count: number; words: string; files: string[] }
export type FolderChoice = "without" | "trust";
/** `ask`: put the question. `changed`: there was a choice, and the files are other ones now. `tooMuch`: we could not watch all of it, now or ever, so a yes is good for one chat. No choice yet: chats open without the folder's things. */
export interface FolderSettings { lines: FolderLine[]; fingerprint: string; choice: FolderChoice | null; changed: boolean; ask: boolean; once: boolean; tooMuch: boolean; wordsOn?: boolean | null }
export const folderSettings = (projectId: string) => invoke<FolderSettings>("folder_settings", { projectId });
/** `trust` is taken only with a real press on the list that was asked for with `folderSettings` (pressFor). Holds from the next start of a chat in this folder: start or reopen the chat afterwards. Fails with a plain sentence when the files changed meanwhile. */
export const chooseFolderSettings = (projectId: string, choice: FolderChoice, fingerprint: string, press?: Press | null) => invoke<FolderSettings>("choose_folder_settings", { projectId, choice, fingerprint, press });

// Commands that go on in the background (docs/ui-needs/running-commands.md)
/** A command of the AI that still runs, also after Stop. A full list arrives in each `running` event; `id` is only passed back to end it. */
export interface RunningCommand { id: string; command: string }
/** What became of it; a rejection says in plain words why it is not known or not ended. */
/** Asks for the last lines this command printed (`runningLines`, masked, at most once a second) until the way back is called; it goes to the same chat, also
 *  when another one is on the screen by then. One command at a time: the last one asked for. */
export function watchCommand(id: string, failed: (why: unknown) => void): () => void {
  const run = openRun, wish = (of: string | null) => invoke<void>("watch_command", { id: of, run });
  wish(id).catch(failed);
  return () => { wish(null).catch(quiet("the chat has ended, and nothing is read for it any more")); };
}
export const modelAnswers = () => inChat<boolean>("model_answers");
export const endCommand = (id: string) => inChat<"ended" | "alreadyFinished">("end_command", { id });

/** The last time the open chat went on with another account of a provider; `from` and `to` are the ids of `accountList`, `at` milliseconds since 1970. */
export interface AccountMove { provider: string; from: number; to: number; at: number }
export const accountMoved = () => inChat<AccountMove | null>("account_moved");

/** Quit was pressed while so many chats are at work (src-tauri/src/background.rs). The answer is one of the two under it. */
export async function onQuitAsked(asked: (chats: number, job: string | null) => void): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ chats: number; job: string | null }>("quit-asked", (e) => asked(e.payload.chats, e.payload.job));
}
export const quitNow = () => invoke<void>("quit_now");
export const quitNot = () => invoke<void>("quit_not");

/** "Plan first" (crates/lios-engine/src/plan_first.rs): nothing is changed until it is off again. */
/** The chat of this run, before its first message, is the valuation run of this sheet (screen id) and stops after so many requests. */
export const valuationRun = (run: number, sheet: string, cells: string, requests: number) => invoke<void>("valuation_run", { run, sheet, cells, requests });
export const setPlanFirst = (on: boolean) => invoke<void>("set_plan_first", { on });
export const getPlanFirst = () => invoke<boolean>("get_plan_first");

/** `/tan`: a copy of this chat after its last whole answer, named after the job; the number of the copy. It is opened beside this one and given the words. */
export const copyBeside = (projectId: string, sessionId: string, name: string) => invoke<string>("copy_beside", { projectId, sessionId, name });

/** One note of an AI that reads along. `severity`: how much it matters to it; `advisor`: its name, if it was given one. */
export interface Advice { text: string; severity?: "nit" | "concern" | "blocker"; advisor?: string }

// ---- What other AI programs on this computer were told and given (src/BringSettings.tsx)

export type SettingKind = "instructions" | "skill" | "command" | "server";
/** `here`: something with that name is already here. `blocked`: why it cannot come. `runs`: the start line of a tool server, the programs in a skill. `keys`: names of keys to type in again. `leftOut`: what stays behind and has no field here. `off`: it comes switched off. */
export interface OtherSetting { kind: SettingKind; name: string; says: string; here: boolean; blocked: string | null; runs: string[]; keys: string[]; leftOut: string[]; off: boolean }
/** `hidden`: something in it looked like a key and is hidden in the copy. */
export interface BroughtSetting { name: string; keys: string[]; leftOut: string[]; off: boolean; hidden: boolean }
export const otherSettingsPrograms = () => invoke<string[]>("other_settings_programs");
export const otherSettings = (source: string) => invoke<OtherSetting[]>("other_settings", { source });
export const bringSetting = (source: string, kind: SettingKind, name: string) => invoke<BroughtSetting>("bring_setting", { source, kind, name });

// ---- The person's own helpers (src/OwnHelpers.tsx)

/** `all`: what the AI in the chat may do; `looks`: it changes nothing; `own`: a list of tools that somebody wrote into the file. */
export type HelperReach = "all" | "looks" | "own";
export interface HelperWords { name: string; description: string; words: string; reach: HelperReach }
/** `mark`: which text of the file this is; an answer for an older one is refused. `kept`: what else the file sets, by name. `problem`: why the AI does not know it, or why it is not changed here. */
export interface OwnHelper extends HelperWords { file: string; tools: string[]; kept: string[]; mark: string; problem: string | null }
const seen = (was: OwnHelper) => ({ file: was.file, mark: was.mark });
export const ownHelpers = () => invoke<OwnHelper[]>("own_helpers");
export const saveOwnHelper = (was: OwnHelper | null, typed: HelperWords) => invoke<OwnHelper>("save_own_helper", { was: was && seen(was), typed });
/** Into the computer's Trash. */
export const removeOwnHelper = (was: OwnHelper) => invoke<void>("remove_own_helper", { was: seen(was) });

/* Saved jobs (`src/jobs`, crates/lios-engine/src/saved_jobs.rs). Words only: a job gives no permission. */
export interface JobInput { label: string; value: string }
export interface SavedJob { id: string; title: string; instructions: string; /** Written after reading text from outside: runs begin marked. */ from?: string | null; inputs: JobInput[]; /** Kinds of steps in plain words. */ tools: string[]; result: string; projectId: string; /** Milliseconds. */ createdAt: number; lastRunAt: number | null; lastSessionId: string | null; lastFailed: boolean; /** The last finished run, in millionths of a dollar at list price. */ lastCostMicro?: number | null; /** "At this time each day": minutes since midnight, local; none = by hand. */ dailyAt?: number | null; /** Kept by the host: the day it last ran by its time or was skipped, why it was skipped, whether the last run was by time, when the time was set. */ timedDay?: string | null; notRun?: string | null; ranByTime?: boolean; timedFrom?: number | null; /** Told by the host from its log of runs: the last run was cut off when the program closed; times without a run in 14 days. */ cutOff?: boolean; missed?: number
  /** Only on a draft: what was said after the first message. Not saved. */ later?: string[] }
export const savedJobs = () => invoke<SavedJob[]>("saved_jobs");
export const saveJob = (job: SavedJob) => invoke<SavedJob>("save_job", { job });
export const markJobRun = (id: string, at: number | null, sessionId: string | null, failed: boolean, costMicro: number | null = null, over = false) => invoke<void>("mark_job_run", { id, over, at, sessionId, failed, costMicro });
export const deleteJob = (id: string) => invoke<void>("delete_job", { id });
export const markJobMissed = (id: string, days: string[], why: string) => invoke<void>("mark_job_missed", { id, days, why });
export const markJobTimed = (id: string, day: string, notRun: string | null) => invoke<void>("mark_job_timed", { id, day, notRun });
/** "Stop for the night after $": one level in cents for all jobs run by their time. */
export const nightStop = () => invoke<number | null>("night_stop");
export const setNightStop = (cents: number | null) => invoke<void>("set_night_stop", { cents });
/** Closes the app the ordinary way (what is at work is asked about) and opens it again. */
export const restartApp = () => invoke<void>("restart_app");

// Notices of the computer (src-tauri/src/notices.rs). `none`: there are none here, the sign on the icon stays the only one.
export type NoticeState = "ok" | "unasked" | "refused" | "cannot" | "none";
export const showNotice = (key: string, text: string) => invoke<NoticeState>("notice_show", { key, text });
export const noticeState = () => invoke<NoticeState>("notice_state");
export const clearNotices = (keys: string[]) => invoke<void>("notice_clear", { keys });
/** A notice was clicked: its key. */
export async function onNotice(to: (key: string) => void): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<string>("lios-notice", (e) => to(e.payload));
}
