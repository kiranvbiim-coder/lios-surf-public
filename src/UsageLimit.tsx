import { Rolling } from "./kit/Rolling";
import { instead, quiet } from "./failed";
import { useNamesHidden, withoutAmounts } from "./accountNames";
import { useEffect, useState } from "react";
import { getUsageLimit, raiseUsageLimit, sessionStats, setUsageLimit } from "./ipc";
import { type Spend, type UsageLimitView, chipText, limitNear, noLimitSet, parseLevels, parseMinutes, spendFrom, stopLine, usageLine, warnLine } from "./usageLimitLogic";
import { ux } from "./uxText";
import { Button, Field, Notice, Row, State } from "./kit/parts";

const centsText = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));

/** Settings > Safety > AI usage limit: a reminder level and a stop level in dollars, and what this chat has used so far as the
 *  engine reports it. The engine counts and stops; nothing here does arithmetic on spend. */
export function UsageLimitSettings({ projectId }: { projectId: string | null }) {
  const [view, setView] = useState<UsageLimitView | null | "unavailable">(null);
  const [spend, setSpend] = useState<Spend | null>(null);
  const [warn, setWarn] = useState("");
  const [stop, setStop] = useState("");
  const [requests, setRequests] = useState(""), [minutes, setMinutes] = useState("");
  const [problem, setProblem] = useState<{ field: "warn" | "stop" | "requests" | "minutes"; why: string } | null>(null);
  const [saved, setSaved] = useState(false), hidden = useNamesHidden();
  const read = () => { if (projectId) void getUsageLimit(projectId, null).then(show, () => setView("unavailable")); };
  const show = (v: UsageLimitView) => { setView(v); setWarn(centsText(v.warnCents)); setStop(centsText(v.stopCents)); setRequests(v.stopRequests === null ? "" : String(v.stopRequests)); setMinutes(v.runMinutes ? String(v.runMinutes) : ""); };
  useEffect(() => {
    if (!projectId) return;
    read();
    void sessionStats().then((s) => setSpend(spendFrom(s)), instead(setSpend, null, "the line about what was used is left out"));
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!projectId) return null;

  const save = () => {
    const parsed = parseLevels(warn, stop, requests);
    if (!parsed.ok) { setProblem({ field: parsed.field, why: parsed.why }); setSaved(false); return; }
    const time = parseMinutes(minutes);
    if (!time.ok) { setProblem({ field: "minutes", why: time.why }); setSaved(false); return; }
    setProblem(null);
    void setUsageLimit(projectId, parsed.warnCents, parsed.stopCents, parsed.stopRequests, time.minutes).then((v) => { show(v); setSaved(true); }, (e) => setProblem({ field: "stop", why: String(e) }));
  };

  const amount = (field: "warn" | "stop" | "requests" | "minutes", label: string, value: string, set: (v: string) => void) => (
    <Row title={label}><span className="p-amount"><Field label={label} labelHidden aria-label={label} type={hidden && field !== "requests" && field !== "minutes" ? "password" : "text"} inputMode={field === "requests" || field === "minutes" ? "numeric" : "decimal"} placeholder={ux.usageEmptyHint} value={value} error={problem?.field === field ? problem.why : undefined} onChange={(v) => { set(v); setSaved(false); }} /></span></Row>
  );
  return (
    <section data-testid="usage-limit"><h4>{ux.usageHeading}</h4>
      <p>{ux.usageIntro}</p>
      {view === null ? <State kind="loading" title="Loading…" rows={3} /> : view === "unavailable" ? <div className="k-actions"><p role="alert">The limit could not be read.</p><Button dense onClick={() => { setView(null); read(); }}>Try again</Button></div> : <>
        <div>
          {amount("warn", ux.usageRemindAt, warn, setWarn)}
          {amount("stop", ux.usageStopAt, stop, setStop)}
          {amount("requests", ux.usageStopRequestsAt, requests, setRequests)}
          {amount("minutes", ux.usageMinutesAt, minutes, setMinutes)}
        </div>
        <div className="k-actions"><Button onClick={save}>Save</Button></div>
        <p className="k-says" data-testid="usage-guarantee">{ux.usageGuarantee} {ux.usageHelpersLate} {ux.usageMinutesSays}</p>
        {saved && <Notice>{ux.usageSaved}</Notice>}
        {noLimitSet(view) && <p className="k-says" data-testid="usage-none-set">{ux.usageNoneSet}</p>}
        {view.limitedByAdmin && <p className="k-says">{ux.usageAdminLowered}</p>}
        {view.policyProblem && <p className="k-says">{ux.usagePolicyProblem}</p>}
        {view.note && <p className="k-says">{view.note}</p>}
      </>}
      {spend && <p data-testid="usage-so-far">{withoutAmounts(usageLine(spend, view !== null && view !== "unavailable" ? view : null), hidden)}</p>}
    </section>
  );
}

/** One calm line in the chat. `warn`: the reminder level was passed. `stop`: the limit stopped a turn, with what happened, that
 *  nothing was lost, and the button for the next step. `initial` is for tests: it skips the lookups. */
export function UsageLimitLine({ kind, projectId, sessionId, onRaised, initial }: {
  kind: "warn" | "stop" | "stopRequests"; projectId: string | null; sessionId: string | null; onRaised: (view: UsageLimitView) => Promise<void>;
  initial?: { view: UsageLimitView; spend: Spend };
}) {
  const [view, setView] = useState<UsageLimitView | null>(initial?.view ?? null);
  const [spend, setSpend] = useState<Spend | null>(initial?.spend ?? null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false), hidden = useNamesHidden();
  useEffect(() => {
    if (initial || !projectId) return;
    void getUsageLimit(projectId, sessionId).then(setView, quiet("the figures stay as they were"));
    void sessionStats().then((s) => setSpend(spendFrom(s)), quiet("the figures stay as they were"));
  }, [projectId, sessionId, initial]);

  if (kind === "warn") return <p className="notice usage-limit" role="status" data-testid="usage-warn">{view && spend ? withoutAmounts(warnLine(spend, view), hidden) : ux.usageWarnNoFigure}</p>;
  if (!view) return null;
  const raise = () => {
    if (!projectId || !sessionId) return;
    setBusy(true); setFailed(false);
    void raiseUsageLimit(projectId, sessionId).then(onRaised, () => { setFailed(true); setBusy(false); });
  };
  return (
    <div className="notice usage-limit" role="alert" data-testid="usage-stop">
      <p>{withoutAmounts(stopLine(view, kind === "stopRequests" ? "requests" : "money"), hidden)}</p>
      {view.canRaise && <div className="module-actions"><button type="button" disabled={busy || !projectId || !sessionId} onClick={raise}>{ux.usageRaiseButton}</button></div>}
      {failed && <p className="fine">{ux.usageRaiseFailed}</p>}
    </div>
  );
}

/** The small calm chip in the chat header: "About $0.42 used", or "12 requests" for a sign-in that reports no price, and
 *  "No usage limit set" while nothing is set. Refreshed from the engine's session figures after each turn (`tick`). `initial` is for tests. */
export function UsageChip({ projectId, sessionId, tick, onlyNear = false, initial }: { /** Says nothing until a limit comes near. */ onlyNear?: boolean; projectId: string | null; sessionId: string | null; tick: number; initial?: { view: UsageLimitView | null; spend: Spend } }) {
  const hidden = useNamesHidden();
  const [view, setView] = useState<UsageLimitView | null>(initial?.view ?? null);
  const [spend, setSpend] = useState<Spend | null>(initial?.spend ?? null);
  useEffect(() => {
    if (initial || !projectId || !sessionId) return;
    void getUsageLimit(projectId, sessionId).then(setView, instead(setView, null, "the chip says what was used without the limit"));
    void sessionStats().then((s) => setSpend(spendFrom(s)), instead(setSpend, null, "without figures there is no chip"));
  }, [projectId, sessionId, tick, initial]);
  if (!sessionId || !spend || (onlyNear && !limitNear(spend, view))) return null;
  const said = chipText(spend, view), text = said && hidden && said.includes("$") ? ["Amount hidden", ...said.split(" · ").slice(1)].join(" · ") : said;
  // In a narrow header the chat's title comes first: the second half goes, then the words round the amount. All of it stays on hover.
  const [used, ...rest] = text?.split(" · ") ?? [];
  const [before, amount, after] = used?.startsWith("About ") ? ["About ", used.slice(6, -5), " used"] : ["", used, ""];
  const why = view?.policyProblem ? ux.usagePolicyProblem : null;
  if (!text && !why) return null;
  return <>
    {text && <span className="usage-chip" data-testid="usage-chip" title={`${text}. ${why ?? ux.usageIntro}`}>{before && <span className="usage-words">{before}</span>}{amount && <Rolling>{amount}</Rolling>}{after && <span className="usage-words">{after}</span>}{rest.length > 0 && <span className="usage-rest"> · {rest.join(" · ")}</span>}</span>}
    {why && <span className="usage-chip" data-testid="usage-policy-problem" role="status">{why}</span>}
  </>;
}
