import { unsureSteps } from "./goOnAfterNet";
import { chooseAi } from "./AiWaits";
import { noAi } from "./drafts";
import { unmarked } from "./marks";
import { AdviceCard } from "./AdviceCard";
import { useCopy } from "./useCopy";
import { tell } from "./failed";
import { startTransition, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from "react";
import { flushSync } from "react-dom";
import { brand } from "./brand";
import type { Turn } from "./chatState";
import { CommandReport } from "./CommandReport";
import { NoteLine, ShellBlock } from "./Extras";
import { Icon } from "./icons";
import { openLink, type Source, type TurnTook } from "./ipc";
import { answerIds, commentaryIds, picturesOfAnswers } from "./liveTurn";
import { Markdown } from "./Markdown";
import { AnswerFooter, SourceChips, uniqueSources } from "./Sources";
import { StepBlock } from "./chat/StepBlock";
import { together, webKind, webSources } from "./chat/webSteps";
import { SETTLES_MS } from "./readingPlace";
import { newestChange } from "./stepFilesLogic";
import type { ModuleName } from "./steps";
import { PictureBox } from "./StepFiles";
import { RunTimeline, finishedRuns } from "./RunTimeline";
import { StepView } from "./StepView";
import { ThinkingBlock } from "./ThinkingBlock";
import { turnLine } from "./turnTook";
import { UsageLimitLine } from "./UsageLimit";
import type { UsageLimitView } from "./usageLimitLogic";

/** A picture the AI made as part of its answer. */
/** A word from another chat ("From Research: …"): the chat's name stands out; the words read the same. */
const named = (words: string) => { const m = /^From ([^:\n]+): /.exec(words); return m ? <>From <b>{m[1]}</b>: {words.slice(m[0].length)}</> : words; };

function MadePicture({ image }: { image: { mimeType: string; data: string } }) {
  return <PictureBox state={{ kind: "ready", src: `data:${image.mimeType};base64,${image.data}` }} alt="Picture made by the AI" />;
}

/** Under a finished answer: what the turn took, copy, ask again. Quiet until the answer is hovered or focused. */
export function AnswerActions({ text, took, onAskAgain }: { text: string; took?: TurnTook; onAskAgain?: () => void }) {
  const [copied, copy] = useCopy();
  const line = took && turnLine(took);
  return (
    <div className="answer-actions">
      {line && <span className="worked" data-testid="turn-took" title={line.title}>{line.text}</span>}
      <button className="ghost" onClick={() => copy(text)} aria-label="Copy this answer"><Icon name={copied ? "check" : "copy"} size={14} /> {copied ? "Copied" : "Copy"}</button>
      {onAskAgain && <button className="ghost" onClick={onAskAgain} title="Sends your message once more, with its pictures" aria-label="Ask this again"><Icon name="retry" size={14} /> Ask again</button>}
    </div>
  );
}

const visit = (url: string) => void openLink(url).catch(tell("The link could not be opened."));

/** One line of the chat with all that the lines around it decide about it: a line whose own did not change is not drawn again, however long the chat is. */
interface Line { /** The message, or the first step of a group. */ turn: Turn; /** Consecutive steps read as one group. */ tools?: Turn[]; commentary?: boolean; answer?: boolean; pictures?: Turn[]; sources?: Source[]; /** Its only source is one search: a number in the answer means a page of it. */ numbered?: boolean; /** A picture that is drawn under its answer. */ elsewhere?: boolean; /** Can be asked again. */ again?: boolean; /** The step whose change a Suite can take back, and the chat's newest change. */ undoable?: string | null; newest?: string | null; /** No message: what the run that ends here changed, and how many messages of the person came before it. */ run?: Turn[]; place?: number; /** Helpers worked here and their pages are not all known: no count. */ uncounted?: boolean; /** The newest line, of a used-up limit: the step it cut, or "". */ limit?: string }

const newest = <T,>(all: T[], is: (one: T) => boolean): T | undefined => { for (let i = all.length - 1; i >= 0; i--) if (is(all[i])) return all[i]; return undefined; };

function linesOf(turns: Turn[], live: boolean, working?: boolean): Line[] {
  const runs = working === undefined ? null : finishedRuns(turns, working);
  const commentary = commentaryIds(turns), answers = answerIds(turns), pictures = picturesOfAnswers(turns, answers), underAnswer = new Set([...pictures.values()].flat().map((p) => p.id));
  const tools = turns.flatMap((t) => (t.tool ? [t.tool] : [])), lastSuiteCall = newest(tools, (t) => t.name.startsWith("mcp__") && t.state === "done")?.callId ?? null, lastChange = newestChange(tools, lastSuiteCall);
  // The last thing said is that the turn failed or was stopped: it can go on from there.
  const again = turns.at(-1)?.unfinished ? undefined : newest(turns, (t) => t.role === "assistant")?.id;
  const out: Line[] = [];
  // Sources go under the last answer of a run: what the Suites' steps since the person's last message said their figures rest on, then the pages that were read, then what searches found.
  let sources: Source[] = [], web: Source[] = [], lastAnswer: Line | null = null, before = 0, searches = 0, others = 0, hidden = false;
  const flush = () => { if (lastAnswer && hidden) lastAnswer.uncounted = true; const seen = web.slice(0, before), all = [...sources, ...seen.filter((s) => s.kind === "page"), ...seen.filter((s) => s.kind !== "page")]; if (lastAnswer && all.length) { lastAnswer.sources = uniqueSources(all); if (sources.length) lastAnswer.numbered = false; } sources = []; web = []; before = searches = others = 0; lastAnswer = null; hidden = false; };
  let place = -1;
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i], ends = runs?.get(i - 1);
    if (ends) out.push({ turn: turns[i - 1], run: ends, place });
    if (turn.role === "user" && !turn.queued) place++;
    if (turn.tool) {
      let group = out.at(-1);
      if (!group?.tools) out.push(group = { turn, tools: [] });
      group.tools!.push(turn);
      if (live && turn.tool.callId === lastSuiteCall) group.undoable = lastSuiteCall;
      if (live && turn.tool.callId === lastChange) group.newest = lastChange;
      if (turn.tool.sources) sources.push(...turn.tool.sources);
      // A job whose helpers' pages are not here (none read any, or the chat is opened again): no number claims to be all of them.
      if (turn.tool.name === "task" && !turn.tool.helperPages) hidden = true;
      web.push(...webSources(turn.tool));
      if (turn.tool.name === "web_search") searches++; else if (webKind(turn.tool)) others++;
      continue;
    }
    if (turn.role === "user") flush();
    const line: Line = { turn };
    out.push(line);
    if (turn.role === "picture") line.elsewhere = underAnswer.has(turn.id);
    else if (turn.role === "assistant") { line.commentary = commentary.has(turn.id); line.answer = answers.has(turn.id); line.pictures = pictures.get(turn.id); line.again = turn.id === again; lastAnswer = line; before = web.length; line.numbered = searches === 1 && !others; }
  }
  flush();
  if (turns.at(-1)?.note?.limit) for (const line of out) if (line.turn === turns.at(-1)) line.limit = unsureSteps(turns)[0] ?? "";
  const ends = runs?.get(turns.length - 1);
  if (ends) out.push({ turn: turns[turns.length - 1], run: ends, place });
  return out;
}

