import { type ComponentProps, type ReactNode, type RefObject, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../icons";
import { stands } from "../motion";
import "./kit.css";

// ---- Pressing

type Press = Omit<ComponentProps<"button">, "className" | "style" | "children">;

/** `main`: the yes to a question, the only green button there is. `ink`: the first thing to do anywhere else. `danger`: it takes something away. `quiet`: beside another button, or inside a line. `busy`: pressed, and not done yet. `failed`: the last press did not work; why is said beside it. */
export function Button({ children, main = false, ink = false, big = false, danger = false, quiet = false, dense = false, busy = false, failed = false, icon, keys, type = "button", onClick, ...rest }: Press & { children: ReactNode; main?: boolean; ink?: boolean; /** In a question and beside a finished thing. */ big?: boolean; danger?: boolean; quiet?: boolean; dense?: boolean; busy?: boolean; failed?: boolean; icon?: IconName; /** Its keys, drawn inside it. */ keys?: string }) {
  const look = ["k-button", main && "main", ink && "ink", big && "big", danger && "danger", quiet && "quiet", dense && "dense", failed && "wrong"].filter(Boolean).join(" ");
  // A busy button keeps the keyboard and its width; it only does nothing.
  return <button type={type} {...rest} className={look} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={busy ? (e) => e.preventDefault() : onClick}>{busy ? <i className="k-spin" aria-hidden="true" /> : failed ? <Icon name="alert" size={16} /> : icon && <Icon name={icon} size={16} />}{children}{keys && <Kbd keys={keys} />}</button>;
}

/** A button that is only a sign: its words are read out and shown on hover. */
export function IconButton({ icon, label, dense = false, danger = false, busy = false, failed = false, pressed, onClick, ...rest }: Press & { icon: IconName; label: string; dense?: boolean; danger?: boolean; busy?: boolean; failed?: boolean; pressed?: boolean }) {
  return <button type="button" title={label} {...rest} className={`k-icon${dense ? " dense" : ""}${danger ? " danger" : ""}${failed ? " wrong" : ""}`} aria-label={label} aria-pressed={pressed} aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={busy ? undefined : onClick}>{busy ? <i className="k-spin" aria-hidden="true" /> : <Icon name={icon} size={16} />}</button>;
}

// ---- Choosing

/** On or off, at once. `busy`: the change is being saved. `failed`: it was not kept; the row says why. */
export function Switch({ label, on, onChange, disabled, busy = false, failed = false }: { label: string; on: boolean; onChange: (on: boolean) => void; disabled?: boolean; busy?: boolean; failed?: boolean }) {
  return <button type="button" className={`k-switch${failed ? " wrong" : ""}`} role="switch" aria-checked={on} aria-label={label} aria-busy={busy || undefined} disabled={disabled} onClick={() => { if (!busy) onChange(!on); }} />;
}

/** One of several things that can all be chosen, or a yes that is sent with a form. */
export function Tick({ children, on, onChange, disabled, error }: { children: ReactNode; on: boolean | "some"; onChange: (on: boolean) => void; disabled?: boolean; /** What is wrong with leaving it as it is. */ error?: string }) {
  const id = useId();
  return <>
    <label className="k-check"><input ref={(el) => { if (el) el.indeterminate = on === "some"; }} type="checkbox" className="k-tick" checked={on === true} disabled={disabled} aria-invalid={error ? true : undefined} aria-describedby={error ? id : undefined} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>
    {error && <p id={id} className="k-wrong" role="alert">{error}</p>}
  </>;
}

// ---- Writing

interface Written { /** Its name; read out also when it is not drawn. */ label: string; labelHidden?: boolean; value: string; onChange: (value: string) => void; /** One sentence under it. */ says?: string; /** What is wrong with it, instead of that sentence. */ error?: string; busy?: boolean }
type Rest<T extends "input" | "textarea"> = Omit<ComponentProps<T>, "className" | "style" | "value" | "onChange" | "children">;

function Labelled({ id, label, labelHidden, says, error, short, busy, children }: Pick<Written, "label" | "labelHidden" | "says" | "error" | "busy"> & { id: string; short?: boolean; children: ReactNode }) {
  return (
    <div className={`k-field${short ? " short" : ""}`}>
      <label htmlFor={id} className={labelHidden ? "sr-only" : undefined}>{label}</label>
      <div className="k-input-wrap">{children}{busy && <i className="k-spin" aria-hidden="true" />}</div>
      {error ? <p id={`${id}-says`} className="k-wrong" role="alert">{error}</p> : says && <p id={`${id}-says`} className="k-says">{says}</p>}
    </div>
  );
}
const told = (id: string, p: Written) => ({ id, className: "k-input", value: p.value, "aria-invalid": p.error ? (true as const) : undefined, "aria-busy": p.busy || undefined, ...(p.error || p.says ? { "aria-describedby": `${id}-says` } : {}) });

/** One line to write in. `short`: a figure. */
export function Field({ label, labelHidden, value, onChange, says, error, busy, short, ...rest }: Written & Rest<"input"> & { short?: boolean }) {
  const id = useId(), p = { label, labelHidden, value, onChange, says, error, busy };
  return <Labelled id={id} short={short} {...p}><input type="text" autoComplete="off" {...rest} {...told(id, p)} onChange={(e) => onChange(e.target.value)} /></Labelled>;
}

/** Several lines to write in. */
export function TextArea({ label, labelHidden, value, onChange, says, error, busy, rows = 4, ...rest }: Written & Rest<"textarea">) {
  const id = useId(), p = { label, labelHidden, value, onChange, says, error, busy };
  return <Labelled id={id} {...p}><textarea rows={rows} {...rest} {...told(id, p)} onChange={(e) => onChange(e.target.value)} /></Labelled>;
}

// ---- Order

/** What is opened grows from its line and goes back into it, and turns round at any moment from where it is. Gives back whether it is drawn: until it is gone. Nothing moves when it is open at first. */
function useGrowing(open: boolean, box: RefObject<HTMLElement | null>): boolean {
  const [leaving, setLeaving] = useState(false), was = useRef(open), run = useRef<Animation | null>(null);
  if (was.current && !open && !leaving) setLeaving(true);
  useLayoutEffect(() => {
    const el = box.current;
    if (was.current === open) return;
    was.current = open;
    if (!el || stands()) { setLeaving(false); return; }
    const from = run.current ? el.getBoundingClientRect().height : open ? 0 : el.scrollHeight;
    run.current?.cancel();
    const full = el.getBoundingClientRect().height;
    const a = el.animate([{ height: `${from}px`, overflow: "clip", opacity: open ? .2 : 1 }, { height: `${open ? full : 0}px`, overflow: "clip", opacity: open ? 1 : 0 }], { duration: open ? 260 : 180, easing: "cubic-bezier(.25, 1, .5, 1)" });
    run.current = a;
    a.onfinish = () => { run.current = null; if (!open) setLeaving(false); };
  }, [open, box, leaving]);
  return open || leaving;
}

/** A line that opens what stands under it. By itself, or led by `open` and `onToggle`. */
export function Fold({ title, note, children, start = false, open: led, onToggle }: { title: ReactNode; /** A few words at the end of the line. */ note?: string; children: ReactNode; /** Open at first. */ start?: boolean; open?: boolean; onToggle?: () => void }) {
  const [own, setOwn] = useState(start);
  const id = useId(), open = led ?? own, body = useRef<HTMLDivElement>(null), there = useGrowing(open, body);
  return (
    <div className="k-fold">
      <button type="button" className="k-fold-head" aria-expanded={open} aria-controls={id} onClick={() => (onToggle ? onToggle() : setOwn(!own))}><Icon name="chevronRight" size={16} /><span>{title}</span>{note && <small>{note}</small>}</button>
      {there && <div ref={body} id={id} className="k-fold-body" inert={!open}>{children}</div>}
    </div>
  );
}

/** The tab a key goes to, or null: arrows go round, Home and End to the ends. */
export function nextTab(at: number, count: number, key: string): number | null {
  return key === "ArrowRight" ? (at + 1) % count : key === "ArrowLeft" ? (at - 1 + count) % count : key === "Home" ? 0 : key === "End" ? count - 1 : null;
}

/** The subjects of one sheet, one in view. */
export function Tabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: readonly { id: T; label: string; count?: number; disabled?: boolean; /** Something in it could not be read or saved. */ failed?: boolean }[]; value: T; onChange: (id: T) => void }) {
  const row = useRef<HTMLDivElement>(null);
  return (
    <div ref={row} className="k-tabs" role="tablist" aria-label={label} onKeyDown={(e) => {
      const free = tabs.filter((t) => !t.disabled), to = nextTab(Math.max(0, free.findIndex((t) => t.id === value)), free.length, e.key);
      if (to === null) return;
      e.preventDefault(); onChange(free[to].id); const next = row.current?.children[tabs.indexOf(free[to])] as HTMLElement | undefined; next?.focus(); next?.scrollIntoView({ block: "nearest", inline: "nearest" }); // WebKit leaves a tab that is half in view where it is
    }}>
      {tabs.map((t) => <button key={t.id} type="button" className="k-tab" role="tab" aria-selected={t.id === value} disabled={t.disabled} tabIndex={t.id === value ? 0 : -1} onClick={() => onChange(t.id)}>{t.label}{t.count !== undefined && <span className="k-count">{t.count}</span>}{t.failed && <Icon name="alert" size={14} className="k-wrong" />}</button>)}
    </div>
  );
}

