import { devAccess, devView } from "./devView";
import { errorWords, noticeWords } from "./engineWords";
import { ux } from "./uxText";
import { thinkingNotice, withSessionChange } from "./composerLogic";
import type { Pending } from "./Dialogs";
import { applyExtra, NO_EXTRAS, type Extras } from "./extrasLogic";
import { isActive, NO_HELPERS, type HelpersState } from "./helpersLogic";
import type { Advice, Attachment, HistoryEntry, SessionView, UiEvent } from "./ipc";
import { NO_PLAN } from "./planLogic";
import { withRunning, type LastLines, type Running } from "./chat/Running";
import { activityOf, mergeView, withThinking, withToolDraft, withToolStart, type ModuleName, type StepTool } from "./steps";
import { settleAssistant, withAnswer } from "./liveTurn";
import type { ShellRun } from "./Extras";
import type { TurnTook } from "./ipc";
import { answerOfTurn } from "./turnTook";
import { endedLine, refusalLine } from "./chatLines";

export type Tool = StepTool & { callId: string };
export interface Turn { id: number; /** On the first line of a chat of which only the end is here yet. */ partial?: true; /** The line a turn left that failed or was stopped: it can be tried again. */ unfinished?: true; /** The answer of a turn the engine began by itself. */ byItself?: true; /** What a typed command answered. */ report?: boolean; role: "user" | "assistant" | "notice" | "tool" | "thinking" | "usage" | "limit" | "note" | "shell" | "picture" | "advice"; /** What the AI that reads along said (AdviceCard.tsx). */ advice?: Advice[]; /** A picture the AI made. */ image?: { mimeType: string; data: string }; /** Pictures the person sent with these words. */ sent?: { mimeType: string; data: string }[]; /** The message of the engine these words belong to. */ messageId?: string | null; note?: { tone: string; source: string; detail?: string; /** A button to choose another AI stands with it. */ chooseAi?: boolean; limit?: boolean }; shell?: ShellRun; text: string; footer?: string; live?: boolean; tool?: Tool; queued?: boolean; took?: TurnTook; startedAt?: number }
export type Phase = "idle" | "starting" | "ready" | "busy" | "failed" | "setup";

/** Everything the window knows of one chat. Whatever belongs to the app, a folder or the panes is not in here. */
export interface Chat {
  sessionId: string | null;
  turns: Turn[];
  phase: Phase;
  /** What the AI is doing right now; null when idle. */ activity: string | null;
  /** When the engine began the turn now running. */ turnStart: number;
  /** When the engine last said anything of the turn: after a while of silence the waiting line says so. */ heard: number;
  /** When Send was pressed for the turn now running (set before the engine says anything); null when no turn runs. */ runSince: number | null;
  /** The cards that wait for an answer. */ pending: Pending[];
  /** When its last turn ended in this window; null while none has. */ turnEnded: number | null;
  /** Begun in this window: its file, and with it its entry in the list, comes only with its first answer. */ isNew: boolean;
  /** The person skipped the question the turn ended on. */ skippedAsk: boolean;
  queue: { steering: string[]; followUp: string[] };
  /** The footer: model, thinking level, name. */ view: SessionView | null;
  /** The last thinking level heard of, so a change is told once. */ thinking: string | undefined;
  helpers: HelpersState;
  team: boolean;
  /** Commands of the AI that go on in the background, also after its turn. */ running: Running[];
  /** What the one of them printed last whose row is open. */ lastLines: LastLines | null;
  plan: typeof NO_PLAN;
  /** What an extension put on the screen (status, widgets, title), a page it wants opened, and the side question. */ extras: Extras;
  /** Bumped after each finished turn so the header chip re-reads the chat's use from the engine. */ usageTick: number;
  /** Woken too often by other chats: it waits for a word of the person. */ held: boolean;
  summarizing: boolean;
  /** The AI ended by itself, not by us: the chat can be opened again. */ ended: boolean;
  /** Paused, and the engine has not yet said that it stopped. */ stopping: boolean;
  /** A turn of the AI runs, whoever began it. */ turning: boolean;
  /** It goes round by /loop. */ looping?: boolean;
  /** Suites whose tools have not come up yet, and those that did not in time. */ waitingFor: string[]; modulesLate: string[] | null;
}
export const NO_QUEUE: Chat["queue"] = { steering: [], followUp: [] };
export const NEW_CHAT: Chat = {
  sessionId: null, turns: [], phase: "idle", activity: null, turnStart: 0, heard: 0, runSince: null, pending: [], skippedAsk: false, queue: NO_QUEUE, view: null, thinking: undefined,
  helpers: NO_HELPERS, team: false, running: [], lastLines: null, plan: NO_PLAN, extras: NO_EXTRAS, usageTick: 0, held: false, summarizing: false, ended: false, stopping: false, turning: false, waitingFor: [], modulesLate: null, turnEnded: null, isNew: false,
};

