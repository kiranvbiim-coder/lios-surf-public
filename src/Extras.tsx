import { quiet, tell } from "./failed";
import { type ReactNode, useEffect, useRef, useState } from "react";
import "./extras.css";
import { accountList, accountUsage, engineCommand, listModels, openLink, abortCommand, sessionView, stopTool, removeTool, type BtwView, type ModelChoice, accountMoved, type AccountUsage } from "./ipc";
import { useNamesHidden, withoutNames } from "./accountNames";
import { limitLine, movedWords, whyWords } from "./accountsLogic";
import { modelLineWords } from "./fallbackLogic";
import { parseAnsi } from "./ansi";
import { Markdown } from "./Markdown";
import { brand } from "./brand";
import { wish } from "./shell/wish";
import { Button } from "./kit/parts";
import { lastTurn, noteTone, took, type Extras } from "./extrasLogic";
import { shownAddress } from "./safeLink";
import { useAltKey } from "./useAltKey";

/** What the folded text behind a note is called: a compaction's summary, a rule's text, the open todos, a peer's message. */
const DETAIL_LABEL: Record<string, string> = { engine: "Details", error: "Details", rule: "Show the rule", todo: "Show the todos", irc: "Show the message" };

/** The engine's own longer words behind a note, folded. */
const Behind = ({ label, words, onToggle, children }: { label: string; words: string; onToggle?: (open: boolean) => void; children?: ReactNode }) =>
  <details className="note-detail" onToggle={(e) => onToggle?.(e.currentTarget.open)}><summary>{label}</summary>{children}<pre tabIndex={0}>{brand(words)}</pre></details>;

/** A line of the chat the engine says itself: a retry, a model switch, a compaction (its summary opens on a click), an extension's notice. */
export function NoteLine({ tone, source, text, detail, chooseAi, limit }: { tone: string; source: string; text: string; detail?: string; chooseAi?: boolean; /** Set on the newest line of a used-up limit: the step it cut, or "". */ limit?: string }) {
  const t = noteTone(tone);
  return (
    <div className={t === "info" ? "note" : `note ${t}`} data-testid="note" data-source={source} role={t === "info" ? "status" : "alert"}>
      <span className="note-mark" aria-hidden="true">{t === "error" ? "✕" : t === "warning" ? "!" : "·"}</span>
      <span className="note-body">
        {source === "account" || source === "model" ? <WhoAnswers source={source} text={text} detail={detail} /> : <>
          <span className="note-text">{brand(text)}{limit !== undefined && <WhoseLimit unsure={limit} />}</span>
          {chooseAi && <Button dense onClick={() => wish("choose-ai")}>Choose another AI</Button>}
          {detail && <Behind label={DETAIL_LABEL[source] ?? "Show the summary"} words={detail} />}
        </>}
      </span>
    </div>
  );
}

/** Which account is at which limit and when it is new, where the company says it; nothing otherwise. */
function WhoseLimit({ unsure }: { unsure: string }) {
  const [why, setWhy] = useState<string | null | undefined>(undefined);
  const hidden = useNamesHidden();
  useEffect(() => {
    let live = true;
    void (async () => {
      const provider = (await sessionView()).model?.provider;
      if (!provider) return null;
      const [accounts, usage] = await Promise.all([accountList(provider), accountUsage()]);
      return whyWords({ provider, accounts, usage, now: Date.now(), hidden });
    })().then((words) => { if (live) setWhy(words); }, () => { if (live) setWhy(null); });
    return () => { live = false; };
  }, [hidden]);
  return why === undefined ? null : <span className="note-why" role="status" data-testid="whose-limit">{brand(withoutNames(limitLine(why, unsure), hidden))}</span>;
}

