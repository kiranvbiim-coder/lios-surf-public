import { newLook } from "./newlook/look";
import { quiet } from "./failed";
import { useNamesHidden } from "./accountNames";
import { usePlanFirst } from "./PlanFirst";
import { type May, mayAfter, setMay, useControl } from "./control";
import { useEffect, useRef, useState } from "react";
import { compact } from "./brand";
import { modelNow, thinkingControl } from "./composerLogic";
import { useDevView } from "./devView";
import { Icon } from "./icons";
import { type PermissionMode, type SessionView, compactNow, endTalk, sessionStats, setAiPaused, setFastMode, setPermissionMode, setSlowMode, setThinkingLevel } from "./ipc";
import { MenuList } from "./kit/Menu";
import { Tick } from "./kit/parts";
import { Select } from "./kit/Select";
import type { PageId } from "./shell/stageNav";
import { ChatMenu } from "./ChatMenu";
import { useWish } from "./shell/wish";
import { spendFrom } from "./usageLimitLogic";
import { MAY_SAYS, ux } from "./uxText";

const PERMISSIONS: [PermissionMode, string][] = [["auto", "Run automatically"], ["project", "Free in project, ask for the rest"], ["askAll", "Ask for all"], ["plan", "Read-only (plan)"]];
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What each level is good for. A level the engine invents later stands without a second line. */
const THINKS: Record<string, string> = { off: "Answers at once", auto: "The AI decides", minimal: "Very quick answers", low: "Quick answers", medium: "Everyday work", high: "Hard questions, takes longer", xhigh: "Very hard questions, takes much longer", max: "As long as it needs" };
/** How much the AI thinks: a word in the line, the levels the engine reports behind it. */
function ThinkingMenu({ view, run }: { view: SessionView | null; run: (a: Promise<unknown>) => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const c = thinkingControl(view?.thinkingLevels, view?.configuredThinkingLevel ?? view?.thinkingLevel, view?.thinkingLevel);
  // From the search over everything: a level by its name, or the list of them.
  useWish("thinking", (level) => { if (level) run(setThinkingLevel(level)); else if (c.disabledReason === null) setOpen(true); });
  return <>
    <button ref={button} type="button" className="line-button thinks" aria-label={c.name} aria-haspopup="menu" aria-expanded={open} disabled={c.disabledReason !== null} title={`${c.label}. ${c.disabledReason ?? "Change how much the AI thinks"}`} onClick={() => setOpen(!open)} data-testid="thinking-chip"><Icon name="bulb" size={14} /><span className="line-pre">Thinking:</span><span className="ellipsis">{c.label.replace(/^Thinking: /, "")}</span><Icon name="chevronDown" size={12} className="line-more" /></button>
    {open && button.current && <MenuList label="Thinking levels" under={button.current} onClose={(back) => { setOpen(false); if (back !== false) button.current?.focus(); }}
      items={c.items.map((i) => ({ id: i.level, label: upper(i.level), says: THINKS[i.level], on: i.checked, onPick: () => { if (!i.checked) run(setThinkingLevel(i.level)); } }))} />}
  </>;
}

/** What the AI may do, chosen where it is read. Each is set at once and holds from the next message on. */
function MayMenu({ level, free, paused, autonomy, permission, openPage, choose, onProblem }: { level: string; free: boolean; paused: boolean | null | undefined; autonomy: "ask" | "auto" | null | undefined; permission: PermissionMode | null | undefined; openPage: (page: PageId, part?: string) => void; choose: (what: May | "pause") => void; onProblem: (m: string) => void }) {
  const [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null), reads = permission === "plan", { on: plans, choose: choosePlan } = usePlanFirst();
  const shown = paused ? "Paused" : plans ? "Plan first" : reads ? "Only talk" : free ? "On its own" : autonomy === "ask" ? "Ask first" : level;
  return <>
    <button ref={button} type="button" className={`line-button may ${free ? "free" : paused ? "paused" : ""}`} aria-haspopup="menu" aria-expanded={open} aria-label={shown === level ? level : `${shown}: ${level}`} title={`${level}. Change what the AI may do on its own`} onClick={() => setOpen(!open)} data-testid="control-chip"><Icon name={paused ? "stop" : free ? "bolt" : "shield"} size={14} /><span className="line-word ellipsis">{shown}</span><Icon name="chevronDown" size={12} className="line-more" /></button>
    {open && button.current && <MenuList label="What the AI may do" under={button.current} onClose={(back) => { setOpen(false); if (back !== false) button.current?.focus(); }} items={[
      { id: "ask", label: "Ask before changes", says: MAY_SAYS["Ask before changes"], on: !paused && !reads && autonomy === "ask", onPick: () => choose("ask") },
      { id: "auto", label: "Act on its own", says: MAY_SAYS["Act on its own"], on: !paused && !reads && autonomy === "auto", onPick: () => choose("auto") },
      { id: "talk", label: "Only talk", says: MAY_SAYS["Only talk"], on: !paused && reads && !plans, onPick: () => choose("talk") },
      { id: "plan", label: "Plan first", says: MAY_SAYS["Plan first"], on: !paused && plans, onPick: () => void choosePlan(true).catch((e) => onProblem(String(e))) },
      { id: "pause", label: "Pause the AI", says: MAY_SAYS["Pause the AI"], on: paused === true, onPick: () => choose("pause") }, "line",
      { id: "safety", label: "Safety…", onPick: () => openPage("settings", "safety") },
    ]} />}
  </>;
}

export interface ComposerBarProps {
  team?: { on: boolean; disabled: boolean; onChange: (on: boolean) => void };
  view: SessionView | null; queue: { steering: string[]; followUp: string[] }; ready: boolean; /** The chat is being opened: which model it has is not known yet. */ starting?: boolean;
  /** The open folder, for the developer's line. */ folder?: string | null;
  openPage: (page: PageId, part?: string) => void; onTasks: () => void; onFork: () => void; onPrint?: () => void; onHistory: (kind: "tree" | "rewind") => void;
  onChanged: () => void; onProblem: (m: string) => void;
}

/** The line under the message box says three things (the owner, 24 December 2026): how much the AI thinks, what it may do, and ••• with all the rest of this chat, the model first. The tasks and the name of
 *  the chat come when there are any; a developer also has the permissions, fast, slow, the folder, the cost and how full the chat is. */
export function ComposerBar({ view, queue, ready, starting = false, openPage, onTasks, onFork, onPrint, onHistory, onChanged, onProblem, team, folder }: ComposerBarProps) {
  const dev = useDevView(), { on: plans } = usePlanFirst();
  const { paused, level: autonomy, label, permission, put } = useControl();
  const [fast, setFast] = useState(false);
  const [slow, setSlow] = useState(false);
  // The engine says which is on: when a chat is opened, and after a typed /fast or /slow.
  useEffect(() => { setFast(view?.fastModeEnabled ?? false); setSlow(view?.slowModeEnabled ?? false); }, [view?.fastModeEnabled, view?.slowModeEnabled]);
  useEffect(() => { (window as unknown as { __liosFlags?: object }).__liosFlags = { fast, slow }; }, [fast, slow]);
  const [ctx, setCtx] = useState<SessionView["contextUsage"]>(null);
  const [cost, setCost] = useState<number | null>(null), hidden = useNamesHidden();
  // This engine reports context use with the session stats, not with the state.
  useEffect(() => {
    if (!ready || !view || !dev) return;
    void sessionStats().then((s) => { setCtx((s.contextUsage as SessionView["contextUsage"]) ?? null); setCost(spendFrom(s).costUsd); }, (e) => { quiet("the developer's line then has no figures")(e); setCtx(null); setCost(null); });
  }, [ready, view, dev]);

  const run = (action: Promise<unknown>) => void action.then(onChanged, (e) => onProblem(String(e)));
  const tasks = (view?.todoPhases ?? []).flatMap((p) => p.tasks);
  const done = tasks.filter((t) => t.status === "completed").length;
  const waiting = queue.steering.length + queue.followUp.length;
  // Above asking: another sign, the warning colour.
  const free = paused === false && permission !== null && permission !== "plan" && autonomy === "auto";
  const level = paused === null ? ux.pausedUnknown : paused ? ux.aiPausedChip : permission === "plan" ? ux.readOnly : autonomy === null || permission === null ? ux.levelUnknown : label ?? (autonomy === "auto" ? "Acting on its own" : label === null ? ux.levelUnknown : ux.levelAsked);
  const speed = (on: boolean, set: (on: boolean) => void, tell: (on: boolean) => Promise<unknown>) => { set(on); tell(on).then(onChanged, (e) => { set(!on); onProblem(String(e)); }); };
  const percent = ctx?.percent != null ? Math.round(ctx.percent) : null;
  const may = (what: May | "pause") => {
    const was = { paused, level: autonomy, permission }, told = () => { window.dispatchEvent(new Event("lios-control-changed")); };
    put(what === "pause" ? { paused: !paused } : { paused: false, ...mayAfter(what, permission) });
    // A pause ends last: nothing goes on before the new rule holds.
    const all = what === "pause" ? setAiPaused(!paused) : setMay(what, permission).then(() => (paused ? setAiPaused(false) : undefined));
    void all.then(() => { told(); onChanged(); }, (e) => { put(was); told(); onProblem(String(e)); });
  };
  const permit = (m: PermissionMode) => { put({ permission: m }); run(setPermissionMode(m).then(() => { window.dispatchEvent(new Event("lios-control-changed")); })); };

  // The developer's switches, from the search over everything; outside Developer mode they are not here.
  useWish("permission", (m) => { if (dev) permit(m as PermissionMode); });
  useWish("fast", () => { if (dev && ready) speed(!fast, setFast, setFastMode); });
  useWish("slow", () => { if (dev && ready) speed(!slow, setSlow, setSlowMode); });
  useWish("compact", () => { if (dev && ready && !view?.isCompacting) run(compactNow()); });

  const tasksButton = tasks.length > 0 && <button type="button" className="line-button figures" onClick={onTasks}>Tasks {done}/{tasks.length}</button>;

  const model = modelNow(view?.model, starting);
  // "Only talking" is said where it is chosen: a switch beside what the AI may do.
  const talking = paused === false && permission === "plan" && !plans;
  const giveBack = () => { const told = () => { window.dispatchEvent(new Event("lios-control-changed")); }; void endTalk().then(() => { told(); onChanged(); }, (e) => { told(); onProblem(String(e)); }); };
  const talkSwitch = newLook() && <button type="button" className={`line-button talk${talking ? " on" : ""}`} aria-label={`Only talking: ${talking ? "on" : "off"}`} aria-pressed={talking} disabled={paused !== false || permission === null}
    title={talking ? "The AI answers and changes nothing. Press to let it work again, as you had it set before." : "The AI only answers and changes nothing until you press this again."} onClick={() => (talking ? giveBack() : may("talk"))}>Only talking: {talking ? "on" : "off"}</button>;

  return (
    <div className="under-box" data-testid="composer-bar"><div className={`under-line${dev ? "" : " calm"}`} data-testid={dev ? undefined : "calm-bar"}>
      {model.choose && <button type="button" className="line-button model choose" onClick={() => openPage("account")} title={`${model.label}: account and model`} data-testid="model-chip"><span className="ellipsis">{model.label}</span></button>}
      <ThinkingMenu view={view} run={run} />
      {dev ? <>
        <span className="line-item" title="Run automatically: changes inside the project run on their own. Free in project: changes inside the project run, anything else asks. Ask all: every change asks first. Read-only: the AI can look and plan, but every change is refused.">Permissions{" "}
          <Select dense label="Permissions" value={permission ?? null} placeholder={permission === null ? "Not known" : "Project"} choices={PERMISSIONS.map(([id, label]) => ({ id, label }))} onChange={(m) => permit(m as PermissionMode)} /></span>
        <span className="line-item" title="Fast mode"><Tick on={fast} disabled={!ready} onChange={(on) => speed(on, setFast, setFastMode)}>Fast</Tick></span>
        <span className="line-item" title="Slow mode"><Tick on={slow} disabled={!ready} onChange={(on) => speed(on, setSlow, setSlowMode)}>Slow</Tick></span>
        {folder && <span className="line-item ellipsis" title="Project folder">{folder}</span>}
        {cost !== null && !hidden && <span className="line-item figures" title="Cost of this chat so far">${cost.toFixed(cost < 0.01 ? 4 : 2)}</span>}
        {percent !== null && <span className="line-item figures" title={`${ctx?.tokens ?? "?"} of ${ctx?.contextWindow} tokens used`}>Context {percent}%<svg className="line-full" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="4" /><rect width={Math.min(100, percent)} height="4" /></svg>{ctx?.contextWindow ? compact(ctx.contextWindow) : ""}</span>}
        <button type="button" className="line-button" disabled={!ready || view?.isCompacting} onClick={() => run(compactNow())} title="Summarise the conversation to free room">Compact</button>
        {view?.isCompacting && <span className="line-item">Summarising…</span>}
        {waiting > 0 && <button type="button" className="line-button" onClick={() => openPage("tools", "Queue")} title={[...queue.steering, ...queue.followUp].join("\n")}>{waiting} waiting</button>}
      </> : <>
        <MayMenu level={level} free={free} paused={paused} autonomy={autonomy} permission={permission} openPage={openPage} choose={may} onProblem={onProblem} />
        {talkSwitch}
      </>}
      {dev && tasksButton}
<ChatMenu ready={ready} model={model.label} team={team} openPage={openPage} onFork={onFork} onPrint={onPrint} onHistory={onHistory} onChanged={onChanged} onProblem={onProblem} waiting={waiting} />
      {/* What comes by itself while the AI works, the tasks and the name of the chat, has its room from the start: it never makes the line longer by a row, which would move the message box. */}
      {!dev && <span className="line-rest">{tasksButton}{view?.sessionName && <span className="line-item ellipsis" data-testid="session-chip" title={view.sessionName}>{view.sessionName}</span>}</span>}
      </div>
    </div>
  );
}