/** One setting or one thing: its name, one sentence, and one control at the right (under it where there is no room). `dense`: the sentence stands beside the name, for a long list of like rows. */
export function Row({ title, says, dense = false, error, children }: { title: ReactNode; says?: ReactNode; dense?: boolean; /** Why the last change of it did not hold. */ error?: string; children?: ReactNode }) {
  return <div className={`k-row${dense ? " dense" : ""}`}><div><span className="k-row-title">{title}</span>{says && <p className="k-says">{says}</p>}{error && <p className="k-wrong" role="alert">{error}</p>}</div>{children && <span className="k-control">{children}</span>}</div>;
}

/** Facts under each other, their values on one edge. */
export const DataList = ({ label, children }: { label: string; children: ReactNode }) => <dl className="k-data" aria-label={label}>{children}</dl>;
/** One fact: its name and its value, figures with digits of one width. `mono`: a path or a number to compare letter by letter. */
export function DataRow({ name, value, says, mono = false, busy = false, error, children }: { name: string; value?: ReactNode; says?: string; mono?: boolean; busy?: boolean; error?: string; /** Something to do with it, at the right. */ children?: ReactNode }) {
  return <div className="k-data-row"><dt>{name}</dt><dd className={mono ? "mono" : undefined}>{busy ? <i className="k-bone" aria-label="Loading" /> : error ? <span className="k-wrong">{error}</span> : value}{says && <small>{says}</small>}</dd>{children && <dd className="k-control">{children}</dd>}</div>;
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return <section className="k-card" aria-label={title}>{title && <h3>{title}</h3>}{children}</section>;
}