const sameList = (a?: unknown[], b?: unknown[]) => a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));
const sameLine = (a: Line, b: Line) => a.turn === b.turn && a.commentary === b.commentary && a.answer === b.answer && a.again === b.again && a.elsewhere === b.elsewhere && a.undoable === b.undoable && a.newest === b.newest && a.numbered === b.numbered && a.place === b.place && a.limit === b.limit && a.uncounted === b.uncounted && sameList(a.run, b.run) && sameList(a.tools, b.tools) && sameList(a.pictures, b.pictures) && sameList(a.sources, b.sources);

interface PartProps { lines: Line[]; /** Not at the end of the chat: out of sight the browser leaves it out of its work. */ old: boolean; modules: ModuleName[]; projectId: string | null; sessionId: string | null; onOpened?: () => void; onRaised?: (view: UsageLimitView) => Promise<void>; onAskAgain?: () => void }

/** So far the light and shade of a line reach over its part (chat.css): the browser cuts a resting part at its edge. */
const EDGE = 32;
/** A part that is far from what is seen is not laid out and not painted; its words stay there for the search, the printer and a screen reader. It keeps the height it had, and when it
 *  turns out to have another (the chat has another width now) nothing moves of what is read under it. */
function rests(part: HTMLElement): () => void {
  let high = 0, wide = 0, settles = 0;
  const watch = new ResizeObserver((all) => {
    const { blockSize: now, inlineSize } = all[all.length - 1].borderBoxSize[0], by = high ? now - high : 0, first = !high, box = part.closest(".scroll");
    if (!now) return; // the whole chat is out of sight
    // In another width all lines move, and who holds the place then is readingPlace.ts.
    if (inlineSize !== wide) settles = performance.now() + SETTLES_MS;
    high = now; wide = inlineSize;
    // Only now, when every table in it has its button, its height is the true one.
    if (first) { part.style.setProperty("--high", `${high - 2 * EDGE}px`); part.dataset.rests = ""; }
    else if (by && performance.now() > settles && box && part.getBoundingClientRect().bottom - EDGE <= box.getBoundingClientRect().top + Math.max(0, by)) box.scrollTo({ top: box.scrollTop + by, behavior: "instant" });
  });
  watch.observe(part);
  // Out of sight its steps give up their layers (chat.css): WebKit goes over every layer of the chat for every word that comes. Who scrolled in one of them finds it as it was left.
  let scrolled = false;
  const sight = (e: Event) => { if (e.target === part) part.toggleAttribute("data-away", !scrolled && (e as Event & { skipped: boolean }).skipped); };
  const inside = () => { if (!part.hasAttribute("data-away")) scrolled = true; };
  part.addEventListener("contentvisibilityautostatechange", sight); part.addEventListener("scroll", inside, { capture: true, passive: true });
  return () => { watch.disconnect(); part.removeEventListener("contentvisibilityautostatechange", sight); part.removeEventListener("scroll", inside, true); delete part.dataset.rests; delete part.dataset.away; };
}