/** The line that another account or another model goes on: its name in plain words, why behind a press, and the way to change it. */
function WhoAnswers({ source, text, detail }: { source: "account" | "model"; text: string; detail?: string }) {
  const [models, setModels] = useState<ModelChoice[]>([]);
  const [why, setWhy] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const hidden = useNamesHidden();
  const here = useRef<HTMLSpanElement>(null);
  /** Who is at which limit is asked for only when somebody wants to know; until then, and where nobody can say, the engine's words stand. */
  const ask = () => {
    setWhy(!why);
    if (why || reason !== null || !detail) return;
    const from = /([\w.-]+)\/[^\s]*[\w+-] (?:is at its limit|can't answer)/.exec(text)?.[1], to = /\. (.+) goes on\.$/.exec(words)?.[1];
    void (async () => {
      // The host knows the last change of the account; an earlier line keeps the engine's words.
      if (source === "account" && [...document.querySelectorAll("[data-source=account]")].at(-1)?.contains(here.current)) {
        const move = await accountMoved();
        if (move) {
          const accounts = await accountList(move.provider), words = (usage: AccountUsage[] | null) => movedWords({ move, accounts, usage, now: Date.now(), hidden });
          setReason(words(null));
          return accountUsage().then(words, () => words(null));
        }
      }
      const provider = source === "model" ? from : (await sessionView()).model?.provider;
      if (!provider) return null;
      const [accounts, usage] = await Promise.all([accountList(provider), accountUsage()]);
      return whyWords({ provider, accounts, usage, now: Date.now(), hidden, goesOn: source === "model" ? to : undefined });
    })().then((said) => setReason(said ?? detail), () => setReason(detail));
  };
  useEffect(() => { if (source === "model") void listModels().then(setModels, quiet("the list of models stays empty and says so")); }, [source]);
  const words = source === "model" ? modelLineWords(text, models, now) : text;
  return <>
    <span className="note-text">{brand(words)}</span>
    {detail && <Behind label="Why" words={detail} onToggle={(open) => { if (open !== why) ask(); }}>
      {why && <span className="note-why" role="status" data-added="">{reason === null ? "Asking which account is at its limit…" : brand(withoutNames(reason, hidden))}</span>}
    </Behind>}
    <span ref={here} className="note-more" data-added="">
      <button type="button" className="note-act" onClick={() => window.dispatchEvent(new CustomEvent("lios-accounts", { detail: source === "model" ? "When one can't answer" : "Accounts" }))}>Change</button>
    </span>
  </>;
}

/** Text with the colours an extension or a command gave it. */
function Runs({ text }: { text: string }) {
  return (
    <>
      {parseAnsi(text).map((r, i) => (
        <span key={i} style={{ color: r.fg, background: r.bg, fontWeight: r.bold ? 600 : undefined, opacity: r.dim ? 0.65 : undefined, fontStyle: r.italic ? "italic" : undefined, textDecoration: r.underline ? "underline" : undefined }}>{brand(r.text)}</span>
      ))}
    </>
  );
}

/** One widget line. */
function WidgetLine({ line }: { line: string }) {
  return (
    <div className="ext-line">
      <Runs text={line} />
      {line === "" && "\u00a0"}
    </div>
  );
}

function Widgets({ extras, placement }: { extras: Extras; placement: "aboveEditor" | "belowEditor" }) {
  const keys = Object.keys(extras.widgets).filter((k) => extras.widgets[k].placement === placement);
  if (keys.length === 0) return null;
  return (
    <>
      {keys.map((k) => (
        <section key={k} className={`ext-widget ${placement}`} data-testid="ext-widget" data-key={k} aria-label={k}>
          {extras.widgets[k].lines.map((l, i) => <WidgetLine key={i} line={l} />)}
        </section>
      ))}
    </>
  );
}

/** Opens the page an extension or the engine asked for, in the person's own browser. */
export const openAsked = (url: string) => void openLink(url).catch(tell("The page could not be opened."));

function OpenUrlCard({ url, instructions, onClose }: { url: string; instructions: string | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <section className="ext-open" data-testid="open-url" role="group" aria-label="A page to open">
      <p className="ext-open-head">A page needs you</p>
      {instructions && <p className="ext-open-text">{brand(instructions)}</p>}
      <p className="ext-open-url" title={url}>{shownAddress(url)}</p>
      <div className="ext-open-actions">
        <button className="btn" onClick={() => openAsked(url)}>Open the page</button>
        <button className="link" onClick={() => { void navigator.clipboard?.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, tell("That could not be copied.")); }}>{copied ? "Copied" : "Copy the address"}</button>
        <button className="link" onClick={onClose}>Dismiss</button>
      </div>
    </section>
  );
}