let lastId = 0;
/** A number no other line of any chat has. */
export const turnId = () => ++lastId;
export const line = (role: Turn["role"], text: string, more?: Partial<Turn>): Turn => ({ id: turnId(), role, text, ...more });

/** What the AI that reads along told the AI of this chat: one card for all it said at once. */
const adviceLine = (notes: Advice[]): Turn[] => (notes.length ? [line("advice", "", { advice: notes })] : []);

/** A saved conversation as turns: messages as before, each saved step as a finished (or failed) step row. */
/** A message of another chat, marked with its name. */
export const peerLine = (from: string, text: string): string => `From ${from}: ${text}`;

export function turnsFromHistory(entries: HistoryEntry[], opened = false): Turn[] {
  // Only a chat that was just opened can say its last turn never finished: while one is read or running, the answer may still be coming.
  return entries.filter((h) => opened || h.role !== "ended").flatMap((h) => h.role === "peer" ? line("notice", peerLine(h.from ?? "", h.text)) : h.role === "advice" ? adviceLine((h.view as { notes?: Advice[] } | null)?.notes ?? []) : h.role === "ended" && h.failed && h.text && !raw()
    ? [failed(h.text)]
    : h.role === "ended"
    ? line(h.failed ? "note" : "notice", h.failed ? h.text || "The last answer broke off." : "The last answer was not finished. A step that was running then may already have done its work.", { unfinished: true, ...(h.failed ? { note: { tone: "error" as const, source: "error" } } : {}) })
    : h.role === "tool"
    ? line("tool", "", { tool: { callId: h.toolId ?? `h${turnId()}`, name: h.text, intent: null, view: h.view, images: h.images, state: h.failed ? "failed" : "done", sources: h.sources } })
    : line(h.role, h.text, { footer: h.footer, took: h.took, ...(h.role === "user" ? { sent: h.images?.length ? h.images : undefined } : { image: h.images?.[0] }) }));
}

/** What a chat's file said while its engine was starting, as it came and as it was drawn. */
export interface ReadLines { entries: HistoryEntry[]; turns: Turn[] }

/** The engine's own history in place of what was read. A line that says the same stays the very same turn, and one that changed keeps its number: nothing is
 *  drawn twice, opened steps stay open and the place in the chat does not move. */
export function settled(read: ReadLines | null, history: HistoryEntry[]): Turn[] {
  if (!read) return turnsFromHistory(history, true);
  const turns = turnsFromHistory(history, true).map((now, k) => {
    const was = read.turns[k];
    if (!was || was.role !== now.role) return now;
    return read.entries[k] === history[k] || JSON.stringify(read.entries[k]) === JSON.stringify(history[k]) ? was : { ...now, id: was.id };
  });
  return turns.length === read.turns.length && turns.every((t, k) => t === read.turns[k]) ? read.turns : turns;
}

/** The chat with one field changed, as a state setter does it. */
export function withField<K extends keyof Chat>(chat: Chat, key: K, to: Chat[K] | ((was: Chat[K]) => Chat[K])): Chat {
  const next = typeof to === "function" ? (to as (was: Chat[K]) => Chat[K])(chat[key]) : to;
  if (next === chat[key]) return chat;
  return key === "view" ? withView(chat, next as SessionView | null) : { ...chat, [key]: next };
}
/** The engine may have gone on in another chat (a fork, a typed /new): the open chat is the one it says. */
const withView = (chat: Chat, view: SessionView | null): Chat => ({ ...chat, view, sessionId: (chat.sessionId && view?.sessionId) || chat.sessionId, thinking: view?.thinkingLevel || chat.thinking });

