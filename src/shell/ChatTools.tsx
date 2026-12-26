import { newLook } from "../newlook/look";
import type { ReactNode } from "react";
import { Suspense, lazy, useEffect, useState } from "react";
import { nextThinkingLevel } from "../composerLogic";
import { useDevView } from "../devView";
import { type GoalView, type SessionView, abortCommand, abortRetry, cancelSubagent, clearContext, engineCommand, lastReply, listSubagents, sessionOption, setThinkingLevel } from "../ipc";
import { AskFirst } from "../kit/AskFirst";
import { Button, DataList, DataRow, Field, Row, State, Switch, Tabs } from "../kit/parts";
import { Select } from "../kit/Select";
import "../pages.css";
import { canOpenMoreTab, visibleMoreTabs, type MoreTab } from "../moreTabs";
import { Stats } from "../SessionStats";
import { Goal, Queue, SideQuestion } from "../Tools";
import { RepeatForm } from "../jobs/Repeating";
// These parts load on demand, so their screens are not in the first-loaded code.
const RunCommand = lazy(() => import("../DevTools").then((m) => ({ default: m.RunCommand })));
const Console = lazy(() => import("../DevTools").then((m) => ({ default: m.Console })));
const BrowserTab = lazy(() => import("../Browser").then((m) => ({ default: m.BrowserTab })));

/** The words of the last answer, for another program. */
export const copyLastReply = (onProblem: (m: string) => void) => void lastReply().then((x) => navigator.clipboard.writeText(x ?? ""), (e) => onProblem(String(e)));

/** In the new look the actions stand in one card, under a short name for each group. */
const Grouped = ({ name, children }: { name: string; children: ReactNode }) => (newLook() ? <div className="chat-group" role="group" aria-label={name}><h3 data-added="">{name}</h3><div className="k-actions">{children}</div></div> : <>{children}</>);

export function Chat({ view, run, onFork, onHistory, onProblem, onTerminal, onTerminalView }: { view?: SessionView | null; run: (p: Promise<unknown>) => void; onFork: () => void; onHistory: (kind: "tree" | "rewind") => void; onProblem: (m: string) => void; onTerminal?: () => void; onTerminalView?: () => void }) {
  const dev = useDevView();
  return (
    <div className={newLook() ? "chat-groups" : "k-actions"} data-testid="more-chat">
      <Grouped name="The last answer">
      <Button onClick={() => copyLastReply(onProblem)}>Copy last reply</Button>
      </Grouped>
      <Grouped name="Go on or go back">
      <Button onClick={onFork}>Fork: carry on in a copy</Button>
      <Button onClick={() => onHistory("tree")}>Session tree</Button>
      <Button onClick={() => onHistory("rewind")}>Rewind</Button>
      <AskFirst label="Clear the conversation" question="The AI forgets this conversation so far. Clear it?" yes="Yes, clear" no="Keep it" onYes={() => run(clearContext().then(() => onProblem("The AI starts fresh from here. It no longer knows what stands above.")))} />
      </Grouped>
      <Grouped name="Model">
      <Button onClick={() => run(engineCommand("cycle_model"))}>Next model</Button>
      <Button disabled={!nextThinkingLevel(view?.thinkingLevels, view?.configuredThinkingLevel ?? view?.thinkingLevel)} onClick={() => { const next = nextThinkingLevel(view?.thinkingLevels, view?.configuredThinkingLevel ?? view?.thinkingLevel); if (next) run(setThinkingLevel(next)); }}>Next thinking level</Button>
      </Grouped>
      {__SUPPORT_TERMINAL__ && dev && onTerminalView && <Button onClick={onTerminalView} title="The full terminal screen instead of this chat">Open the full terminal view</Button>}
      {__SUPPORT_TERMINAL__ && dev && onTerminal && <AskFirst label="Continue in the full terminal…" title="For terminal-only commands: voice, schedule, skills, git, modes" question="The full terminal takes over this chat. It stops here until you open it again from the list." yes="Continue there" no="Stay here" onYes={onTerminal} />}
    </div>
  );
}

