// LiOS-Surf src/kit/Select.tsx, 3535b1b71ae334f4cfbcd78aa0daf6f1f8f7ff3b; copied by tools/take-kit.ts
// @ts-nocheck checked in LiOS-Surf, with its own settings
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import "./kit.css";

export interface Choice { id: string; label: string; /** A second line. */ detail?: string; group?: string; disabled?: boolean; /** More words the search finds it by. */ words?: string }

/** From this many entries on the list has a search box. */
export const SEARCH_FROM = 8;
/** Rows drawn at once; the rest is found by typing. */
const DRAWN = 200;

/** The choices that have every typed word somewhere, in their own order; those that begin with the text first. */
export function matching(choices: Choice[], typed: string): Choice[] {
  const text = typed.trim().toLowerCase();
  if (!text) return choices;
  const words = text.split(/\s+/);
  const hits = choices.filter((c) => { const all = `${c.label} ${c.detail ?? ""} ${c.group ?? ""} ${c.words ?? ""}`.toLowerCase(); return words.every((w) => all.includes(w)); });
  // Group titles stay whole: inside a grouped list the order is not touched.
  return hits.some((c) => c.group) ? hits : [...hits.filter((c) => c.label.toLowerCase().startsWith(text)), ...hits.filter((c) => !c.label.toLowerCase().startsWith(text))];
}

/** The next row that can be chosen, going round at the ends. */
export function step(shown: Choice[], at: number, by: number): number {
  for (let n = 1, i = at; n <= shown.length; n++) { i = (i + by + shown.length) % shown.length; if (!shown[i].disabled) return i; }
  return at;
}

/** One of several: a button with the chosen name, and a list under it (or above, where there is more room). Search from eight entries on, group titles, a second line.
 *  Arrows, Home, End, Enter, Escape and typing the first letters work as in the computer's own menus. */
export function Select({ label, value, choices, onChange, placeholder = "Choose", none = "Nothing found", disabled = false, dense = false }: {
  /** Read out, and the name of the list. */ label: string; value: string | null; choices: Choice[]; onChange: (id: string) => void;
  placeholder?: string; none?: string; disabled?: boolean; dense?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const chosen = choices.find((c) => c.id === value);
  const close = (back = true) => { setOpen(false); if (back) button.current?.focus(); };
  return (
    <>
      <button ref={button} type="button" className={`k-select${dense ? " dense" : ""}`} role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${chosen?.label ?? placeholder}`} disabled={disabled}
        onClick={() => setOpen(!open)} onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setOpen(true); } }}>
        <span className={chosen ? undefined : "none"}>{chosen?.label ?? placeholder}</span><Icon name="chevronsUpDown" size={14} />
      </button>
      {open && button.current && createPortal(<List label={label} value={value} choices={choices} none={none} under={button.current} onPick={(id) => { close(); if (id !== value) onChange(id); }} onClose={close} />, button.current.closest("dialog, .team") ?? document.body)}
    </>
  );
}

function List({ label, value, choices, none, under, onPick, onClose }: { label: string; value: string | null; choices: Choice[]; none: string; under: HTMLElement; onPick: (id: string) => void; onClose: (back?: boolean) => void }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState("");
  const search = choices.length >= SEARCH_FROM;
  const all = useMemo(() => matching(choices, typed), [choices, typed]);
  const shown = all.slice(0, DRAWN);
  const [at, setAt] = useState(() => Math.max(0, shown.findIndex((c) => c.id === value)));
  const letters = useRef({ text: "", when: 0 });
  // Where there is room: under the button, or above it; never wider than the window.
  const place = useMemo(() => {
    const r = under.getBoundingClientRect(), below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 260 && above > below;
    const width = Math.min(Math.max(r.width, 280), window.innerWidth - 16);
    return { width, left: Math.max(8, Math.min(r.left + r.width / 2 > window.innerWidth / 2 ? r.right - width : r.left, window.innerWidth - width - 8)), maxHeight: Math.min(380, up ? above : below), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) };
  }, [under]);
  useLayoutEffect(() => { (search ? box.current?.querySelector("input") : list.current)?.focus(); }, [search]);
  useLayoutEffect(() => { list.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" }); }, [at, typed]);
  useEffect(() => {
    const away = (e: Event) => { const to = e.target as Node; if (!box.current?.contains(to) && !under.contains(to)) onClose(false); };
    const moved = (e: Event) => { if (!box.current?.contains(e.target as Node)) onClose(false); };
    window.addEventListener("mousedown", away, true); window.addEventListener("scroll", moved, true); window.addEventListener("resize", moved);
    return () => { window.removeEventListener("mousedown", away, true); window.removeEventListener("scroll", moved, true); window.removeEventListener("resize", moved); };
  }, [under]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation(); // Escape closes the list, not the sheet it stands on.
    const go = (to: number) => { e.preventDefault(); setAt(to); };
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
    else if (e.key === "Tab") onClose();
    else if (!shown.length) return;
    else if (e.key === "ArrowDown") go(step(shown, at, 1));
    else if (e.key === "ArrowUp") go(step(shown, at, -1));
    else if (e.key === "Home" && !typed) go(step(shown, -1, 1));
    else if (e.key === "End" && !typed) go(step(shown, 0, -1));
    else if (e.key === "Enter" || (e.key === " " && !search)) { e.preventDefault(); if (!e.nativeEvent.isComposing && !shown[at].disabled) onPick(shown[at].id); }
    else if (!search && e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
      const now = Date.now(), text = (now - letters.current.when > 800 ? "" : letters.current.text) + e.key.toLowerCase();
      letters.current = { text, when: now };
      const to = shown.findIndex((c) => !c.disabled && c.label.toLowerCase().startsWith(text));
      if (to >= 0) setAt(to);
    }
  };
  return (
    <div ref={box} className="k-pop" style={place} onKeyDown={key}>
      {search && <input className="k-find" type="text" placeholder="Search" aria-label={`Search: ${label}`} role="combobox" aria-expanded aria-controls={id} aria-activedescendant={shown[at] ? `${id}-${at}` : undefined} autoComplete="off" spellCheck={false}
        value={typed} onChange={(e) => { setTyped(e.target.value); setAt(step(matching(choices, e.target.value), -1, 1)); }} />}
      <div ref={list} id={id} className="k-list" role="listbox" aria-label={label} tabIndex={-1} aria-activedescendant={shown[at] ? `${id}-${at}` : undefined}>
        {shown.map((c, i) => (
          <div key={c.id} role="presentation">
            {c.group && c.group !== shown[i - 1]?.group && <div className="k-group" role="presentation">{c.group}</div>}
            <div id={`${id}-${i}`} role="option" aria-selected={c.id === value} aria-disabled={c.disabled} className={`k-option${i === at ? " on" : ""}`} onMouseMove={() => { if (i !== at && !c.disabled) setAt(i); }} onClick={() => { if (!c.disabled) onPick(c.id); }}>
              <span>{c.label}{c.detail && <small>{c.detail}</small>}</span>{c.id === value && <Icon name="check" size={16} />}
            </div>
          </div>
        ))}
        {!shown.length && <p className="k-more" role="status">{none}</p>}
        {all.length > shown.length && <p className="k-more">{all.length - shown.length} more. Type to find one.</p>}
      </div>
    </div>
  );
}