/** A whole page: a head of 56, what scrolls, and a foot when something is decided at its end. */
export function Page({ title, actions, foot, children }: { title: string; actions?: ReactNode; foot?: ReactNode; children: ReactNode }) {
  return <section className="k-page" aria-label={title}><header className="k-head"><h2>{title}</h2>{actions}</header><div className="k-body" tabIndex={-1}><div className="k-body-in">{children}</div></div>{foot && <footer className="k-end">{foot}</footer>}</section>;
}

// ---- Saying

const MARK = { quiet: null, active: null, success: "check", warning: "warning", danger: "x" } as const;
/** One or two words about the state of a thing. Its colour is never alone: each kind has its own sign. */
export function Badge({ kind = "quiet", children }: { kind?: keyof typeof MARK; children: ReactNode }) {
  const mark = MARK[kind];
  return <span className={`k-badge ${kind}`}>{mark ? <Icon name={mark} size={12} /> : kind === "active" && <i aria-hidden="true" />}{children}</span>;
}

const MAC = typeof navigator === "undefined" || /Mac|iP(hone|ad)/.test(navigator.platform);
const NAMES: Record<string, string> = MAC ? { mod: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧", enter: "↵", up: "↑", down: "↓", left: "←", right: "→", esc: "esc" } : { mod: "Ctrl", ctrl: "Ctrl", alt: "Alt", shift: "Shift", enter: "Enter", up: "↑", down: "↓", left: "←", right: "→", esc: "Esc" };
/** Keys as caps, "mod+k": the names this computer uses for them. */
export function Kbd({ keys }: { keys: string }) {
  const names = keys.split("+").map((k) => NAMES[k] ?? k.toUpperCase());
  return <span className="k-keys" aria-label={names.join(" ")}><kbd aria-hidden="true">{names.join(MAC ? "" : "+")}</kbd></span>;
}

/** How much is left: a name, the words for it, and a line. `left` null: nobody says, so there is no line. `compact`: all three on one line. */
export function Bar({ label, left, says = left === null ? "No figure" : `${Math.round(left)}% left`, detail, compact = false, kind }: { label: string; /** 0 to 100. */ left: number | null; says?: string; detail?: string; compact?: boolean; kind?: "low" | "none" }) {
  const part = Math.max(0, Math.min(100, left ?? 0));
  const look = kind ?? (left !== null && part <= 15 ? (part === 0 ? "none" : "low") : "");
  return (
    <div className={`k-bar ${look}${compact ? " compact" : ""}`} {...(left === null ? {} : { role: "meter", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(part), "aria-valuetext": says })}>
      <span>{label}</span><span className="k-bar-says">{says}</span>{left !== null && <svg className="k-bar-line" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="4" /><rect width={part} height="4" /></svg>}{detail && <small>{detail}</small>}
    </div>
  );
}

/** A thin line of how far something got or how big it is, where the words beside it already say the figure. `meter`: a size, not work going on. */
export function Line({ label, value, max, meter = false, className, ...rest }: { label: string; value: number; max: number; meter?: boolean; className?: string; "data-below"?: boolean }) {
  // Drawn here: the system's own bar takes the system's colours (green on a Mac), not the window's.
  const full = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return <svg {...rest} className={className ? `k-line ${className}` : "k-line"} role={meter ? "meter" : "progressbar"} aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} viewBox="0 0 100 10" preserveAspectRatio="none">
    <rect width="100" height="10" /><rect width={full} height="10" />
  </svg>;
}