function Session({ run, full }: { run: (p: Promise<unknown>) => void; /** Whether a full chat is summarised by itself, as the engine says; not known: both ways are offered and none is claimed. */ full?: boolean | null }) {
  const [named, setNamed] = useState("");
  return (
    <div data-testid="session-options">
      {([["steeringMode", "Steering messages", ["all", "one-at-a-time"]], ["followUpMode", "Queued messages", ["all", "one-at-a-time"]], ["interruptMode", "When you interrupt", ["immediate", "wait"]], ["cacheWarming", "Cache warming", ["off", "streaming", "idle"]]] as [string, string, string[]][]).map(([name, label, opts]) => (
        <div key={name} className="setting-row"><Row title={label}><SessionChoice label={label} choices={opts} onChange={(v) => run(sessionOption(name, v))} /></Row></div>
      ))}
      {typeof full === "boolean" && <div className="setting-row"><Row title="Summarise automatically when full" says="A full chat is shortened by the AI and goes on. Off: shorten it yourself with /compact before it is full."><Switch label="Summarise automatically when full" on={full} onChange={(on) => run(sessionOption("autoCompaction", on))} /></Row></div>}
      {([...(typeof full === "boolean" ? [] : [["autoCompaction", "Summarise automatically when full"]]), ["autoRetry", "Retry automatically on errors"]] as [string, string][]).map(([name, label]) => (
        <div key={name} className="setting-row"><Row title={label}><Button dense onClick={() => run(sessionOption(name, true))}>On</Button><Button dense onClick={() => run(sessionOption(name, false))}>Off</Button></Row></div>
      ))}
      <div className="setting-row"><Row title="Name this chat"><Field label="Name this chat" labelHidden value={named} onChange={setNamed} onKeyDown={(e) => { if (e.key === "Enter" && named) { run(sessionOption("sessionName", named)); setNamed(""); } }} placeholder="Press Enter" /></Row></div>
      <div className="setting-row"><Row title="Stop waiting to retry"><Button dense onClick={() => run(abortRetry())}>Stop retry</Button></Row></div>
      <div className="setting-row"><Row title="Stop the running command"><Button dense onClick={() => run(abortCommand())}>Stop command</Button></Row></div>
    </div>
  );
}

/** The engine does not say what is set now, so the list begins without a choice. */
function SessionChoice({ label, choices, onChange }: { label: string; choices: string[]; onChange: (value: string) => void }) {
  const [value, setValue] = useState<string | null>(null);
  return <Select label={label} value={value} placeholder="Choose…" choices={choices.map((id) => ({ id, label: id }))} onChange={(v) => { setValue(v); onChange(v); }} />;
}

function Subagents({ onProblem }: { onProblem: (m: string) => void }) {
  const [list, setList] = useState<{ id: string }[] | null>(null);
  const [failed, setFailed] = useState(false);
  /** The helper a message is being written to, and its words. */
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  const send = () => {
    if (!note?.text.trim()) return;
    const { id, text } = note;
    void engineCommand("steer_subagent", { subagentId: id, message: text.trim() }).then(() => setNote((n) => (n?.id === id && n.text === text ? null : n)), (e) => onProblem(String(e)));
  };
  const load = () => void listSubagents().then((l) => { setFailed(false); setList(l as { id: string }[]); }, (e) => { setFailed(true); onProblem(String(e)); });
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div data-testid="subagents">
      {failed && <State kind="error" title="The list of helpers could not be read just now."><Button dense onClick={load}>Try again</Button></State>}
      {!list && !failed && <State kind="loading" title="Reading the list of helpers…" rows={2} />}
      {list?.length === 0 && <State kind="empty" title="No helpers are working." />}
      {(list ?? []).map((a) => <div key={a.id} className="setting-row"><Row title={<code>{a.id}</code>}>
        <Button dense aria-expanded={note?.id === a.id} onClick={() => setNote(note?.id === a.id ? null : { id: a.id, text: "" })}>Message</Button>
        <Button quiet dense onClick={() => void cancelSubagent(a.id).then(load, (e) => onProblem(String(e)))}>Cancel</Button></Row>
        {note?.id === a.id && <form className="helper-note p-find" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <Field autoFocus label={`Message to ${a.id}`} labelHidden aria-label={`Message to ${a.id}`} placeholder="What should it know or do?" value={note.text} onChange={(text) => setNote({ id: a.id, text })} />
          <Button type="submit" ink disabled={!note.text.trim()}>Send</Button></form>}</div>)}
    </div>
  );
}

