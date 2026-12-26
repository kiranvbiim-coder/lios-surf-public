import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "../icons";
import { newLook } from "../newlook/look";
import { follow } from "./place";
import { Button, IconButton, Kbd } from "./parts";

export interface MenuItem { id: string; label: string; icon?: IconName; keys?: string; /** What is set now, at the right end. */ value?: string; /** It opens one more list, so the menu does not go. */ more?: boolean; /** Ticked, for one of several. */ on?: boolean; danger?: boolean; disabled?: boolean; /** Why it cannot be chosen now, or one more sentence. */ says?: string; onPick: () => void }

/** Things to do with something, behind one button. `"line"` puts a line between two groups. */
export function Menu({ label, icon, items, disabled, busy, children }: { label: string; /** Only a sign as the button. */ icon?: IconName; items: readonly (MenuItem | "line")[]; disabled?: boolean; busy?: boolean; children?: string }) {
  const [open, setOpen] = useState(false);
  const holder = useRef<HTMLSpanElement>(null);
  const button = () => holder.current?.querySelector("button");
  const close = (back = true) => { setOpen(false); if (back) button()?.focus(); };
  const press = { "aria-haspopup": "menu", "aria-expanded": open, disabled, busy, onClick: () => setOpen(!open), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setOpen(true); } } } as const;
  return <span ref={holder} className="k-menu-at">
    {icon ? <IconButton icon={icon} label={label} {...press} /> : <Button {...press}>{children ?? label}<Icon name="chevronDown" size={14} /></Button>}
    {open && holder.current && <MenuList label={label} items={items} under={holder.current} onClose={close} />}
  </span>;
}

/** The menu alone, under any element. */
export function MenuList({ label, items, under, onClose }: { label: string; items: readonly (MenuItem | "line")[]; under: HTMLElement; onClose: (back?: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null), id = useId();
  // The new look shows names only; a sentence is read out and shown by the mouse. What is dangerous is a question, and stays in full.
  const soft = newLook(), told = (i: MenuItem) => Boolean(i.says) && (!soft || (i.danger === true && !i.disabled));
  useLayoutEffect(() => follow(box.current!, under, items.some((i) => i !== "line" && told(i)) ? 290 : 240, () => onClose(false)), [under]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = () => [...(box.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])") ?? [])];
  useLayoutEffect(() => { (box.current?.querySelector<HTMLElement>("[aria-checked=true]") ?? all()[0] ?? box.current)?.focus(); }, []);
  useEffect(() => {
    const away = (e: Event) => { const to = e.target as Node; if (!box.current?.contains(to) && !under.contains(to)) onClose(false); };
    window.addEventListener("mousedown", away, true);
    return () => window.removeEventListener("mousedown", away, true);
  }, [under]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation(); // Escape closes the menu, not the sheet it stands on.
    const list = all(), at = list.indexOf(document.activeElement as HTMLElement);
    const go = (to: number) => { e.preventDefault(); list[(to + list.length) % list.length]?.focus(); };
    if (e.key === "Escape") { e.preventDefault(); onClose(); }
    else if (e.key === "Tab") onClose();
    else if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at < 0 ? -1 : at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(-1);
    else if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey) { const to = [...list.slice(at + 1), ...list.slice(0, at + 1)].find((el) => el.textContent?.trim().toLowerCase().startsWith(e.key.toLowerCase())); if (to) to.focus(); }
  };
  const choice = items.some((i) => i !== "line" && i.on !== undefined);
  return createPortal(
    <div ref={box} className="k-pop k-menu" role="menu" aria-label={label} tabIndex={-1} onKeyDown={key}>
      {items.map((i, n) => i === "line" ? <hr key={n} /> : (
        <button key={i.id} type="button" role={i.on === undefined ? "menuitem" : "menuitemradio"} aria-checked={i.on} aria-disabled={i.disabled || undefined} title={i.says && !told(i) ? i.says : undefined} aria-describedby={i.says && !told(i) ? `${id}-${n}` : undefined} tabIndex={-1} className={`k-option${i.danger ? " danger" : ""}`}
          onMouseMove={(e) => { if (!i.disabled && document.activeElement !== e.currentTarget) e.currentTarget.focus(); }} onClick={() => { if (i.disabled) return; onClose(); i.onPick(); }}>
          {choice ? <span className="k-option-mark">{i.on && <Icon name="check" size={16} />}</span> : i.icon && <Icon name={i.icon} size={16} />}<span>{i.label}{i.says && <small id={`${id}-${n}`} hidden={!told(i)}>{i.says}</small>}</span>{i.value && <em className="k-option-value">{i.value}{i.more && <Icon name="chevronRight" size={12} />}</em>}{i.keys && <Kbd keys={i.keys} />}
        </button>
      ))}
    </div>, document.body);
}
