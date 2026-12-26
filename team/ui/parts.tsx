import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./kit/icons.tsx";
import { Notice as KitNotice } from "./kit/parts.tsx";
import "./team.css";
import { draftsOf, type Drafts } from "./drafts.ts";
import type { Person, TeamSource } from "./source.ts";

/** Draws again whenever the source says something changed. */
export function useTeam(source: TeamSource): TeamSource {
  const n = useRef(0);
  useSyncExternalStore((cb) => source.subscribe(() => { n.current++; cb(); }), () => n.current, () => 0);
  return source;
}
/** Draws again only when `pick` gives something else: a letter in the box is no reason to draw the conversation. */
export function useDraft<T>(source: TeamSource, pick: (d: Drafts) => T): T { const d = draftsOf(source), now = () => pick(d); return useSyncExternalStore(d.subscribe, now, now); }

/** One Tab stop for a whole list; arrows, Home and End move inside it. Items carry data-rove. */
export function useRoving(first: string | undefined) {
  const [at, setAt] = useState(first);
  return {
    tab: (id: string) => (id === (at ?? first) ? 0 : -1), setAt,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      const from = e.target as HTMLElement;
      if (!from.hasAttribute("data-rove") || e.altKey || e.ctrlKey || e.metaKey) return;
      const all = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-rove]")], i = all.indexOf(from);
      const to = { ArrowDown: all[i + 1], ArrowUp: all[i - 1], Home: all[0], End: all.at(-1) }[e.key];
      if (!to) return;
      e.preventDefault(); setAt(to.dataset.rove); to.focus();
    },
  };
}

const HUES = 8;
const hue = (id: string): number => { let h = 0; for (const c of id) h = (h * 31 + c.codePointAt(0)!) >>> 0; return h % HUES; };
/** Same person, same colour, on every computer (ui/team.css has the colours). The name is always beside it or in the label: never colour alone. */
export const hueOf = (id: string): string => `var(--hue-${hue(id)})`;
/** s: in a list or on a card. */
export function Face({ person, size }: { person: Person | undefined; size?: "s" }) {
  const letter = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(person?.name.trim() || "?")][0]!.segment.toUpperCase();
  return <span className={`face hue-${hue(person?.id ?? "?")}${person && !person.here ? " off" : ""}${size ? ` ${size}` : ""}`} aria-hidden="true">{letter}</span>;
}
export const AiFace = () => <span className="face ai" aria-hidden="true">AI</span>;

/** The one root: tokens and base styles hold only inside it (ui/kit/tokens.css, ui/team.css). Every screen of ours stands in it. */
export function Team({ children }: { children: ReactNode }) { return <div className="team">{children}</div>; }

/** The kit's button with what it lacks so far: quiet, danger, dense, only an icon (then `label` is its name), and everything else a button takes. */
export function Button({ main, quiet, danger, dense, icon, label, className, children, ...rest }: ComponentProps<"button"> & { main?: boolean; quiet?: boolean; danger?: boolean; dense?: boolean; icon?: IconName; label?: string }) {
  return <button type="button" className={["k-button", main && "main", quiet && "quiet", danger && "danger", dense && "dense", icon && "only-icon", className].filter(Boolean).join(" ")} {...(label ? { "aria-label": label, title: label } : {})} {...rest}>{icon ? <Icon name={icon} size={16} /> : children}</button>;
}

/** A question in its place. The keyboard starts on the safe answer, and Escape is that answer. */
export function Ask({ question, yes, no, busy, slow, onYes, onNo, children }: { /** can't be taken back: the yes is there only a moment later, so that no second press of a double click meets it */ slow?: boolean; children?: ReactNode; question: string; yes: string; no: string; busy?: boolean; onYes: () => void; onNo: () => void }) {
  const [early, setEarly] = useState(!!slow); useEffect(() => { if (!slow) return; const t = setTimeout(() => setEarly(false), 600); return () => clearTimeout(t); }, [slow]);
  return <div className="ask" role="alertdialog" aria-label={question} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); onNo(); } }}><p>{question}</p>{children}<div className="t-row"><Button autoFocus onClick={onNo}>{no}</Button><Button danger disabled={busy || early} onClick={onYes}>{yes}</Button></div></div>;
}

/** What stands at the right of a screen, one thing at a time. It takes the focus and gives it back; Escape closes it. */
export function Pane({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null), id = useId();
  useEffect(() => { const back = document.activeElement as HTMLElement | null; ref.current?.focus(); return () => back?.focus?.(); }, []);
  return <aside className="pane" ref={ref} tabIndex={-1} aria-labelledby={id} onKeyDown={(e) => { if (e.key === "Escape" && !e.nativeEvent.isComposing) { e.preventDefault(); onClose(); } }}>
    <header className="topbar"><h2 id={id} className="t-grow">{title}</h2><Button quiet onClick={onClose}>Close</Button></header><div className="pane-body">{children}</div></aside>;
}