const SHORTCUTS: [string, string][] = [["Cmd/Ctrl+K", "Search over everything: what can be done, chats, settings, files"], ["Cmd/Ctrl+B", "Show or hide the list of chats"], ["Cmd/Ctrl+N", "New chat"], ["Cmd/Ctrl+Alt+B", "Show or hide the files"], ["Cmd/Ctrl+\\ or Cmd/Ctrl+Shift+F", "Only the chat, and back"], ["Cmd/Ctrl+[ and Cmd/Ctrl+]", "Back and forward at the right side"], ["Cmd/Ctrl+,", "Settings"], ["Enter", "Send"], ["/", "Slash commands in the message box"], ["Escape", "Close a popup"], ["Shift+Enter", "New line"], ["Up / Down", "Earlier messages"], ["Ctrl+R", "Search earlier messages"], ["Ctrl+G", "A bigger editor"], ["Esc", "Stop the running task"], ["Esc Esc", "Go back to an earlier point (empty box)"], ["Shift+Tab", "Cycle thinking level"], ["Ctrl+P", "Cycle model"], ["Ctrl+Shift+P", "The model before it"], ["Alt+M", "Models"], ["Cmd/Ctrl+Enter or Ctrl+Q", "Send after this turn"], ["Alt+Up", "Take the waiting message back"], ["F5 or Alt+R", "Go on with the last turn"], ["Alt+Page Up / Page Down", "Move the chat by a page"], ["Ctrl+Home / Ctrl+End", "Start and end of the chat (empty box)"], ["Alt+H", "Fold a question away, and open it again"], ["Alt+I", "Send what a side question proposes to the AI"], ["Ctrl+O or Ctrl+T", "Show the work in full, or short"], ["Cmd/Ctrl+F or Alt+/", "Find in this chat"], ["@", "Files; @chat: earlier chats; @git: git; ^ models"], ["#", "Quick actions: copy, clear, undo"], ["$  /  $$", "Run Python (python3 on this computer)"]];
/** Developer mode only: typing a command runs it on this computer. */
const DEV_SHORTCUTS: [string, string][] = [["!  /  !!", "Run a command (!! keeps the output from the AI)"]];
function Shortcuts() {
  const dev = useDevView();
  return <div data-testid="shortcuts"><DataList label="Shortcuts">{(dev ? [...SHORTCUTS, ...DEV_SHORTCUTS] : SHORTCUTS).map(([k, d]) => <DataRow key={k} name={k} value={d} />)}</DataList></div>;
}

export interface ChatToolsProps {
  part?: string; onPart: (part: MoreTab) => void;
  view: SessionView | null; queue: { steering: string[]; followUp: string[] }; goal: GoalView | null; /** Another number whenever the AI has used something. */ tick: number;
  onChanged: () => void; onProblem: (m: string) => void; onStop: () => void; onFork: () => void; onHistory: (kind: "tree" | "rewind") => void; onTerminal?: () => void; onTerminalView?: () => void;
}

/** Everything a chat has besides its messages, part by part. */
export function ChatTools({ part, onPart, view, queue, goal, tick, onChanged, onProblem, onStop, onFork, onHistory, onTerminal, onTerminalView }: ChatToolsProps) {
  const dev = useDevView(), tabs = visibleMoreTabs(dev).map((id) => ({ id, label: id }));
  const tab: MoreTab = part && canOpenMoreTab(part, dev) ? part : "Chat";
  const run = (action: Promise<unknown>) => void action.then(onChanged, (e) => onProblem(String(e)));
  return <>
    <Tabs label="Chat tools" tabs={tabs} value={tab} onChange={onPart} />
    <div className="tab-body">
      {tab === "Chat" && <Chat view={view} run={run} onFork={onFork} onHistory={onHistory} onProblem={onProblem} onTerminal={onTerminal} onTerminalView={onTerminalView} />}
      {tab === "Session" && <Session run={run} full={view?.autoCompactionEnabled} />}
      {tab === "Goal" && <><Goal goal={goal} /><RepeatForm /></>}
      {tab === "Side question" && <SideQuestion />}
      {tab === "Queue" && <Queue steering={queue.steering} followUp={queue.followUp} onChanged={onChanged} onStop={onStop} />}
      <Suspense fallback={<State kind="loading" title="Opening…" />}>
        {tab === "Run a command" && <RunCommand />}
        {tab === "Subagents" && <Subagents onProblem={onProblem} />}
        {tab === "Stats" && <Stats tick={tick} view={view} />}
        {tab === "Shortcuts" && <Shortcuts />}
        {tab === "Console" && <Console />}
        {tab === "Browser" && <BrowserTab />}
      </Suspense>
    </div>
  </>;
}
