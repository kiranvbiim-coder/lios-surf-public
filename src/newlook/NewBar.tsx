import { usePageName } from "./barPage";
import { createPortal } from "react-dom";
import { leavePages } from "./leave";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "../icons";
import { showCalendar } from "../calendar/view";
import { showMyDay } from "../day/store";
import { showMail } from "../mail/store";
import { openSavedJobs } from "../jobs/view";
import { showBoards } from "../board/view";
import { openOffice } from "../office/open";
import { showRecordings } from "../recordings/view";
import type { SearchFrom } from "../shell/searchList";
import { TitleBar } from "../shell/TitleBar";
import { wish } from "../shell/wish";
import { ux } from "../uxText";
import logo from "./logo-mark.svg";

const MOD = /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+";

export interface BarProps {
  /** The same handlers the search over everything uses: one handler for each thing. */ from: () => SearchFrom;
  title: ReactNode;
  /** What another chat has to say; seen from every screen. */ news: ReactNode;
  /** A chat needs an answer and nothing else on the screen says it. */ calls: boolean;
  usage: ReactNode;
  unseen: number; panels: string[]; filesShown: boolean; onFiles: () => void;
  focus: boolean; onFocus: () => void;
  surf: { on: boolean; tabs: number; press: () => void };
}

/** The bar: the name, what needs the person, Search, Menu. Everything that stood here is one press away in the Menu, under the name it had. */
export function NewBar(p: BarProps) {
  const [open, setOpen] = useState(false), page = usePageName();
  return (
    <>
      <TitleBar
        left={<span className="nl-brand" role="img" aria-label="LiOS-Surf"><img src={logo} alt="" /><b>LiOS-<i>Surf</i></b></span>}
        title={page === null ? p.title : <strong className="ellipsis">{page}</strong>}
        right={<>
          {p.news}
          {p.calls && <button type="button" className="nl-needs" onClick={() => p.from().do.list()}>{ux.needsYou}</button>}
          <button type="button" className="nl-search" onClick={() => wish("search-all")} title={`Search (${MOD}K)`} aria-label="Search"><Icon name="search" size={15} />Search<kbd>{MOD}K</kbd></button>
          <button type="button" className="nl-menu-button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} data-testid="menu-button">Menu<i aria-hidden="true" /><i aria-hidden="true" /></button>
        </>}
      />
      {open && <NewMenu {...p} onClose={() => setOpen(false)} />}
    </>
  );
}

interface Item { label: string; hint?: string; run: () => void; off?: boolean; pressed?: boolean; testid?: string }

function NewMenu(p: BarProps & { onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null), f = p.from();
  // The keyboard goes into the menu and comes back to its button. Escape closes it and does nothing else (it would stop the AI).
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); p.onClose(); return; }
      const all = [...(box.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])], at = all.indexOf(document.activeElement as HTMLElement);
      const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "Tab" ? (e.shiftKey ? -1 : 1) : 0;
      if (!by || all.length === 0) return;
      e.preventDefault(); all[(at + by + all.length) % all.length].focus();
    };
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("keydown", key, true); if (back?.isConnected) back.focus(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const groups: [name: string, items: Item[]][] = [
    ["Chats", [
      { label: "New chat", hint: `${MOD}N`, run: f.do.newChat, off: !f.projectId },
      { label: "Your chats", hint: `${MOD}B`, run: f.do.list, pressed: f.listOpen, testid: "list-button" },
      { label: p.surf.tabs > 0 ? `Group Surf (${p.surf.tabs})` : "Group Surf", run: p.surf.press, pressed: p.surf.on },
    ]],
    ["Make", [
      { label: "New sheet", run: () => openOffice({ kind: "sheet", from: "new" }) },
      { label: "New document", run: () => openOffice({ kind: "doc", from: "new" }) },
      { label: "New presentation", run: () => openOffice({ kind: "slides", from: "new" }) },
      { label: "Surf board", run: () => showBoards() },
    ]],
    ["Go to", [
      { label: ["Files", ...p.panels].join(", "), hint: !f.projectId ? "Choose a folder first" : p.unseen > 0 ? ux.filesChanged(p.unseen) : undefined, run: p.onFiles, off: !f.projectId, pressed: p.filesShown, testid: "files-button" },
      { label: "My day", run: () => showMyDay() },
      { label: "Saved jobs", run: openSavedJobs },
      { label: "Calendar", run: () => showCalendar() },
      { label: "Mail", run: () => showMail() },
      { label: "Recordings", run: () => showRecordings() },
      ...(f.people !== "no" ? [{ label: "People", run: f.do.people }] : []),
    ]],
    ["This window", [
      { label: p.focus ? "Exit focus" : "Focus: chat only", run: p.onFocus, pressed: p.focus, testid: "focus-button" },
      { label: "Settings", hint: `${MOD},`, run: () => f.do.page("settings") },
    ]],
  ];
  // On the page itself, not inside the bar: it then lies over every other page.
  return createPortal(
    <div className="nl-veil" onPointerDown={(e) => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div ref={box} className="nl-menu" role="dialog" aria-modal="true" aria-label="Menu">
        <h2>Where to?</h2>
        {groups.map(([name, items]) => (
          <section key={name} aria-label={name}>
            <h3>{name}</h3>
            <div>
              {items.map((i) => <button type="button" key={i.label} disabled={i.off} aria-pressed={i.pressed} data-testid={i.testid} onClick={() => { p.onClose(); leavePages(); i.run(); }}><span>{i.label}</span>{i.hint && <small>{i.hint}</small>}</button>)}
            </div>
          </section>
        ))}
        {p.usage && <div className="nl-menu-foot" onClick={p.onClose}>{p.usage}</div>}
      </div>
    </div>
  , document.body);
}
