import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFolderLight } from "../light";
import { newLook, useChatsHide } from "../newlook/look";
import { HOME, START, back, closePage, forward, go, isSettings, onPage, tabOf, type Nav, type PageId, type Place } from "./stageNav";
import { THREE, loadKept, roomyFrom, saveKept, sidesShown } from "./shellSize";

/** In which range of widths the window is. Only a step over one of these lines draws the app again, never each pixel of a dragged edge. */
function useRange(lines: readonly number[]): number {
  const range = () => lines.filter((line) => window.innerWidth >= line).length;
  const [at, setAt] = useState(range);
  useEffect(() => { const on = () => setAt(range()); on(); window.addEventListener("resize", on); return () => window.removeEventListener("resize", on); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return at;
}
const LINES = [THREE, roomyFrom(false), roomyFrom(true)] as const;

const CALM = 1500;
/** When the person last wrote, and where the pointer is and last moved. */
const hand = { wrote: 0, moved: 0, over: null as Element | null };
/** What comes or goes by itself waits until nobody is about to press something that would move away: for a second and a half nothing was typed, the pointer stood still or was
 *  not in the chat, it is not on the message box or a card, and no question is open. In another chat (`key`) the person went themselves: it goes at once. */
function useCalmly(wanted: boolean, asks: boolean, key: string): boolean {
  const [is, setIs] = useState({ key, on: wanted });
  useEffect(() => {
    const typed = () => { hand.wrote = Date.now(); }, moved = (e: PointerEvent) => { hand.moved = Date.now(); hand.over = e.target as Element; };
    window.addEventListener("keydown", typed, true); window.addEventListener("pointermove", moved, true); window.addEventListener("pointerdown", moved, true);
    return () => { window.removeEventListener("keydown", typed, true); window.removeEventListener("pointermove", moved, true); window.removeEventListener("pointerdown", moved, true); };
  }, []);
  const on = is.key === key && is.on;
  useEffect(() => {
    if (wanted === on || asks) return;
    const since = Date.now(), look = () => {
      const now = Date.now(), over = hand.over?.isConnected ? hand.over : null;
      if (now - since < CALM || now - hand.wrote < CALM || (now - hand.moved < CALM && !!over?.closest(".rail")) || over?.closest(".composer, .dialog, .k-question, .card-in-flow")) return;
      setIs({ key, on: wanted });
    };
    const id = setInterval(look, 150);
    return () => clearInterval(id);
  }, [wanted, on, asks, key]);
  return on;
}

export type ShellApi = ReturnType<typeof useShell>;

/** Everything about the window's arrangement: which place the right side shows, the list of chats, the chat alone, what is kept between launches.
 *  `folder`: its folder keeps the width of the chat, and its light. `chat`: the chat on screen; each has its own way back and its own "alone". */
export function useShell(chat: string | null, folder: string | null) {
  const [kept, setKept] = useState(loadKept);
  useEffect(() => saveKept(kept), [kept]);
  const range = useRange(LINES);
  useFolderLight(folder);
  const [raw, setNav] = useState<Nav>(START);
  /** Which side was used last: under `THREE` the other one gives way. */
  const [last, setLast] = useState<"list" | "work">("list");
  /** Which one that was before a page was opened: closing the page gives that back too. */
  const before = useRef(last);
  const key = chat ?? "new", place = folder ?? "none", rail = kept.rails[place] ?? null;
  // Focus: the chat takes the whole window. Both sides are only covered, so leaving it brings them back as they were.
  const [focus, setFocus] = useState(false);
  const alone = kept.alone.includes(key);
  // No frame without something in it. `gives`: the tab that has something, the page or the changes. By itself the frame comes only for that, on that tab, and where there is room for all it wants.
  const [has, setHas] = useState<{ gives: "home" | "changes" | null; files: boolean; asks: boolean }>({ gives: null, files: false, asks: false });
  // While nobody chose a tab the place shown is the one that has something; a side the person opened with nothing in it yet shows the files.
  const first = has.gives ?? (kept.work && has.files ? "files" : "home");
  const byItself = !kept.work && onPage(raw) === null; // what the person had open and closed again is no choice any more
  const nav = useMemo<Nav>(() => ("tab" in raw.now && raw.now.tab !== first && (byItself || raw.now.tab === "home" && !raw.now.chosen) ? { ...raw, now: { tab: first } } : raw), [raw, first, byItself]);
  const comes = useCalmly(has.gives !== null && range >= (kept.list ? 3 : 2), has.asks, key), page = onPage(nav);
  const sides = sidesShown({ list: kept.list, work: page !== null || (!alone && (kept.work && (first !== "home" || has.gives !== null || tabOf(nav) !== "home") || comes)) }, range >= 1 ? THREE : 0, last);
  /** New look, chats from the Menu: the list is up only while it is used, and nothing of it is kept. */
  const [peek, setPeek] = useState(false), hide = useChatsHide(), wasHidden = useRef(hide);
  // Pinned just now: the list stands, whatever was kept of it.
  useEffect(() => { if (wasHidden.current && !hide) setKept((k) => ({ ...k, list: true })); wasHidden.current = hide; setPeek(false); }, [hide]);
  useEffect(() => setPeek(false), [key]);
  const listOpen = hide ? peek : !focus && sides.list, stageShown = !focus && sides.work;
  /** A page that has not the room it needs lies over the chat. Settings fit any width: in the old look they stand beside the chat, in the new look they take the whole window. */
  const over = stageShown && page !== null && (isSettings(page.page) ? newLook() : range < (listOpen ? 3 : 2));

  // Another chat, another way back; an open page stays, it belongs to no chat, and so does a tab the person opened.
  useEffect(() => setNav((n) => (onPage(n) ? { past: [HOME], now: n.now, next: [] } : kept.work && tabOf(n) !== "home" ? { past: [], now: n.now, next: [] } : START)), [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const setAlone = useCallback((on: boolean) => setKept((k) => (k.alone.includes(key) === on ? k : { ...k, alone: on ? [...k.alone, key].slice(-200) : k.alone.filter((c) => c !== key) })), [key]);
  /** Shows a place, wherever the right side is just now. Every button and typed command comes through here. */
  const open = useCallback((to: Place) => { if ("page" in to && !page) before.current = last; setLast("work"); setFocus(false); setNav((n) => go(n, to)); if ("tab" in to) { setAlone(false); setKept((k) => (k.work ? k : { ...k, work: true })); } }, [setAlone, page, last]);
  const openPage = useCallback((page: PageId, part?: string) => open(part === undefined ? { page } : { page, part }), [open]);
  const openTab = useCallback((tab: string) => open(tab === "home" ? { tab, chosen: true } : { tab }), [open]);
  /** The right side: hide it, or bring it back. With nothing in it yet the files are what it can show. */
  const toggleAlone = useCallback(() => {
    if (stageShown) { setNav(closePage); setKept((k) => ({ ...k, work: false })); if (comes) setAlone(true); }
    else { setLast("work"); setFocus(false); setAlone(false); setKept((k) => ({ ...k, work: true })); }
  }, [stageShown, comes, setAlone]);
  const setGives = useCallback((gives: "home" | "changes" | null, files: boolean, asks: boolean) => setHas((h) => (h.gives === gives && h.files === files && h.asks === asks ? h : { gives, files, asks })), []);
  const shut = useCallback(() => { setLast(before.current); setNav(closePage); }, []);
  const toggleFocus = useCallback(() => setFocus((f) => !f), []);
  /** The list of chats, open or closed; the choice is kept. */
  const toggleList = useCallback(() => { if (hide) { setPeek((p) => !p); return; } const show = !listOpen; setLast("list"); setFocus(false); setKept((k) => ({ ...k, list: show })); }, [listOpen, hide]);
  const setRail = useCallback((rail: number | null) => setKept((k) => { const { [place]: _was, ...rest } = k.rails; return { ...k, rails: rail === null ? rest : { ...rest, [place]: rail } }; }), [place]);

  return useMemo(() => ({
    nav, setNav, page, tab: tabOf(nav), over, focus, toggleFocus, stageShown, rail, listOpen, open, openPage, openTab, toggleAlone, toggleList, setRail, setGives,
    /** Done with the page: back to where one was. */ closePage: shut, back: () => setNav(back), forward: () => setNav(forward),
    /** A page that lies over the chat goes: who asks for a chat, or writes in it, wants to see it. */ leaveStage: () => { if (over) shut(); },
  }), [nav, page, over, focus, toggleFocus, stageShown, rail, listOpen, open, openPage, openTab, toggleAlone, toggleList, setRail, setGives, shut]);
}

/** Whose Escape it is; it closes one thing, the topmost. A question, a card, a menu or a list has the keyboard while it is open and answers itself (`part`). What a person writes
 *  outside the right side, the message above all, keeps its own Escape (`writing`): a page beside the chat never takes it. Everything else is the window's: it closes the open page.
 *  Read from the way of the key, not from the place of the keyboard now: a card that was just answered is gone already. */
export function belongsTo(e: Pick<Event, "composedPath">): "part" | "writing" | "window" {
  const way = e.composedPath().filter((el): el is Element => typeof (el as Element).matches === "function"), through = (what: string) => way.some((el) => el.matches(what));
  if (through("[role=dialog], [role=alertdialog], [role=menu], .k-pop, .side-search, .rename")) return "part";
  return through("textarea, input, select, [contenteditable=true]") && !through(".stage") ? "writing" : "window";
}

/** The keys of the window. They never take a key a text needs, and nothing while a sheet is open (it has the keyboard). */
export function useShellKeys(shell: ShellApi, more: { newChat: () => void; /** Only while something runs. */ stop: (() => void) | null }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (e.defaultPrevented || document.getElementById("page")?.inert || belongsTo(e) !== "window") return;
        if (shell.page) { e.preventDefault(); shell.closePage(); }
        return;
      }
      if (!(e.metaKey || e.ctrlKey) || e.defaultPrevented) return;
      const key = e.key.toLowerCase(), plain = !e.shiftKey && !e.altKey;
      const act = (what: () => void) => { e.preventDefault(); what(); };
      if ((key === "b" || e.code === "KeyB") && !e.shiftKey) act(() => { if (!e.altKey) shell.toggleList(); else shell.toggleAlone(); });
      else if (key === "f" && e.shiftKey) act(shell.toggleFocus);
      else if ((key === "\\" || e.code === "Backslash") && plain) act(shell.toggleFocus);
      else if (key === "," && plain) act(() => shell.openPage("settings"));
      else if (key === "n" && plain) act(more.newChat);
      else if (key === "j" && plain) act(() => shell.openPage("tools", "Queue"));
      else if (key === "." && plain && more.stop) act(more.stop);
      else if (key === "[" && plain) act(shell.back);
      else if (key === "]" && plain) act(shell.forward);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });
}