/** A quiet word about someone or something. here: with a green dot, never the dot alone. */
export function Badge({ here, warn, children }: { here?: boolean; warn?: boolean; children: ReactNode }) { return <span className={`badge${here ? " here" : warn ? " warn" : ""}`}>{children}</span>; }

/** What else can be done with a row, behind one button. The browser's own popover: it closes on a press elsewhere and on Escape. */
export function More({ label, items, tabIndex }: { label: string; items: { says: string; danger?: boolean; go: () => void }[]; tabIndex?: number }) {
  const [open, setOpen] = useState(false), was = useRef(false), button = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null), close = () => { setOpen(false); button.current?.focus(); };
  useLayoutEffect(() => {
    const el = box.current; if (!open || !el) return;
    el.showPopover?.(); const at = button.current!.getBoundingClientRect(), up = at.bottom + el.offsetHeight + 12 > innerHeight, set = (k: string, v: number) => el.style.setProperty(k, `${Math.max(8, v)}px`);
    set("left", at.right - el.offsetWidth); set("top", up ? at.top - el.offsetHeight - 4 : at.bottom + 4); el.querySelector<HTMLElement>("button")?.focus();
    const moved = () => setOpen(false); window.addEventListener("scroll", moved, true); window.addEventListener("resize", moved); return () => { window.removeEventListener("scroll", moved, true); window.removeEventListener("resize", moved); };
  }, [open]);
  return <><Button ref={button} quiet dense icon="more" label={label} tabIndex={tabIndex} aria-haspopup="menu" aria-expanded={open} onPointerDown={() => { was.current = open; }} onClick={() => { setOpen(!was.current && !open); was.current = false; }} />
    {open && <div ref={box} popover="auto" className="k-pop t-menu" role="menu" aria-label={label} onToggle={(e) => { if (e.newState === "closed") setOpen(false); }} onKeyDown={(e) => {
      const all = [...e.currentTarget.querySelectorAll("button")], i = all.indexOf(document.activeElement as HTMLButtonElement), to = e.key === "ArrowDown" ? (i + 1) % all.length : e.key === "ArrowUp" ? (i - 1 + all.length) % all.length : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : -1;
      if (to >= 0) { e.preventDefault(); all[to]!.focus(); } else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); close(); }
    }}>{items.map((x) => <Button key={x.says} role="menuitem" tabIndex={-1} quiet danger={x.danger} onClick={() => { close(); x.go(); }}>{x.says}</Button>)}</div>}</>;
}

/** The kit's notice, always with a title of its own. */
export function Notice({ title, children, tone, actions }: { title: string; children?: ReactNode; tone?: "warn" | "bad"; actions?: ReactNode }) {
  return <KitNotice kind={tone === "bad" ? "error" : tone === "warn" ? "warning" : "quiet"} actions={actions}><strong>{title}</strong>{children && <p>{children}</p>}</KitNotice>;
}

/** The browser's own dialog: it keeps the focus inside, closes on Escape and gives the focus back. dirty: asks before it throws words away. */
export function Dialog({ title, onClose, dirty, foot, children }: { title: string; /** the buttons: they stay while the rest scrolls; inside a form they name it (form={id}) */ foot?: ReactNode; onClose: () => void; dirty?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId(), [asking, setAsking] = useState(false);
  useEffect(() => { const d = ref.current!, back = document.activeElement as HTMLElement | null; if (!d.open) d.showModal(); d.querySelector<HTMLElement>("[data-first], form input:not([type=hidden]), form select, form textarea")?.focus(); return () => { d.close(); back?.focus?.(); }; }, []);
  const leave = () => { if (dirty) setAsking(true); else onClose(); };
  return <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); leave(); }} onMouseDown={(e) => { if (e.target === ref.current) leave(); }}>
    <header className="topbar"><h2 id={id} className="t-grow">{title}</h2><Button quiet onClick={leave}>Close</Button></header><div className="t-dialog">
      {asking && dirty && <Ask question="Close without saving?" no="Keep writing" yes="Throw it away" onNo={() => setAsking(false)} onYes={onClose} />}{children}</div>{foot && <footer className="foot">{foot}</footer>}
  </dialog>;
}

export async function copyText(text: string): Promise<void> { try { await navigator.clipboard.writeText(text); } catch { throw new Error("Copying was not allowed. Select the text and copy it yourself."); } }
/** Runs one action at a time and keeps its error as a sentence. */
export function useAct() {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const live = useRef(true); useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const run = useCallback(async (f: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setError(undefined);
    try { await f(); return true; } catch (e) { if (live.current) setError(e instanceof Error && e.message ? e.message : "That didn't work. Try again."); return false; } finally { if (live.current) setBusy(false); }
  }, []);
  return { busy, error, clear: () => setError(undefined), run };
}
