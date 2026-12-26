import { useEffect, useState } from "react";
import { engineCommand, type GoalView } from "./ipc";
import { Badge, Button, Field, Notice, Row, State } from "./kit/parts";
import { goalSays } from "./planLogic";
import { useWish, wish } from "./shell/wish";
import { ux } from "./uxText";
import "./pages.css";

const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2));

/** Runs a command and shows what came back, or the engine's own refusal. */
export function useRunner() {
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (name: string, params: Record<string, unknown> = {}) => {
    setBusy(true); setError(null);
    try { const r = await engineCommand(name, params); setResult(show(r)); return r; }
    catch (e) { setError(String(e)); return undefined; }
    finally { setBusy(false); }
  };
  return { result, error, busy, run, clear: () => setResult(null) };
}

export function Out({ r }: { r: ReturnType<typeof useRunner> }) {
  return <>
    {r.error && <Notice kind="error">{r.error}</Notice>}
    {r.result !== null && <pre className="p-out" tabIndex={0} data-testid="tool-result">{r.result}</pre>}
  </>;
}

export function SideQuestion() {
  const r = useRunner(); const [q, setQ] = useState("");
  return (
    <div className="k-stack" data-testid="side-question">
      <p className="k-lead">Ask something on the side. It does not interrupt the work in progress.</p>
      <Field label="Your question" labelHidden value={q} onChange={setQ} placeholder="Your question" onKeyDown={(e) => { if (e.key === "Enter" && q) void r.run("btw", { question: q }); }} />
      <div className="k-actions"><Button ink disabled={!q || r.busy} onClick={() => void r.run("btw", { question: q })}>Ask</Button>
        <Button onClick={() => void r.run("get_btw_history")}>History</Button>
        <Button quiet onClick={() => void r.run("btw_cancel")}>Cancel</Button></div>
      <Out r={r} />
    </div>
  );
}

export function Goal({ goal }: { /** The goal as the engine told of it last. */ goal: GoalView | null }) {
  const r = useRunner(); const [objective, setObjective] = useState(""); const [budget, setBudget] = useState("");
  const [asked, setAsked] = useState("");
  const run = (op: string, params: Record<string, unknown> = {}) => { setAsked(op); void r.run("goal", { op, ...params }); };
  useWish("goal-aim", (aim) => { if (aim) setObjective(aim); });
  // Asked again when it changes while the page is open; what a press here brought is answered already.
  useEffect(() => { if (!r.busy) run("get"); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [goal?.text, goal?.status]);
  return (
    <div className="k-stack" data-testid="goal">
      <p className="k-lead">A goal keeps the AI working until it is met.</p>
      <Field label="The objective" labelHidden value={objective} onChange={setObjective} placeholder="The objective" />
      <div className="p-find"><Field label="Token budget (optional)" labelHidden inputMode="numeric" value={budget} onChange={setBudget} placeholder="Token budget (optional)" />
        <Button ink disabled={!objective || r.busy} onClick={() => run("create", { objective, ...(budget ? { token_budget: Number(budget) } : {}) })}>Set goal</Button></div>
      <div className="k-actions">{(["get", "pause", "resume", "drop"] as const).map((op) => <Button key={op} quiet={op === "drop"} onClick={() => run(op)}>{op === "get" ? "Show" : op[0].toUpperCase() + op.slice(1)}</Button>)}
        <Button quiet data-added="" onClick={() => wish("in-box", ux.goalHelpMe)}>Help me find the words</Button></div>
      {r.error && <Notice kind="error">{r.error}</Notice>}
      {r.result !== null && <p className="k-says" role="status" data-testid="tool-result">{goalSays(r.result, asked)}</p>}
    </div>
  );
}

export function Queue({ steering, followUp, onChanged, onStop }: { steering: string[]; followUp: string[]; onChanged: () => void; /** Stops the AI; what waits goes back into the message box. */ onStop: () => void }) {
  const r = useRunner();
  const act = (name: string, params: Record<string, unknown> = {}) => void r.run(name, params).then(onChanged);
  const items = [...steering.map((m) => ({ m, q: "steering" })), ...followUp.map((m) => ({ m, q: "followUp" }))];
  return (
    <div className="k-stack" data-testid="queue">
      {items.length === 0 && <State kind="empty" title="Nothing is waiting." />}
      {items.map(({ m, q }, i) => (
        <div key={i} className="setting-row"><Row title={<>{m} <Badge>{q === "steering" ? "steer" : "queued"}</Badge></>}>
          <Button dense onClick={() => act("promote_queued_message", { message: m })}>Send next</Button><Button quiet dense onClick={() => act("remove_queued_message", { message: m, queue: q })}>Remove</Button></Row></div>))}
      <div className="k-actions"><Button onClick={() => act("abort_and_deliver_queue")}>Stop now and send what is waiting</Button>
        <Button onClick={onStop}>Stop now and put it back in the box</Button></div>
      <Out r={r} />
    </div>
  );
}
