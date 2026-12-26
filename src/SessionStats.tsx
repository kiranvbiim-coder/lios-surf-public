import { quiet, tell } from "./failed";
import { useNamesHidden } from "./accountNames";
import { useEffect, useState } from "react";
import { type SessionView, accountKept, engineCommand, sessionStats } from "./ipc";
import { contextUse, short, speedOf, statsSections, type StatsSection } from "./statsRows";
import { Button, Notice, State } from "./kit/parts";
import { Big } from "./pageParts";
import { dollars, spendFrom, usageLine } from "./usageLimitLogic";
import "./report.css";

/** How full a context window is, in the engine's own steps: normal, from 70% a warning, from 90% red. */
export function Meter({ name, used, percent, title }: { name: string; used: string; percent: number; title?: string }) {
  return (
    <div className="meter" title={title}>
      <p><span>{name}</span><span className="meter-n">{used} <strong>{Math.round(percent)}%</strong></span></p>
      <div className="meter-bar" data-tone={percent >= 90 ? "bad" : percent >= 70 ? "warn" : undefined} role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(percent))}><svg viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect width={Math.min(100, Math.max(0, percent))} height="4" /></svg></div>
    </div>
  );
}

function Field({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="info-field" title={`Copy ${label === "ID" ? "session ID" : text}`} onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, tell("That could not be copied."))}>
      <span className="info-label">{label}</span><span className="info-text">{text}</span><span className="info-copy" role="status">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

const Group = ({ s }: { s: StatsSection }) => (
  <section data-wide={s.wide || undefined}>
    <h4>{s.title}</h4>
    <dl>{s.rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}{s.total && <div className="info-total"><dt>Total</dt><dd>{s.total}</dd></div>}</dl>
  </section>
);

/** The one figure this chat is about: its cost, or where the sign-in reports no price, its tokens. In the words the usage limit uses for it. */
export function mainFigure(stats: Record<string, unknown> | null | undefined, hidden = false): { figure: string; says: string } | null {
  const spend = spendFrom(stats ?? null);
  const priced = spend.costUsd !== null && spend.costUsd > 0;
  if (priced && hidden) return spend.tokens > 0 ? { figure: short(spend.tokens), says: "tokens in this chat so far. What they cost is hidden." } : null;
  if (spend.costUsd !== null && spend.costUsd > 0) return { figure: dollars(Math.max(1, Math.round(spend.costUsd * 100))), says: usageLine(spend) };
  return spend.tokens > 0 ? { figure: short(spend.tokens), says: "tokens in this chat so far. Your sign-in reports no price." } : null;
}

/** This chat's session info, grouped and named as the engine's own `/session` box. */
export function SessionStatsPanel({ stats, speed = null }: { stats: Record<string, unknown> | null | undefined; /** How fast this chat is answered, when it is known. */ speed?: string | null }) {
  const hidden = useNamesHidden(), use = contextUse(stats), main = mainFigure(stats, hidden);
  const sections = statsSections(stats).map((s) => (hidden && s.title === "Cost" ? { ...s, rows: s.rows.map(([k]): [string, string] => [k, "Hidden"]), ...(s.total ? { total: "Hidden" } : {}) } : s));
  const id = typeof stats?.sessionId === "string" ? stats.sessionId : null, file = typeof stats?.sessionFile === "string" ? stats.sessionFile : null;
  if (sections.length === 0 && !use) return <div data-testid="stats"><State kind="empty" title="No figures yet. They appear once the AI has answered." /></div>;
  return (
    <div data-testid="stats" className="info">
      {main && <Big says={main.says}>{main.figure}</Big>}
      {use && <Meter name="Context window" used={`${use.used} / ${use.window}`} percent={use.percent} title={use.exact} />}
      {speed && <p className="k-says" data-added="" data-testid="speed">Speed: {speed}</p>}
      <div className="info-groups">{sections.map((s) => <Group key={s.title} s={s} />)}</div>
      {(id || file) && <div className="info-who">{id && <Field label="ID" text={id} />}{file && <Field label="File" text={file} />}</div>}
    </div>
  );
}

export function Stats({ tick, view }: { /** Another number whenever the AI has used something. */ tick: number; view: SessionView | null }) {
  const [stats, setStats] = useState<Record<string, unknown> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [keeps, setKeeps] = useState(false);
  const [speed, setSpeed] = useState<string | null>(null);
  const read = () => { setProblem(null); void sessionStats().then(setStats, (e) => setProblem(String(e))); };
  useEffect(() => { read(); void engineCommand("get_state").then((s) => setSpeed(speedOf(s)), quiet("the line about the speed is left out")); void accountKept().then((k) => setKeeps(Object.keys(k).length > 0), quiet("the line about kept accounts is left out")); }, [tick, view?.fastModeEnabled, view?.slowModeEnabled]);
  if (problem) return <Notice kind="error" actions={<Button dense onClick={read}>Try again</Button>}>{problem}</Notice>;
  return stats === null ? <div data-testid="stats"><State kind="loading" title="Loading…" rows={4} /></div> : <><SessionStatsPanel stats={stats} speed={speed} />{keeps && <p className="k-says" data-testid="keeps">This chat keeps to an account you chose. Change it under Account and model.</p>}</>;
}