/** A state setter for each field the window itself changes. */
export function chatSetters(setChat: (to: (chat: Chat) => Chat) => void) {
  const field = <K extends keyof Chat>(key: K) => (to: Chat[K] | ((was: Chat[K]) => Chat[K])) => setChat((chat) => withField(chat, key, to));
  return {
    setSessionId: field("sessionId"), setTurns: field("turns"), setPhase: field("phase"), setRunSince: field("runSince"), setPending: field("pending"), setQueue: field("queue"), setView: field("view"),
    setTeam: field("team"), setExtras: field("extras"), setSummarizing: field("summarizing"), setWaitingFor: field("waitingFor"), setModulesLate: field("modulesLate"), setSkippedAsk: field("skippedAsk"), setEnded: field("ended"), setStopping: field("stopping"), setIsNew: field("isNew"),
  };
}

/** The chat while another conversation is opened in its place. */
export const opening = (chat: Chat): Chat => ({ ...chat, phase: "starting", activity: null, turns: [], extras: NO_EXTRAS, helpers: NO_HELPERS, running: [], lastLines: null, plan: NO_PLAN, sessionId: null, ended: false, stopping: false, held: false, turning: false, turnEnded: null, isNew: false, looping: false });

const OF_THE_TURN: ReadonlySet<UiEvent["kind"]> = new Set(["agentStart", "assistantDelta", "thinkingDelta", "toolDraft", "toolStart", "toolUpdate", "toolEnd", "working"]);