/** Some lines that stand one under the other. */
function Part({ lines, old, modules, projectId, sessionId, onOpened, onRaised, onAskAgain }: PartProps) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (old && box.current ? rests(box.current) : undefined), [old]);
  return (
    <div className="talk-part" ref={box} data-old={old || undefined}>
    {lines.map(({ turn, tools, ...is }) => is.run
      ? <RunTimeline key={`run ${is.run[0].id}`} run={is.run} place={is.place!} modules={modules} projectId={projectId} sessionId={sessionId} />
      : tools
      ? <div key={turn.id} className="steps">{together(tools).map(({ kind, steps }) => {
          const draw = (t: Turn) => <StepView key={t.id} tool={t.tool!} modules={modules} undoable={t.tool!.callId === is.undoable} newest={t.tool!.callId === is.newest} onOpened={onOpened} projectId={projectId} />;
          return kind ? <StepBlock key={steps[0].id} kind={kind} steps={steps} projectId={projectId} draw={draw} /> : draw(steps[0]);
        })}</div>
      : turn.role === "limit" && onRaised
        ? <UsageLimitLine key={turn.id} kind={turn.text === "stop" ? "stop" : turn.text === "stopRequests" ? "stopRequests" : "warn"} projectId={projectId} sessionId={sessionId} onRaised={onRaised} />
      : turn.report
        ? <CommandReport key={turn.id} text={turn.text} />
      : turn.role === "note" && turn.note
        ? <NoteLine key={turn.id} tone={turn.note.tone} source={turn.note.source} text={turn.text} detail={turn.note.detail} chooseAi={turn.note.chooseAi} limit={is.limit} />
      : turn.role === "advice" && turn.advice
        ? <AdviceCard key={turn.id} notes={turn.advice} />
      : turn.role === "picture" && turn.image
        ? is.elsewhere ? null : <div key={turn.id} className="assistant"><MadePicture image={turn.image} /></div>
      : turn.role === "shell" && turn.shell
        ? <ShellBlock key={turn.id} run={turn.shell} />
      : turn.role === "thinking"
        ? <ThinkingBlock key={turn.id} text={turn.text} live={!!turn.live} startedAt={turn.startedAt} />
        : turn.role === "assistant"
          ? is.commentary
            ? <div key={turn.id} className="assistant commentary" data-testid="commentary"><Markdown text={turn.text} onLink={visit} /></div>
            : <Answer key={turn.id} turn={turn} is={is} onAskAgain={is.again ? onAskAgain : undefined} />
          : turn.sent ? <SentPictures key={turn.id} turn={turn} />
          : turn.role === "notice" && noAi(turn.text) ? <p key={turn.id} className="notice">Choose an AI first. <button type="button" className="link" onClick={chooseAi}>Choose which AI answers</button></p>
          : <p key={turn.id} className={turn.role}>{turn.role === "notice" ? named(brand(turn.text)) : brand(turn.text)}{turn.live && <span className="caret">▍</span>}{turn.queued && <span className="queued-chip">Queued</span>}</p>)}
    </div>
  );
}
const samePart = (a: PartProps, b: PartProps) => a.old === b.old && a.modules === b.modules && a.projectId === b.projectId && a.sessionId === b.sessionId && a.onOpened === b.onOpened && a.onRaised === b.onRaised && a.onAskAgain === b.onAskAgain && (a.lines === b.lines || (a.lines.length === b.lines.length && a.lines.every((l, i) => sameLine(l, b.lines[i]))));