/** F16: the video tool or the hidden browser on its way, with a Stop; once it is there, keep it or take it away again. */
function ToolLine({ tool, onClose }: { tool: NonNullable<Extras["tool"]>; onClose: () => void }) {
  const mb = (bytes: number) => Math.ceil(bytes / 1_000_000);
  const what = tool.what ?? "video", name = what === "browser" ? "hidden browser" : "video tool";
  return (
    <section className="ext-open" data-testid="tool-line" role="group" aria-label="A tool for LiOS-Surf">
      <p className="ext-open-text" role="status">{"here" in tool ? `The ${name} is here, in LiOS-Surf's own folder.` : `Getting the ${name}: ${mb(tool.got)} of ${mb(tool.total)} MB`}</p>
      <div className="ext-open-actions">
        {"here" in tool
          ? <><button className="btn" onClick={onClose}>Keep it</button><button className="link" onClick={() => { void removeTool(what).then(onClose, tell(`The ${name} could not be removed`)); }}>Remove it</button></>
          : <button className="btn" onClick={() => { void stopTool().catch(tell("It could not be stopped")); }}>Stop fetching</button>}
      </div>
    </section>
  );
}

const STATE_WORD: Record<string, string> = { running: "Answering…", complete: "", cancelled: "Cancelled", error: "Did not finish", interrupted: "Interrupted" };

function Topic({ topic, onClose, onTell }: { topic: BtwView; onClose: () => void; /** Gives words to the AI of this chat. */ onTell: (words: string) => void }) {
  const [follow, setFollow] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  /** What the side question proposes for the main chat, once it was sent: the same words are not sent twice. */
  const [told, setTold] = useState<string | null>(null);
  const last = lastTurn(topic);
  const running = last.status === "running";
  const turns = [topic, ...topic.followUps];
  const ask = () => {
    const q = follow.trim();
    if (!q) return;
    setFollow(""); setProblem(null);
    void engineCommand("btw", { question: q, recordId: topic.id }).catch((e) => setProblem(String(e)));
  };
  const proposed = last.status === "running" ? null : topic.inject ?? null;
  const tellIt = () => { if (proposed && told !== proposed) { setTold(proposed); onTell(proposed); } };
  useAltKey("KeyI", proposed && told !== proposed ? tellIt : null);
  return (
    <section className="btw" data-testid="btw" data-status={last.status} aria-label="Side question">
      <header className="btw-head"><span className="btw-title">Side question</span><span className="btw-state" role="status">{STATE_WORD[last.status] ?? ""}</span>
        {running && <button className="link" data-stop onClick={() => void engineCommand("btw_cancel", { recordId: topic.id }).catch(tell("That could not be stopped."))}>Stop</button>}
        <button className="link" onClick={onClose} aria-label="Close the side question">Close</button></header>
      <div className="btw-turns">
        {turns.map((t, i) => (
          <div key={i} className="btw-turn">
            <p className="btw-q">{brand(t.question)}</p>
            {t.answer && <div className="btw-a"><Markdown text={t.answer} onLink={(u) => void openLink(u).catch(tell("The page could not be opened."))} /></div>}
            {t.status === "error" && <p className="btw-err">{brand(t.error ?? "The side question did not finish.")}</p>}
          </div>
        ))}
      </div>
      {topic.inject && <p className="btw-inject" data-testid="btw-inject">For the main chat: {brand(topic.inject)}{" "}
        {told === topic.inject ? <span role="status">Sent to the AI.</span> : proposed && <button type="button" className="link" data-added="" title="Alt+I" onClick={tellIt}>Send this to the AI</button>}</p>}
      {!running && (
        <form className="btw-follow" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <input value={follow} onChange={(e) => setFollow(e.target.value)} placeholder="Ask a follow-up" aria-label="Ask a follow-up side question" />
          <button className="btn" disabled={!follow.trim()}>Ask</button>
        </form>
      )}
      {problem && <p className="btw-err" role="alert">{brand(problem)}</p>}
    </section>
  );
}

