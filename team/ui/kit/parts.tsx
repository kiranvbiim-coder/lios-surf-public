// LiOS-Surf src/kit/parts.tsx, 3535b1b71ae334f4cfbcd78aa0daf6f1f8f7ff3b; copied by tools/take-kit.ts
// @ts-nocheck checked in LiOS-Surf, with its own settings
import { type ReactNode, useId, useRef, useState } from "react";
import { Icon } from "./icons";
import "./kit.css";

/** On or off, at once. */
export function Switch({ label, on, onChange, disabled }: { label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return <button type="button" className="k-switch" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} />;
}

/** One of several things that can all be chosen, or a yes that is sent with a form. */
export function Tick({ children, on, onChange, disabled }: { children: ReactNode; on: boolean | "some"; onChange: (on: boolean) => void; disabled?: boolean }) {
  return <label className="k-check"><input ref={(el) => { if (el) el.indeterminate = on === "some"; }} type="checkbox" className="k-tick" checked={on === true} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>;
}

/** One of a few, all in view, each with a second line. */
export function Radios({ label, value, choices, onChange }: { label: string; value: string | null; choices: { id: string; label: string; detail?: string }[]; onChange: (id: string) => void }) {
  const name = useId();
  return (
    <fieldset className="k-radio">
      <legend>{label}</legend>
      {choices.map((c) => <label key={c.id}><input type="radio" name={name} checked={c.id === value} onChange={() => onChange(c.id)} /><span>{c.label}{c.detail && <small>{c.detail}</small>}</span></label>)}
    </fieldset>
  );
}

/** A line that opens what stands under it. */
export function Fold({ title, children, open: first = false }: { title: ReactNode; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(first);
  const id = useId();
  return (
    <div className="k-fold">
      <button type="button" className="k-fold-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}><Icon name="chevronRight" size={16} /><span>{title}</span></button>
      {open && <div id={id} className="k-fold-body">{children}</div>}
    </div>
  );
}

/** The tab a key goes to, or null: arrows go round, Home and End to the ends. */
export function nextTab(at: number, count: number, key: string): number | null {
  return key === "ArrowRight" ? (at + 1) % count : key === "ArrowLeft" ? (at - 1 + count) % count : key === "Home" ? 0 : key === "End" ? count - 1 : null;
}

/** The subjects of one sheet, one in view. */
export function Tabs({ label, tabs, value, onChange }: { label: string; tabs: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  const row = useRef<HTMLDivElement>(null);
  return (
    <div ref={row} className="k-tabs" role="tablist" aria-label={label} onKeyDown={(e) => {
      const to = nextTab(Math.max(0, tabs.findIndex((t) => t.id === value)), tabs.length, e.key);
      if (to === null) return;
      e.preventDefault(); onChange(tabs[to].id); (row.current?.children[to] as HTMLElement | undefined)?.focus();
    }}>
      {tabs.map((t) => <button key={t.id} type="button" className="k-tab" role="tab" aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} onClick={() => onChange(t.id)}>{t.label}</button>)}
    </div>
  );
}

/** How much is left: a name, the words for it, and a line. */
export function Bar({ label, left, says = `${Math.round(left)} % left`, detail }: { label: string; /** 0 to 100. */ left: number; says?: string; detail?: string }) {
  const part = Math.max(0, Math.min(100, left));
  return (
    <div className={`k-bar${part <= 15 ? " low" : ""}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part)} aria-valuetext={says}>
      <span>{label}</span><span>{says}</span><i><i style={{ width: `${part}%` }} /></i>{detail && <small>{detail}</small>}
    </div>
  );
}

/** One setting or one thing: its name, one sentence, and one control at the right (under it where the window is narrow). */
export function Row({ title, says, children }: { title: ReactNode; says?: ReactNode; children?: ReactNode }) {
  return <div className="k-row"><div>{title}{says && <p>{says}</p>}</div>{children && <span className="k-control">{children}</span>}</div>;
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return <section className="k-card" aria-label={title}>{title && <h3>{title}</h3>}{children}</section>;
}

/** What the person should know, in one shape: said quietly, as a warning, or as an error (which is read out at once). */
export function Notice({ kind = "quiet", children, actions }: { kind?: "quiet" | "warning" | "error"; children: ReactNode; actions?: ReactNode }) {
  return <div className={`k-notice ${kind}`} role={kind === "error" ? "alert" : "status"}><Icon name="alert" size={18} /><div>{children}{actions && <div className="k-actions">{actions}</div>}</div></div>;
}

/** What stands where a list would: nothing yet, still coming, or it could not be read. Always with the next thing to do, when there is one. */
export function State({ kind, title, says, children }: { kind: "empty" | "loading" | "error"; title: string; says?: string; children?: ReactNode }) {
  return <div className="k-state" role={kind === "error" ? "alert" : "status"}>{kind === "loading" && <i className="k-spin" aria-hidden="true" />}<strong>{title}</strong>{says && <p>{says}</p>}{children}</div>;
}

/** `main`: the one thing this view is for. */
export function Button({ children, main = false, onClick, disabled, type = "button" }: { children: ReactNode; main?: boolean; onClick?: () => void; disabled?: boolean; type?: "button" | "submit" }) {
  return <button type={type} className={`k-button${main ? " main" : ""}`} onClick={onClick} disabled={disabled}>{children}</button>;
}