/** One event of the engine or the host, applied to the chat it belongs to. What an event does outside the chat (a file shown, a view read again) is App's. */
export function chatEvent(was: Chat, event: UiEvent, modules: ModuleName[], now: number = Date.now()): Chat {
  const chat = OF_THE_TURN.has(event.kind) ? { ...was, heard: now } : was;
  const say = (...lines: Turn[]): Chat => ({ ...chat, turns: [...chat.turns, ...lines] });
  const eachTool = (id: string, to: (tool: Tool) => Tool) => chat.turns.map((t) => (t.tool?.callId === id ? { ...t, tool: to(t.tool) } : t));
  switch (event.kind) {
    case "loop": return { ...chat, looping: event.state !== null };
    case "agentStart": return { ...chat, turnStart: now, activity: "Thinking…", turning: true };
    case "peerMessage": return say(line("notice", peerLine(event.from, event.text)));
    case "held": return event.on ? { ...say(line("notice", ux.heldWoken)), held: true } : { ...chat, held: false };
    case "agentYielded":
      // The run paused but is not over: the live status stays on (a background job's result or the turn's result ends it).
      return event.awaitingBackgroundWork ? { ...chat, activity: "Waiting for background work…", turning: false } : { ...chat, turning: false };
    case "agentEnd": return { ...chat, activity: null, turning: false, turnEnded: now, turns: withoutTurning(chat.turns) };
    case "turnTook": {
      const at = answerOfTurn(chat.turns), took = { elapsedMs: event.elapsedMs, input: event.input, output: event.output, cost: event.cost };
      return at < 0 ? chat : { ...chat, turns: chat.turns.map((t, k) => (k === at ? { ...t, took } : t)) };
    }
    case "answerFooter": {
      // The host's own line about who worked out the figures (rule R12); it goes under the answer that just ended.
      const at = chat.turns.map((t) => t.role).lastIndexOf("assistant");
      return at < 0 ? chat : { ...chat, turns: chat.turns.map((t, k) => (k === at ? { ...t, footer: event.text } : t)) };
    }
    case "assistantDelta": return { ...chat, activity: "Writing the answer…", turns: withAnswer(chat.turns, event.text, event.messageId, turnId()) };
    case "picture": return { ...chat, turns: [...settleAssistant(chat.turns), line("picture", "", { image: event.image })] };
    case "thinkingDelta": return { ...chat, activity: "Thinking…", turns: withThinking(settleAssistant(chat.turns), event.text, turnId(), now) };
    case "toolDraft": return { ...chat, activity: activityOf({ name: event.name, intent: null }, modules), turns: withToolDraft(chat.turns, event, turnId(), now) };
    case "toolStart": return { ...chat, activity: activityOf(event, modules), turns: withToolStart(chat.turns, event, turnId(), now) };
    case "helperSources": {
      // To the job's own step (else the newest step), after the person's last words: counted with that answer.
      const from = chat.turns.findLastIndex((t) => t.role === "user"), job = chat.turns.findLastIndex((t, i) => i > from && t.tool?.name === "task"), at = job >= 0 ? job : chat.turns.findLastIndex((t, i) => i > from && !!t.tool);
      if (at < 0) return chat;
      const tool = chat.turns[at].tool!, had = new Set((tool.sources ?? []).map((s) => s.url)), fresh = event.sources.filter((s) => !had.has(s.url));
      return { ...chat, turns: chat.turns.map((t, i) => (i === at ? { ...t, tool: { ...tool, sources: [...(tool.sources ?? []), ...fresh], helperPages: true } } : t)) };
    }
    case "toolUpdate": return { ...chat, turns: eachTool(event.id, (tool) => ({ ...tool, view: mergeView(tool.view, event.view) })) };
    case "toolEnd":
      // The late end of a step whose run is over sets nothing to work again.
      return { ...chat, activity: chat.turns.some((t) => t.tool?.callId === event.id && t.tool.lost) ? chat.activity : "Thinking…", turns: eachTool(event.id, (tool) => ({ ...tool, lost: undefined, view: mergeView(tool.view, event.view), sources: event.sources, images: event.images, state: event.isError ? "failed" : "done", ms: tool.startedAt ? now - tool.startedAt : undefined })) };
    case "usage": return { ...chat, usageTick: chat.usageTick + 1 }; // the spend chip follows the turn
    case "queue": {
      const empty = event.steering.length + event.followUp.length === 0;
      return { ...chat, queue: { steering: event.steering, followUp: event.followUp }, turns: !empty ? given(chat, [...event.steering, ...event.followUp]) : chat.turns.some((t) => t.queued) ? chat.turns.map((t) => (t.queued ? { ...t, queued: false } : t)) : chat.turns };
    }
    case "sessionChanged": {
      const note = thinkingNotice(chat.thinking, event.thinkingLevel), seen = withView(chat, withSessionChange(chat.view, event));
      return { ...seen, thinking: event.thinkingLevel || seen.thinking, turns: note ? [...chat.turns, line("notice", note)] : chat.turns };
    }
    case "commandOutput": return say(line("notice", event.text, { report: true }));
    case "helpers": return { ...chat, helpers: { list: event.helpers, at: now } };
    case "running": return { ...chat, running: withRunning(chat.running, event.commands, now) };
    case "runningLines": return { ...chat, lastLines: { id: event.id, lines: event.lines } };
    // The engine clears a finished list long after the last step: nothing else says so to the line under the message box, which counts the tasks of the view.
    case "plan": return { ...chat, plan: event.plan, view: event.plan.steps.length === 0 && chat.view?.todoPhases?.length ? { ...chat.view, todoPhases: [] } : chat.view };
    case "changed": return say(line("notice", `Changed in ${event.suite}: ${event.text}`));
    case "decision": {
      // A refusal by the host (a licence that has ended, Pause AI) is the host's own sentence: shown here whatever the AI says.
      const refused = refusalLine(event);
      return refused ? say(line("notice", refused)) : chat;
    }
    case "dialog": return { ...chat, pending: [...chat.pending, { id: event.id, dialog: event.dialog, at: now, run: (event as { run?: number }).run }] };
    case "dialogClosed": return { ...chat, pending: chat.pending.filter((p) => p.id !== event.id) };
    // A turn the engine began by itself (a helper has finished) has no result of its own: here its answer is complete.
    case "sessionSettled": return { ...chat, activity: null, turning: false, turnEnded: now, turns: chat.turns.map((t) => (t.live ? { ...t, live: false, byItself: t.role === "assistant" || undefined } : t)) };
    case "promptResult": {
      // Without an id it is the host's own word about a message that never went out; a run the AI began by itself may be going on.
      const over: Chat = { ...chat, usageTick: chat.usageTick + 1, turnEnded: now, runSince: null, pending: [], queue: NO_QUEUE, activity: null, extras: atRest(chat.extras), skippedAsk: false, turns: (event.id === null ? withoutUnsent(chat.turns) : withoutTurning(withoutUnsent(chat.turns))).map((t) => (t.live ? { ...t, live: false } : t)) };
      const end = ending(event, chat.skippedAsk);
      return end ? { ...over, turns: [...over.turns, end] } : over;
    }
    case "usageWarning": return say(line("limit", "warn"));
    case "notice": return say(line("notice", event.message));
    case "advice": return { ...chat, turns: [...chat.turns, ...adviceLine(event.notes)] };
    case "note": {
      const note = line("note", event.text, { note: { tone: event.tone, source: event.source, detail: event.detail } }), last = chat.turns.length - 1;
      return event.replaces && chat.turns[last]?.note?.source === event.source ? { ...chat, turns: [...chat.turns.slice(0, last), note] } : say(note);
    }
    // The engine's own line is told in our words, once for each thing until the person speaks again (engineWords.ts).
    case "progress": {
      const said = raw() ? "as-is" : noticeWords(event.message, event.level);
      if (said === "as-is") return say(line("note", event.message, { note: { tone: event.level ?? "info", source: "notify" } }));
      if (!said || chat.turns.slice(chat.turns.map((t) => t.role).lastIndexOf("user") + 1).some((t) => t.text === said.text)) return chat;
      return say(line("note", said.text, { note: { tone: said.tone, source: "engine", detail: event.message, chooseAi: said.chooseAi } }));
    }
    // A step that was running ends with the program: how far it came is not known, so it is not "done".
    case "closed": return { ...chat, turns: withoutTurning(chat.turns).map((t) => (t.tool?.state === "running" ? { ...t, tool: { ...t.tool, state: "failed" as const } } : t)), activity: null, turning: false, held: false, pending: [], running: [], extras: atRest(chat.extras), phase: chat.phase === "failed" || chat.phase === "setup" ? chat.phase : "idle" };
    default: { const extras = applyExtra(chat.extras, event, now); return extras ? { ...chat, extras } : chat; }
  }
}