/** Above the message box: an extension's widgets, a page it wants opened, and the side question (answers stream in while the main work goes on). */
export function ExtrasAbove({ extras, onCloseBtw, onCloseUrl, onCloseTool, onTell }: { extras: Extras; onTell: (words: string) => void; onCloseBtw: () => void; onCloseUrl: () => void; onCloseTool: () => void }) {
  const topic = extras.btwShown && extras.btw.length ? extras.btw[extras.btw.length - 1] : null;
  return (
    <>
      <Widgets extras={extras} placement="aboveEditor" />
      {extras.openUrl && <OpenUrlCard url={extras.openUrl.url} instructions={extras.openUrl.instructions} onClose={onCloseUrl} />}
      {extras.tool && <ToolLine tool={extras.tool} onClose={onCloseTool} />}
      {topic && <Topic key={topic.id} topic={topic} onClose={onCloseBtw} onTell={onTell} />}
    </>
  );
}

/** Below the message box: widgets placed there, then the extensions' status words on one line. */
export function ExtrasBelow({ extras }: { extras: Extras }) {
  return (
    <>
      <Widgets extras={extras} placement="belowEditor" />
      {extras.status.length > 0 && <p className="ext-status" data-testid="ext-status" role="status">{extras.status.map(([k, v]) => <span key={k} className="ext-status-item" data-key={k}>{brand(v)}</span>)}</p>}
    </>
  );
}

/** A command the person ran from the message box (`!`, `!!`, `$`, `$$`): the line, what came back, how it ended. `!!` and `$$` are tagged as not sent to the AI. */
export interface ShellRun { id: number; command: string; shown: string; python: boolean; hidden: boolean; state: "running" | "done" | "failed"; output: string; exitCode: number | null; cancelled: boolean; truncated: boolean; startedAt: number; ms?: number }

export function ShellBlock({ run }: { run: ShellRun }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (run.state !== "running") return; const id = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(id); }, [run.state]);
  const elapsed = run.ms ?? now - run.startedAt;
  const ended = run.state !== "running";
  const bad = run.state === "failed" || (run.exitCode ?? 0) !== 0 || run.cancelled;
  return (
    <div className={bad && ended ? "shell bad" : "shell"} data-state={run.state} data-testid="shell-block" data-hidden={run.hidden ? "1" : "0"}>
      <div className="shell-head">
        <span className="shell-state" aria-hidden="true">{run.state === "running" ? "…" : bad ? "✕" : "✓"}</span>
        <code className="shell-cmd">{run.python ? "python" : "$"} {run.shown}</code>
        {run.hidden && <span className="shell-tag" data-testid="shell-hidden-tag">not sent to the AI</span>}
        <span className="shell-time">{took(elapsed)}</span>
        {run.state === "running" && <button className="link" data-stop onClick={() => void abortCommand().catch(tell("That could not be stopped."))}>Stop</button>}
      </div>
      {run.output ? <pre className="shell-out"><Runs text={run.output} /></pre> : ended ? <p className="shell-none">No output</p> : <p className="shell-none">Running…</p>}
      {ended && <p className="shell-end" data-testid="shell-exit">{run.cancelled ? "Cancelled" : run.state === "failed" ? "Could not run" : `exit ${run.exitCode ?? 0}`}{run.truncated ? " · output cut" : ""}</p>}
    </div>
  );
}