/** The person's own message with the pictures it was sent with; a picture may go without words. */
function SentPictures({ turn }: { turn: Turn }) {
  return (
    <>
      <div className="sent-pictures" data-added="">{turn.sent!.map((im, i) => <PictureBox key={i} state={{ kind: "ready", src: `data:${im.mimeType};base64,${im.data}` }} alt="Picture you sent" />)}</div>
      {turn.text && <p className="user">{brand(unmarked(turn.text))}{turn.queued && <span className="queued-chip">Queued</span>}</p>}
    </>
  );
}

/** What the AI said, and under it, once it is whole, what goes with it. */
function Answer({ turn, is, onAskAgain }: { turn: Turn; is: Pick<Line, "answer" | "pictures" | "sources" | "numbered" | "uncounted">; onAskAgain?: () => void }) {
  const actions = !turn.live && is.answer && <AnswerActions text={turn.text} took={turn.took} onAskAgain={onAskAgain} />;
  return (
    <div className={`assistant ${turn.live ? "live" : ""}`}>
      <Markdown text={turn.text} onLink={visit} writing={!!turn.live} lines />
      {is.pictures?.map((p) => p.image && <MadePicture key={p.id} image={p.image} />)}
      {turn.live ? null : <SourceChips sources={is.sources ?? []} answer={turn.text} numbered={is.numbered} uncounted={is.uncounted} />}
      {turn.live ? null : <AnswerFooter text={turn.footer} />}
      {actions && turn.byItself ? <div data-added="" className="as-is">{actions}</div> : actions}
    </div>
  );
}

/** So many lines are one part; so many parts stand at once when a chat is opened, the newest. The older ones come after them, one by one, while nobody waits for the window. */
const PART = 24, AT_ONCE = 4;
/** So many parts stand in one box: with some hundred parts side by side the browser would go over all of them for every word that comes. */
const TOGETHER = 20;
/** The chats that are still being built, and what holds their place. Whoever needs every word now (the search, the printer) calls `buildWhole`. */
const unbuilt = new Set<() => void>(), holding = new Set<() => void>();
export const buildWhole = () => { if (unbuilt.size) flushSync(() => { for (const whole of unbuilt) whole(); }); for (const hold of holding) hold(); };
/** While somebody writes, presses or scrolls the building waits, until so long after it. */
const AFTER_INPUT_MS = 400;
let input = 0;
if (typeof window !== "undefined") {
  window.addEventListener("beforeprint", buildWhole);
  // "Select all" and the way to the first line need every line too, not only those that stand already.
  window.addEventListener("keydown", (e) => {
    const all = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a", top = e.key === "Home" || (e.metaKey && e.key === "ArrowUp");
    if ((all || top) && !(e.target as Element).closest?.("input, textarea, select, [contenteditable]")) buildWhole();
  }, true);
  for (const act of ["keydown", "pointerdown", "wheel", "touchmove"]) window.addEventListener(act, () => { input = performance.now(); }, { capture: true, passive: true });
}

interface Drawn { turns: Turn[]; live: boolean; working?: boolean; parts: Line[][] }
/** The lines in their parts. While an answer is written only its own line is another one: nothing else is gone over then. */
function partsOf(turns: Turn[], live: boolean, had: Drawn | null, working?: boolean): Drawn {
  const last = turns.length - 1, now = turns[last], was = had?.turns[last];
  if (had && was && had.live === live && had.working === working && !had.parts.at(-1)!.at(-1)!.run && had.turns.length === turns.length && now.id === was.id && now.role === was.role && !now.tool && now.unfinished === was.unfinished && turns.every((t, i) => i === last || t === had.turns[i])) {
    const parts = had.parts.slice(), end = parts[parts.length - 1].slice();
    end[end.length - 1] = { ...end[end.length - 1], turn: now }; parts[parts.length - 1] = end;
    return { turns, live, working, parts };
  }
  const lines = linesOf(turns, live, working), parts: Line[][] = [];
  for (let i = 0; i < lines.length; i += PART) parts.push(lines.slice(i, i + PART));
  return { turns, live, working, parts };
}