/** The chat once some of the messages that waited wait no longer: for each the oldest line with its words. One just sent, which the engine has not named yet, still waits. */
function given(chat: Chat, waiting: string[]): Turn[] {
  const left = [...waiting], gone = [...chat.queue.steering, ...chat.queue.followUp].filter((m) => { const at = left.indexOf(m); if (at >= 0) left.splice(at, 1); return at < 0; });
  return gone.length === 0 ? chat.turns : chat.turns.map((t) => { const at = t.queued ? gone.indexOf(t.text) : -1; if (at < 0) return t; gone.splice(at, 1); return { ...t, queued: false }; });
}

/** A step the AI was still writing when the turn ended never ran: it goes, as in the engine's own window (event-controller.ts 3100). */
const withoutUnsent = (turns: Turn[]): Turn[] => (turns.some(unsent) ? turns.filter((t) => !unsent(t)) : turns);
const unsent = (t: Turn): boolean => t.tool?.state === "running" && t.tool.view == null;
/** No step outlives its run (what goes on in the background ended its step when it began): one that still turns lost its end on the way. */
const withoutTurning = (turns: Turn[]): Turn[] => (turns.some(turning) ? turns.map((t) => (turning(t) ? { ...t, tool: { ...t.tool!, state: "failed" as const, lost: true as const } } : t)) : turns);
const turning = (t: Turn): boolean => t.tool?.state === "running" && t.tool.view != null;


/** The chat without a message that was turned away at the usage limit before anything came of it: its words go back into the box. Null when the AI did
 *  something for it. */
export function unanswered(turns: Turn[], message: string): Turn[] | null {
  const at = turns.map((t) => t.role === "user" && t.text === message).lastIndexOf(true);
  return at < 0 || turns.slice(at + 1).some((t) => ["assistant", "tool", "thinking"].includes(t.role)) ? null : turns.filter((_, i) => i !== at);
}