/** What the person should know, in one shape: said quietly, as a warning, or as an error (which is read out at once). */
export function Notice({ kind = "quiet", children, actions, ...rest }: { kind?: "quiet" | "warning" | "error"; children: ReactNode; actions?: ReactNode; "data-testid"?: string }) {
  return <div {...rest} className={`k-notice ${kind}`} role={kind === "error" ? "alert" : "status"}><Icon name={kind === "quiet" ? "info" : kind === "warning" ? "warning" : "alert"} size={16} /><div>{children}{actions && <div className="k-actions">{actions}</div>}</div></div>;
}

/** What stands where a list would: nothing yet, still coming, or it could not be read. Always with the next thing to do, when there is one. `rows`: as many grey rows as will come, so nothing jumps when they do. */
export function State({ kind, title, says, rows = 0, children }: { kind: "empty" | "loading" | "error"; title: string; says?: string; rows?: number; children?: ReactNode }) {
  if (kind === "loading" && rows > 0) return <div className="k-bones" role="status" aria-label={title}>{Array.from({ length: rows }, (_, i) => <i key={i} className="k-bone" />)}</div>;
  return <div className="k-state" role={kind === "error" ? "alert" : "status"}>{kind === "loading" ? <i className="k-spin" aria-hidden="true" /> : kind === "error" && <Icon name="alert" size={20} />}<strong>{title}</strong>{says && <p>{says}</p>}{children && <div className="k-actions">{children}</div>}</div>;
}