/** Where the parts that stand begin. `whole`: this chat is not looked at from its end, so all of it is needed. */
function useBuilt(parts: Line[][], whole: boolean): { from: number; first: RefObject<HTMLDivElement | null> } {
  const [oldest, setOldest] = useState<number | null>(null), first = useRef<HTMLDivElement>(null), stood = useRef<{ part: Element; at: number } | null>(null), owed = useRef(0);
  const found = parts.findIndex((p) => p[0].turn.id === oldest), from = found >= 0 ? found : whole ? 0 : Math.max(0, parts.length - AT_ONCE);
  if (found < 0 && parts.length) setOldest(parts[from][0].turn.id);
  const next = from > 0 ? parts[from - 1][0].turn.id : null, very = parts[0]?.[0].turn.id ?? null;
  useLayoutEffect(() => {
    const mark = first.current, box = mark?.closest(".scroll"), was = stood.current;
    if (!mark || !box) return;
    const top = (part: Element) => part.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    // What has come above moves nothing of what is read; and once more when its tables, drawn, have got their buttons.
    if (was?.part.isConnected && box.clientHeight) {
      const hold = () => { const at = top(was.part), by = at - was.at + owed.current; was.at = at; if (!by) return; const before = box.scrollTop; box.scrollTo({ top: before + by, behavior: "instant" }); owed.current = by - (box.scrollTop - before); }; // WebKit scrolls by whole points: what is left over is owed to the next part
      hold(); holding.add(hold); queueMicrotask(() => { holding.delete(hold); hold(); });
    }
    if (next === null) { stood.current = null; owed.current = 0; return; }
    const part = mark.nextElementSibling?.querySelector(".talk-part") ?? null;
    stood.current = part && { part, at: top(part) };
    const build = () => setOldest(very);
    let later = 0;
    // Out of sight (another chat is read over it) it waits: there is no place to hold there.
    const more = () => { const waits = box.clientHeight ? input && input + AFTER_INPUT_MS - performance.now() : 500; if (waits > 0) later = window.setTimeout(more, waits); else startTransition(() => setOldest(next)); };
    later = window.setTimeout(more, 0);
    unbuilt.add(build);
    return () => { clearTimeout(later); unbuilt.delete(build); };
  }, [next, very]);
  return { from, first };
}

/** A chat's lines as they read: messages, the steps between them in groups, notes. `live` is the chat the engine has open; a saved one that is only read offers
 *  nothing that would change it. */
export function Transcript({ turns, modules, projectId, sessionId, live = false, working, whole = false, onOpened, onRaised, onRetry, onAskAgain }: {
  turns: Turn[]; modules: ModuleName[]; projectId: string | null; sessionId: string | null; live?: boolean; /** Whether the AI is at work in it. Where nobody says so, no run gets the line of what it changed. */ working?: boolean; /** It is opened further up than at its end. */ whole?: boolean;
  /** A step opened by itself, so the newest line may have moved. */ onOpened?: () => void;
  onRaised?: (view: UsageLimitView) => Promise<void>; onRetry?: () => void; onAskAgain?: () => void;
}) {
  const had = useRef<Drawn | null>(null), parts = useMemo(() => (had.current = partsOf(turns, live, had.current, working)).parts, [turns, live, working]);
  const { from, first } = useBuilt(parts, whole), drawn = useRef(new Map<number, ReactElement<PartProps>>());
  // A part in which nothing changed stays the very same element: React does not even look at it.
  const now = new Map(parts.slice(from).map((lines, i) => {
    const id = lines[0].turn.id, was = drawn.current.get(id), props: PartProps = { lines, old: from + i < parts.length - 2, modules, projectId, sessionId, onOpened, onRaised: lines.some((l) => l.turn.role === "limit") ? onRaised : undefined, onAskAgain: lines.some((l) => l.again) ? onAskAgain : undefined };
    return [id, was && samePart(was.props, props) ? was : <Part key={id} {...props} />];
  }));
  drawn.current = now;
  const boxes: [number, ReactElement[]][] = [];
  [...now.values()].forEach((part, i) => { const k = Math.floor((from + i) / TOGETHER); if (boxes.at(-1)?.[0] === k) boxes[boxes.length - 1][1].push(part); else boxes.push([k, [part]]); });
  return (
    <>
      <div ref={first} hidden />
      {boxes.map(([k, all]) => <div key={k} className="talk-parts">{all}</div>)}
      {turns.at(-1)?.unfinished && onRetry && <div className="answer-actions always"><button className="ghost" onClick={onRetry} title="Goes on with this turn; finished steps are not done again"><Icon name="retry" size={14} /> Try again</button></div>}
    </>
  );
}
