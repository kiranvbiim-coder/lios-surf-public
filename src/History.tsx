import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Notice } from "./kit/parts";
import { Icon } from "./icons";
import { newLook } from "./newlook/look";
import { Asks } from "./pageParts";
import { Diff } from "./Git";
import { Timeline } from "./scene/Timeline";
import type { Moment } from "./scene/timelineLogic";
import { brand } from "./brand";
import { CHANGE_WORD, GO_BACK, type HistoryData, type HistoryStep, NOTHING_YET, NOW_LABEL, compareWith, confirmText, doneText, filesSummary, goBackTo, loadHistory, stepTitle, whenText } from "./historyLogic";

/** What the tab shows for one folder's history. Everything it needs comes in as props, so what it says can be read without a running app. */
export function HistoryList({ data, now, asking, busy, working = false, notice, problem, onAgain, onAsk, onConfirm, onCancel, compared, onCompare }: {
  data: HistoryData | null;
  now: Date;
  asking: string | null;
  busy: boolean;
  /** The AI is in the middle of a turn: putting files back now would mix old and new ones. */
  working?: boolean;
  notice: string | null;
  problem: string | null;
  /** The steps could not be read: ask for them once more. */
  onAgain?: () => void;
  onAsk: (id: string) => void;
  onConfirm: (step: HistoryStep) => void;
  onCancel: () => void;
  /** One step held against the files as they are now: null text while it is being read. */
  compared?: { id: string; text: string | null } | null;
  onCompare?: (id: string) => void;
}) {
  const list = useRef<HTMLUListElement>(null), [at, setAt] = useState<string | null>(null);
  const steps = data?.steps ?? [], looked = Math.max(0, steps.findIndex((s) => s.id === (asking ?? at)));
  // The line runs from the oldest at the left to now at the right; the list has the newest first.
  const moments = useMemo<Moment[]>(() => (data?.steps ?? []).map((s) => ({ id: s.id, when: whenText(s.time, new Date()), what: brand(stepTitle(s)), kind: s.kind, files: s.files.length + s.moreFiles })).reverse(), [data]);
  const show = (i: number) => { const s = steps[steps.length - 1 - i]; if (!s) return; setAt(s.id); list.current?.querySelector(`[data-step="${CSS.escape(s.id)}"]`)?.scrollIntoView({ block: "nearest" }); };
  return (
    <div className="history" data-testid="history-pane">
      <h2 className="history-title">{newLook() ? "Earlier versions" : "History"}</h2>
      {newLook() && <p className="k-says">Kept on this computer. Not kept: key and password files such as .env, installed packages, other projects inside the folder and files over 20 MB.</p>}
      {data === null && !problem && <p className="k-says" role="status">Looking at the saved steps…</p>}
      {data?.reason && <p className="k-says" data-testid="history-reason">{brand(data.reason)}</p>}
      {notice && <Notice>{notice}</Notice>}
      {problem && <p className="k-wrong" role="alert">{brand(problem)}</p>}
      {problem && data === null && onAgain && <div className="k-actions" data-added=""><Button dense onClick={onAgain}>Try again</Button></div>}
      {working && data && data.steps.length > 1 && <p className="k-says" role="status">The AI is working. You can go back when it is done.</p>}
      {data && data.steps.length === 0 && !data.reason && (newLook() ? <p className="files-none" role="status"><Icon name="clock" size={28} /><span>{NOTHING_YET}</span></p> : <p className="k-says">{NOTHING_YET}</p>)}
      {steps.length > 1 && <div className="history-line" data-added=""><Timeline moments={moments} at={steps.length - 1 - looked} now={steps.length - 1} onLook={(i) => { if (asking === null) show(i); }} onAsk={(i) => { const s = steps[steps.length - 1 - i]; if (s && i < steps.length - 1 && !busy && !working && asking === null) { show(i); onAsk(s.id); } }} label="Saved steps. Left and right move, Enter asks to go back." /></div>}
      {data && data.steps.length > 0 && (
        <ul ref={list} className="history-list" aria-label="Saved steps, newest first">
          {data.steps.map((step, index) => {
            const open = asking === step.id;
            const files = step.files.slice(0, 3);
            const rest = step.files.length - files.length + step.moreFiles;
            return (
              <li key={step.id} data-step={step.id} className={`hstep${open ? " asking" : ""}${at === step.id ? " looked" : ""}`} data-testid="history-step">
                <p className="hs-label">{brand(stepTitle(step))}</p>
                <p className="hs-meta">{whenText(step.time, now)} · {filesSummary(step)}{index === 0 && <> <Badge kind="active">{NOW_LABEL}</Badge></>}</p>
                {files.length > 0 && (
                  <ul className="hs-files">
                    {files.map((f) => <li key={f.path}>{brand(f.path)} ({CHANGE_WORD[f.change]})</li>)}
                    {rest > 0 && <li>and {rest} more</li>}
                  </ul>
                )}
                {open ? (
                  <Asks role="alert" answers={<><Button main data-confirm="" disabled={busy || working} onClick={() => onConfirm(step)}>{busy ? "Putting your files back…" : "Go back"}</Button><Button quiet disabled={busy} onClick={onCancel}>Cancel</Button></>}><p>{confirmText(step, now)}</p></Asks>
                ) : (
                  index > 0 && <div className="hs-actions">{newLook() && onCompare && <Button dense quiet aria-expanded={compared?.id === step.id} aria-label={`Compare: ${brand(stepTitle(step))}`} onClick={() => onCompare(step.id)}>{compared?.id === step.id ? "Close comparison" : "Compare"}</Button>}<Button dense disabled={busy || working || asking !== null} aria-label={`${GO_BACK}: ${brand(stepTitle(step))}`} onClick={() => onAsk(step.id)}>{GO_BACK}</Button></div>
                )}
                {compared?.id === step.id && (compared.text === null ? <p className="k-says" role="status">Comparing…</p>
                  : compared.text ? <Diff text={brand(compared.text)} label="What changed since this version" /> : <p className="k-says" role="status">Nothing is different from your files now.</p>)}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** The History tab: the steps the assistant took in this folder, newest first, each with a way back. `version` changes whenever files may have changed. */
export function History({ projectId, version, working = false }: { projectId: string | null; version: number; working?: boolean }) {
  const [data, setData] = useState<HistoryData | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const going = useRef(false), [again, setAgain] = useState(0);
  const [compared, setCompared] = useState<{ id: string; text: string | null } | null>(null);
  useEffect(() => { setCompared(null); }, [projectId, version]);
  const compare = (id: string) => {
    if (!projectId || compared?.id === id) return setCompared(null);
    setCompared({ id, text: null });
    compareWith(projectId, id).then((text) => setCompared((c) => (c?.id === id ? { id, text } : c)), (e) => { setCompared(null); setProblem(String(e)); });
  };

  useEffect(() => { setData(null); setAsking(null); setNotice(null); setProblem(null); }, [projectId]);
  useEffect(() => {
    if (!projectId || going.current) return;
    let live = true;
    loadHistory(projectId).then((d) => live && (setData(d), setProblem(null)), (e) => live && setProblem(String(e)));
    return () => { live = false; };
  }, [projectId, version, again]);

  const confirm = useCallback((step: HistoryStep) => {
    if (!projectId) return;
    going.current = true;
    setBusy(true);
    goBackTo(projectId, step.id).then(
      (d) => { setData(d); setAsking(null); setProblem(null); setNotice(doneText(step, new Date())); },
      (e) => { setProblem(String(e)); setAsking(null); },
    ).finally(() => { going.current = false; setBusy(false); });
  }, [projectId]);

  if (!projectId) return <div className="history"><h2 className="history-title">History</h2><p className="k-says">Open a folder to see its history.</p></div>;
  return <HistoryList compared={compared} onCompare={compare} data={data} now={new Date()} asking={asking} busy={busy} working={working} notice={notice} problem={problem} onAgain={() => { setProblem(null); setAgain((n) => n + 1); }} onAsk={(id) => { setNotice(null); setProblem(null); setAsking(id); }} onConfirm={confirm} onCancel={() => setAsking(null)} />;
}
