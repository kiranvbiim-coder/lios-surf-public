import type { ReactNode } from "react";

export interface MenuRow { key: string; label: string; hint?: string | null; desc?: string | null }

/** The popup list above the message box ("/" commands, "@" files, "#" quick actions). Shows the rows it is given and, when more matched than fit, one last "keep typing" row. */
export function SlashMenu({ title, rows, highlight, more, onPick }: { title: string; rows: MenuRow[]; highlight: number; more: number; onPick: (i: number) => void }): ReactNode {
  return (
    <ul className="commands" role="listbox" aria-label={title}>
      {rows.map((it, i) => (
        <li key={it.key} role="option" aria-label={it.desc ? `${it.label} ${it.desc}` : it.label} aria-selected={i === highlight} className={i === highlight ? "on" : ""} ref={i === highlight ? (el) => el?.scrollIntoView?.({ block: "nearest" }) : undefined} onMouseDown={(e) => { e.preventDefault(); onPick(i); }}>
          <code>{it.label}</code>{it.hint && <span className="cmd-hint"> {it.hint}</span>}
          {it.desc && <span className="cmd-desc">{it.desc}</span>}
        </li>
      ))}
      {more > 0 && <li role="presentation" className="cmd-more" data-testid="menu-more">{more} more, keep typing</li>}
    </ul>
  );
}
