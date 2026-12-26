import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { type MenuItem, Menu } from "../kit/Menu";
import { IconButton, Page, nextTab } from "../kit/parts";
import { Beam } from "../scene/Beam";
import { FrameLine } from "./FrameLine";
import type { PageId } from "./stageNav";
import type { ShellApi } from "./useShell";

export interface StageTab { id: string; label: string; count?: number; body: () => ReactNode; /** It brings its own edges: a Suite's page, the files. */ full?: boolean }

const TOOLS: [PageId, string][] = [["history", "History of your files"], ["git", "Git"], ["settings", "Settings"]];

/** The work beside the chat, in its frame: the raised part with this chat's tabs, under it the tab or the page that is open, in the lower edge what the AI does. */
export function Stage({ shell, tabs, page, over, dock, working }: { shell: ShellApi; tabs: StageTab[]; page: { title: string; body: ReactNode; /** It has its own head, and a tab of its own while it is open. */ tab?: string } | null; /** The finished thing, in the place of the first tab. */ over?: ReactNode; dock: ReactNode; /** One light runs round the frame. */ working: boolean }) {
  const row = useRef<HTMLDivElement>(null);
  const shown = tabs.find((t) => t.id === shell.tab) ?? (tabs[0] as StageTab | undefined); // none before a folder is open
  const at = page ? -1 : tabs.findIndex((t) => t === shown);
  // Tabs that have no room: the open one is brought into sight, and all of them stand in the menu beside the row.
  const [more, setMore] = useState(false), open = page || !shown ? null : shown.id;
  useLayoutEffect(() => {
    const el = row.current!, look = () => setMore(el.scrollWidth > el.clientWidth + 1), watch = new ResizeObserver(look);
    look(); watch.observe(el);
    const tab = el.querySelector<HTMLElement>("[aria-selected=true]");
    if (tab) el.scrollLeft = Math.max(0, Math.min(tab.offsetLeft - el.offsetLeft - 12, el.scrollWidth));
    return () => watch.disconnect();
  }, [open, tabs.length, page?.tab]);
  const items: (MenuItem | "line")[] = [
    ...(more ? [...tabs.map((t): MenuItem => ({ id: `tab-${t.id}`, label: t.label, on: t.id === open, onPick: () => shell.openTab(t.id) })), "line" as const] : []),
    { id: "back", icon: "arrowLeft", label: "Back", keys: "mod+[", disabled: shell.nav.past.length === 0, onPick: shell.back }, { id: "forward", icon: "arrowRight", label: "Forward", keys: "mod+]", disabled: shell.nav.next.length === 0, onPick: shell.forward }, "line",
    ...TOOLS.map(([id, label]): MenuItem => ({ id, label, onPick: () => shell.openPage(id) })),
  ];
  return <>
    <FrameLine seat={dock !== null} />
    <Beam running={working} />
    <div className="stage-bar">
      {shell.over && <button type="button" className="stage-leave" onClick={shell.closePage}>Back to the chat</button>}
      {page && !page.tab && <IconButton dense icon="arrowLeft" label="Back" disabled={shell.nav.past.length === 0} onClick={shell.back} />}
      <div ref={row} className="stage-tabs" data-more={more || undefined} role="tablist" aria-label="Beside the chat" onKeyDown={(e) => {
        const to = nextTab(Math.max(0, at), tabs.length, e.key);
        if (to === null) return;
        e.preventDefault(); shell.openTab(tabs[to].id); (row.current?.children[to] as HTMLElement | undefined)?.focus();
      }}>
        {tabs.map((t, i) => (
          <button key={t.id} type="button" role="tab" className="stage-tab" aria-selected={i === at} tabIndex={i === Math.max(0, at) ? 0 : -1} data-tab={t.id} title={t.label.length > 22 ? t.label : undefined} onClick={() => shell.openTab(t.id)}>
            <span>{t.label}</span>{t.count !== undefined && t.count > 0 && <span className="stage-count">{t.count}</span>}
          </button>
        ))}
        {page?.tab && <button type="button" role="tab" className="stage-tab" aria-selected="true" data-tab="page"><span>{page.tab}</span></button>}
      </div>
      <span className="stage-more"><Menu label="More about this chat" icon="more" items={items} /><IconButton dense icon="panelRight" label="Hide this pane" title="Hide (Cmd/Ctrl+Alt+B)" onClick={shell.toggleAlone} /></span>
    </div>
    {over && !page ? over : page?.tab ? <div className="stage-body" key="settings">{page.body}</div> : page
      ? <div className="stage-body" key={`page ${page.title}`}><Page title={page.title} actions={<IconButton icon="x" label={`Close ${page.title}`} onClick={shell.closePage} />}>{page.body}</Page></div>
      : shown && <div className="stage-body" role="tabpanel" aria-label={shown.label} data-full={shown.full || undefined} key={shown.id}>{shown.body()}</div>}
    {dock}
  </>;
}
