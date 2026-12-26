import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Cover, SceneState } from "../scene/pose";
import { Scene } from "../scene/Scene";
import { newLook, pinChats, useChatsHide } from "../newlook/look";
import { EdgeList } from "../newlook/EdgeList";
import { Divider } from "./Divider";
import { type Columns, RAIL, columns } from "./shellSize";
import type { ShellApi } from "./useShell";
import { ViewChange, type View } from "./ViewChange";

/** What the versions before the new look left behind: whoever has one of these is no newcomer. */
const BEFORE = ["lios.layout.v1", "lios.drafts.v1", "lios.history", "lios.otherAppsAsked", "lios-appearance"];
/** Whether the program was never opened on this computer. Asked twice in one start (development) it says the same. */
let first: boolean | null = null;
export function firstStart(): boolean {
  if (first === null) try { first = !["lios.opened", ...BEFORE].some((key) => localStorage.getItem(key) !== null); localStorage.setItem("lios.opened", "1"); } catch { first = false; /* no place to keep it: never treated as the first */ }
  return first;
}

function Fit({ fit, on }: { fit: () => void; on: string }) {
  useLayoutEffect(() => { fit(); window.addEventListener("resize", fit); return () => window.removeEventListener("resize", fit); }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
const written = (at: Columns): Record<string, string> => ({ "--list": `${at.list}px`, "--rail-w": `${at.chat}px`, "--gap": `${at.gap}px`, "--end": `${at.end}px` });

/** The whole window: the place, the bar over it, and in it the chat at the left and the frame of the work at the right. Before the first message only the greeting
 *  and the message box stand there. The list of chats stands beside it until it is closed (docs/design/SHELL-MAP.md). */
export function AppShell({ shell, view, light, step, bar, list, chat, stage, home, waiting = 0 }: { shell: ShellApi; view: View; /** What the light says. */ light: Exclude<SceneState, "write" | "sent">; /** How many steps the work has: a new one wakes the light. */ step: number; /** Chats that wait for an answer. */ waiting?: number; bar: ReactNode; list: ReactNode; chat: ReactNode; stage: ReactNode; home: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null), hideChats = useChatsHide();
  // The light grows a little with every word that is written.
  const [level, setLevel] = useState(0);
  useEffect(() => setLevel(0), [view]);
  // The bar at the side of a text is there only while it is used.
  useEffect(() => {
    const timers = new Map<Element, ReturnType<typeof setTimeout>>();
    const on = (e: Event) => { const el = e.target; if (!(el instanceof Element)) return; clearTimeout(timers.get(el)); el.setAttribute("data-scrolling", ""); timers.set(el, setTimeout(() => { el.removeAttribute("data-scrolling"); timers.delete(el); }, 900)); };
    window.addEventListener("scroll", on, true);
    return () => { window.removeEventListener("scroll", on, true); timers.forEach(clearTimeout); };
  }, []);
  // The colour of everything that shines follows this word (tokens.css).
  const state = light === "idle" ? "rest" : light === "rest" && level > 0 ? "write" : light;
  useLayoutEffect(() => { document.documentElement.dataset.state = state; }, [state]);
  // The greeting stands on the message box, however many lines are written in it.
  useEffect(() => {
    const el = frame.current?.querySelector<HTMLElement>(".dock");
    if (!el) return;
    // A chat taller than the window is read over the bright lines of the land: the shade behind it is deeper then.
    const talk = frame.current?.querySelector<HTMLElement>(".chat-open:not([hidden]) .scroll, .scroll"), all = talk?.firstElementChild;
    // Told only to who stands on the box: a number on the frame would have every line of a long chat worked out anew.
    const home = frame.current?.querySelector<HTMLElement>(".home");
    const watch = new ResizeObserver(() => { home?.style.setProperty("--box-h", `${el.offsetHeight}px`); if (talk) frame.current?.toggleAttribute("data-long", talk.scrollHeight > talk.clientHeight + 8); });
    for (const part of [el, talk, all]) if (part) watch.observe(part);
    return () => watch.disconnect();
  }, [view]);
  // The columns: numbers of shellSize.ts, written on the frame. While the edge of the window or the border is dragged only these numbers change, React hears nothing. They are written by <Fit>, which stands inside the passages (ViewChange): a part's effects run before those of what holds it, so the passage measures the new columns.
  const [chatWidth, setChatWidth] = useState(0), open = { list: shell.listOpen && !hideChats, work: view === "work" && shell.stageShown };
  const fit = (wanted: number | null) => {
    const at = columns(window.innerWidth, open, wanted, newLook() && window.innerWidth >= 1280 ? 276 : undefined);
    for (const [name, size] of Object.entries(written(at))) frame.current?.style.setProperty(name, size);
    return at.chat;
  };
  // While the frame is down it hides nothing of the place, but the light already stands where it will rise.
  const [sunk, setSunk] = useState<Cover | null>(null);
  useLayoutEffect(() => {
    const el = frame.current?.querySelector<HTMLElement>(".stage");
    // While it rises it still hides nothing: a dark hole would stand there before it.
    if (view === "work") { const id = setTimeout(() => setSunk(null), 900); return () => clearTimeout(id); }
    if (view !== "talk" || !el) { setSunk(null); return; }
    const look = () => { let x = 0, y = 0; for (let p: HTMLElement | null = el; p; p = p.offsetParent as HTMLElement | null) { x += p.offsetLeft; y += p.offsetTop; } setSunk({ x, y: y + 44, w: el.offsetWidth, h: -8, r: 0 }); };
    look();
    const watch = new ResizeObserver(look); watch.observe(el);
    return () => watch.disconnect();
  }, [view, shell.listOpen]);
  // The very first start draws the place before the greeting comes; later starts begin where the greeting stands.
  const [opening] = useState(firstStart);
  const beside = view === "work" && !shell.over, talks = view === "talk";
  return (
    <div className="window">
      {!newLook() && <Scene step={step} state={light === "idle" ? "idle" : state} place={view === "home" ? "home" : "frame"} level={level} cover={sunk} opening={opening} />}
      {bar}
      <ViewChange view={view}>
        <div id="page" className="frame" ref={frame} data-view={talks ? "work" : view} data-list={shell.listOpen || undefined} data-chats={hideChats ? "hide" : undefined} data-alone={talks || undefined} data-over={shell.over || undefined}
          onInput={(e) => { const t = e.target; if (t instanceof HTMLTextAreaElement && t.getAttribute("aria-label") === "Message") setLevel(Math.min(1, Math.round(t.value.length / 6) / 10)); }}>
          <i className="shade" aria-hidden="true" />
          {hideChats ? <EdgeList open={shell.listOpen} toggle={shell.toggleList} waiting={waiting}>{list}</EdgeList>
            : shell.listOpen && <div className="list-column">{list}{newLook() && <button type="button" className="nl-pin" aria-pressed="true" onClick={() => pinChats(false)}>Let the list hide</button>}</div>}
          <main className="rail" aria-label="Chat" inert={shell.over && view !== "home"}>{chat}</main>
          {beside && <Divider now={chatWidth} most={() => columns(window.innerWidth, open, RAIL.most).chat} put={fit} onSet={shell.setRail} onAlone={shell.toggleFocus} />}
          <section className="stage layer" aria-label="Work" data-on={(view === "work" && shell.stageShown) || undefined} inert={view !== "work" || !shell.stageShown}>{stage}</section>
          {home}
        </div>
        <Fit fit={() => setChatWidth(fit(shell.rail))} on={`${shell.rail} ${hideChats} ${open.list} ${open.work}`} />
      </ViewChange>
    </div>
  );
}