/** The chat without messages that waited and went back into the box: for each, its newest line. */
export function withoutMessages(turns: Turn[], messages: string[]): Turn[] {
  const gone = new Set<number>();
  for (const m of messages) { const at = turns.map((t, i) => !gone.has(i) && t.role === "user" && t.text === m).lastIndexOf(true); if (at >= 0) gone.add(at); }
  return gone.size ? turns.filter((_, i) => !gone.has(i)) : turns;
}

/** What Stop took out of the queue, oldest first, as the message box takes it. */
export function backInTheBox(answer: unknown): { messages: string[]; pictures: Attachment[] } {
  const { steering = [], followUp = [] } = (answer ?? {}) as { steering?: Restored[]; followUp?: Restored[] };
  const all = [...steering, ...followUp];
  return { messages: all.map((m) => m.text).filter(Boolean), pictures: all.flatMap((m) => (m.images ?? []).map(({ mimeType, data }) => ({ mimeType, data }))) };
}
interface Restored { text: string; images?: Attachment[] }

/** What the engine was busy with itself ends with the turn. */
const atRest = (extras: Extras): Extras => (extras.working.length ? { ...extras, working: [] } : extras);

/** A turn that failed, in our words, with the engine's or the company's line behind "Details". */
const failed = (error: string): Turn => {
  const said = errorWords(error);
  return line("note", said.text, { note: { tone: "error", source: "error", detail: said.text === error ? undefined : error, chooseAi: said.chooseAi, limit: said.limit }, unfinished: true });
};

/** Developer view shows the engine's own line. */
const raw = (): boolean => devAccess().allowed && devView();

/** The line a turn that did not simply finish leaves behind. */
function ending(event: Extract<UiEvent, { kind: "promptResult" }>, skippedAsk: boolean): Turn | null {
  // The AI usage limit stopped this turn. The line says what happened and offers the next step; no engine text is shown.
  if (event.status === "limit" || event.status === "limit_requests") return line("limit", event.status === "limit_requests" ? "stopRequests" : "stop");
  if (event.status === "completed") return null;
  const ended = endedLine(event.status, event.error, skippedAsk);
  // What the engine or the AI company said is told in our words; the host's own word about a message that never went out is plain already.
  if (event.status === "error" && event.error && !raw() && (event.id !== null || /too small for LiOS-Surf/.test(event.error))) return failed(event.error);
  // A failure reads as one (red, and announced); being stopped on purpose is only said.
  return !ended ? null : event.status === "error" ? line("note", ended, { note: { tone: "error", source: "error" }, unfinished: true }) : line("notice", ended, { unfinished: true });
}

/** A turn nobody typed: the chat takes messages into it and can be stopped, as with one the person began. */
export const wokenTurn = (chat: Chat): boolean => chat.phase === "ready" && chat.turning;

/** Between two turns of a goal nothing runs, and the next one begins by itself: so long after a turn it still counts as work, as in the host. */
const GOAL_RESTS_MS = 20_000;
/** Until when the goal of this chat may go on by itself; 0 when it does not. */
export const goalRestsUntil = (chat: Chat): number => (chat.plan.goal?.status === "active" && chat.turnEnded !== null ? chat.turnEnded + GOAL_RESTS_MS : 0);
/** Whether ending this chat's engine would cut something off: the turn, helpers, background work or a command that outlive it, or a goal that goes on. */
export const working = (chat: Chat, now: number = Date.now()): boolean =>
  chat.phase === "busy" || (chat.phase === "ready" && (chat.activity !== null || now < goalRestsUntil(chat) || chat.helpers.list.some(isActive) || chat.turns.some((t) => t.shell?.state === "running")));

/** A long chat's end, shown while the whole is read (`readChatEnd`): it is for reading only, so no step offers Undo and the chat says it is a part. */
export function endOnly(turns: Turn[]): Turn[] {
  return turns.map((t, i) => ({ ...t, ...(t.tool ? { tool: { ...t.tool, callId: "" } } : {}), ...(i === 0 ? { partial: true as const } : {}) }));
}
