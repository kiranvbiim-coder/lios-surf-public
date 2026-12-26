import { useEffect, useState } from "react";
import type { Dialog, DialogAnswer, HelperView } from "./ipc";
import { isActive } from "./helpersLogic";
import { ux } from "./uxText";
import { Select } from "./kit/Select";

/** Reopening a chat ends what runs in it, so the switch waits for a turn, a question or a helper to finish. */
export const teamSwitchBlocked = (phase: string, working: boolean, questions: number, helpers: HelperView[]) =>
  phase === "busy" || phase === "starting" || working || questions > 0 || helpers.some(isActive);

/** Which chat to reopen after the switch: the same one when something was said in it, else a fresh one. */
export const teamReopen = (sessionId: string | null, turns: { role: string }[]) => (turns.some((t) => t.role === "user") ? sessionId : null);

/** How many helpers may be chosen: one up to what the host allows, never more. */
export const teamSizes = (most: number) => Array.from({ length: most }, (_, i) => ({ id: String(i + 1), label: String(i + 1) }));

/** The plan the AI wants helpers for. Nothing starts until Start; the person can only lower the number of helpers. */
export function TeamCard({ d, draft, keep, answer }: { d: Extract<Dialog, { type: "team" }>; /** An answer that was not taken, or what was half chosen. */ draft?: DialogAnswer; keep?: (a: DialogAnswer) => void; answer: (a: DialogAnswer) => void }) {
  const was = draft?.type === "value" ? draft.value : "", changed = was.startsWith("change:") ? was.slice(7) : "";
  const [most, setMost] = useState(was.startsWith("start:") ? Number(was.slice(6)) : d.most);
  const [changing, setChanging] = useState(changed !== "");
  const [change, setChange] = useState(changed);
  useEffect(() => keep?.({ type: "value", value: change ? `change:${change}` : `start:${most}` }), [change, most]); // eslint-disable-line react-hooks/exhaustive-deps
  const planned = d.helpers.length;
  const tooFew = most < planned;
  return (
    <div className="dialog approval card team-plan" role="alertdialog" aria-label={ux.teamPlanTitle(planned)} aria-modal="false" data-testid="team-plan">
      <div className="dialog-title">{ux.teamPlanTitle(planned)}</div>
      <ul className="team-plan-list">
        {d.helpers.map((h) => (
          <li key={h.name}>
            <span className="team-plan-name">{h.name}</span>
            <span className="team-plan-job">{h.job}</span>
            <span className="team-plan-files">{h.files ? ux.teamFiles(h.files) : ux.teamFilesUnnamed}</span>
          </li>
        ))}
      </ul>
      <p className="team-plan-note">{ux.teamNote}</p>
      <p className="team-plan-note" data-added="">What this will cost is not known beforehand.</p>
      <div className="team-plan-most"><span>{ux.teamMost}</span><Select dense label={ux.teamMost} value={String(most)} choices={teamSizes(d.most)} onChange={(n) => setMost(Number(n))} /></div>
      {tooFew && <p className="team-plan-note" role="status">{ux.teamTooFew(most)}</p>}
      {changing && <textarea aria-label={ux.teamChangeLabel} placeholder={ux.teamChangeLabel} value={change} onChange={(e) => setChange(e.target.value)} autoFocus />}
      <div className="dialog-actions">
        <button className="allow" onClick={() => answer({ type: "value", value: most === d.most ? "start" : `start:${most}` })}>{tooFew ? ux.teamSmaller : ux.teamStart}</button>
        {changing
          ? <button disabled={!change.trim()} onClick={() => answer({ type: "value", value: `change:${change.trim()}` })}>{ux.teamSendChange}</button>
          : <button onClick={() => setChanging(true)}>{ux.teamChange}</button>}
        <button onClick={() => answer({ type: "cancel" })}>{ux.teamCancel}</button>
      </div>
    </div>
  );
}
