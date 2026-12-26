import { AskFirst } from "./kit/AskFirst";
import { useEffect, useRef, useState } from "react";
import { IconButton } from "./kit/parts";
import { ProfileButton } from "./Profile";
import { LIGHTS, setLight, useLight } from "./light";
import { useWish } from "./shell/wish";
import { ux } from "./uxText";
import { Icon } from "./icons";
import { WorkspaceMenu } from "./workspaceLogic";
import { useDevView } from "./devView";
import { chatGroups, chatTime } from "./sidebarGroups";
import { RowMenu, cleanTitle, type RowAction } from "./sessionRow";
import { searchAllSessions, searchSessions, type GlobalHit, type Project, type SessionSummary } from "./ipc";
import type { ListedChat } from "./severalChats";
import { newLook } from "./newlook/look";
import { showBoards } from "./board/view";

interface Props {
  projects: Project[];
  projectId: string | null;
  sessions: ListedChat[];
  sessionId: string | null;
  /** A chat is being opened: another can be chosen instead, but nothing about a chat can be changed. */ busy: boolean;
  /** The chat the engine works on; `waits` when a card in it needs an answer. Others can be read meanwhile. */ running: { id: string; waits: boolean }[];
  /** More than one can be at work: another one is opened beside. */ several?: boolean;
  error: string | null;
  /** The chats of this folder are not known yet. */ loading?: boolean;
  onAddProject: () => void;
  onSelectProject: (id: string) => void;
  onRemoveProject: (id: string) => void;
  onNewChat: () => void;
  /** Group Surf: whether it is shown and how many tabs it has. */
  surf?: { on: boolean; tabs: number; onPress: () => void };
  /** A choice from a saved chat's menu (rename carries the new name). */
  onSessionAction: (action: RowAction, session: SessionSummary, title?: string) => void;
  onOpenSession: (projectId: string, sessionId: string) => void;
  /** A press on a chat's row, which may become a drag into Group Surf; and the same by its menu. */
  onRowDown?: (e: React.PointerEvent, session: SessionSummary) => void;
  onToGroup?: (session: SessionSummary) => void;
  /** Only finding a chat and the chats, inside a new chat (which has nothing to show yet). */ bare?: boolean;
  onClose: () => void;
  /** Settings stand beside the chat. */ settingsOpen: boolean;
  onProfile: () => void;
  onConnectCompany: () => void;
}

/** A found text with what was looked for in heavier letters. */
export function Found({ text, words }: { text: string; words: string }) {
  if (!words) return text;
  const parts = text.split(new RegExp(`(${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "i"));
  return parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p));
}

/** The light of the open folder: five to choose from, each with its name. */
function FolderLight({ folder, name }: { folder: string; name: string }) {
  const now = useLight(folder);
  // The first light is the sign's blue in the new look: it is called what it shows.
  const lights = LIGHTS.map((l) => (newLook() && l.id === "aurora" ? { id: l.id, label: "Blue" } : l));
  return (
    <div className="ws-lights" role="group" aria-label={`Light of ${name}`} data-added="">
      <p className="ws-caption">Light of this folder: {lights.find((l) => l.id === now)!.label}</p>
      {lights.map((l) => <button key={l.id} type="button" role="menuitemradio" aria-checked={l.id === now} aria-label={`${l.label} light`} title={l.label} className="ws-light" data-family={l.id} onClick={() => setLight(folder, l.id)}><i aria-hidden="true" /></button>)}
    </div>
  );
}

/** The folder at the top, its chats and finding one, and at the foot the ways to everything that belongs to no chat. */
/** Asked before a folder leaves the list: only the entry goes (projects.rs `remove`), and the same folder added again has the same chats. */
export function RemoveFolderAsk({ name, onNo, onYes }: { name: string; onNo: () => void; onYes: () => void }) {
  return <AskFirst started label="Remove this folder" question={`Remove ${name} from the list? The folder, its files and its saved chats stay on this computer; add the folder again to get the chats back. Words typed but not sent are dropped.`}
    yes="Yes, remove" no="Keep it" onNo={onNo} onYes={onYes} />;
}

export function Sidebar(p: Props) {
  const dev = useDevView();
  const boards = newLook() && !p.bare && <button type="button" className="new-chat" data-testid="board-button" onClick={() => showBoards()}><Icon name="library" size={16} />Surf board</button>;
  const surf = p.surf && !p.bare && <button type="button" className="new-chat" aria-pressed={p.surf.on} data-testid="surf-button" onClick={p.surf.onPress}><Icon name="team" size={16} /> {p.surf.tabs > 0 ? `Group Surf (${p.surf.tabs})` : "Group Surf"}</button>;
  /** What would end or change the working chat has to wait. */
  const held = p.busy || (p.running.length > 0 && !p.several);
  /** A chat of the folder shown is at work (the host looks again, at every chat of it). */
  const ownWork = p.running.some((r) => p.sessions.some((s) => s.id === r.id));
  const mark = (id: string) => p.running.some((r) => r.id === id) && (p.running.some((r) => r.id === id && r.waits) && id !== p.sessionId ? <span className="chat-needs">{ux.needsYou}</span> : <i className="chat-mark" role="img" aria-label={ux.chatWorking} title={ux.chatWorking} />);
  /** Carrying on in a copy needs the engine, and the chat it works on cannot be deleted. */
  const waitsFor = (id: string) => (a: RowAction) => p.running.length > 0 && (a === "fork" || (a === "delete" && p.running.some((r) => r.id === id)));
  const [query, setQuery] = useState("");
  const [everywhere, setEverywhere] = useState(false);
  const [wsOpen, setWsOpen] = useState(false), wsMenu = useRef<HTMLDivElement>(null);
  // Escape closes it wherever the keyboard is (the Mac gives a pressed button no keyboard), and does nothing else then: it would stop the AI.
  useEffect(() => {
    if (!wsOpen) return;
    const close = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); e.stopPropagation();
      if (wsMenu.current?.contains(document.activeElement)) nav.current?.querySelector<HTMLElement>(".ws-button")?.focus();
      setWsOpen(false);
    };
    window.addEventListener("keydown", close, true); return () => window.removeEventListener("keydown", close, true);
  }, [wsOpen]);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  // A press anywhere else puts the menu of a chat away; its own button does that itself.
  useEffect(() => {
    if (menuFor === null) return;
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest(".row-menu, .row-more")) { setMenuFor(null); setConfirming(false); } };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [menuFor]);
  const [confirming, setConfirming] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  const pickFromMenu = (x: SessionSummary, a: RowAction | "keep") => {
    if (a === "keep") { setConfirming(false); setMenuFor(null); return; }
    if (a === "delete" && !confirming) { setConfirming(true); return; }
    if (a === "rename") { setRenaming({ id: x.id, text: x.title }); setMenuFor(null); return; }
    setMenuFor(null); setConfirming(false);
    p.onSessionAction(a, x);
  };
  const finishRename = (x: SessionSummary, save: boolean) => {
    const title = renaming ? cleanTitle(renaming.text) : null;
    setRenaming(null);
    if (save && title && title !== x.title) p.onSessionAction("rename", x, title);
  };
  // The same things, asked for from the search over everything.
  const nav = useRef<HTMLElement>(null), keyboardTo = (what: string) => requestAnimationFrame(() => nav.current?.querySelector<HTMLElement>(what)?.focus());
  const chatOf = (id?: string) => p.sessions.find((x) => x.id === id && !x.unsaved);
  useWish("find", () => { setEverywhere(false); keyboardTo(".search"); });
  useWish("find-everywhere", () => { setEverywhere(true); keyboardTo(".search"); });
  useWish("rename", (id) => { const x = chatOf(id); if (x && !p.busy) { setQuery(""); setMenuFor(null); pickFromMenu(x, "rename"); } });
  useWish("delete", (id) => { const x = chatOf(id); if (x && !p.busy && !waitsFor(x.id)("delete")) { setQuery(""); setMenuFor(x.id); setConfirming(true); keyboardTo(".row-menu [aria-label='Keep it']"); } });
  const wsName = p.projects.find((x) => x.id === p.projectId)?.name ?? "Choose a folder";
  const [hits, setHits] = useState<GlobalHit[] | null>(null), [lookFailed, setLookFailed] = useState(false);
  useEffect(() => {
    const q = query.trim();
    if (!q || (!everywhere && !p.projectId)) { setHits(null); return; }
    let stale = false;
    const project = p.projects.find((x) => x.id === p.projectId);
    const timer = setTimeout(() => {
      const run = everywhere
        ? searchAllSessions(q)
        : searchSessions(p.projectId!, q).then((h) => h.map((x) => ({ ...x, projectId: p.projectId!, projectName: project?.name ?? "" })));
      Promise.resolve(run).then((h) => { if (!stale) { setHits(h); setLookFailed(false); } }).catch(() => { if (!stale) { setHits([]); setLookFailed(true); } });
    }, 200);
    return () => { stale = true; clearTimeout(timer); };
  }, [query, everywhere, p.projectId, p.projects]);

  return (
    <nav ref={nav} className={`sidebar${p.bare ? " bare" : ""}`} aria-label="Projects and conversations">
      {!p.bare && <div className="side-head">
        <div className="workspace">
          <button className="ws-button" aria-haspopup="menu" aria-expanded={wsOpen} aria-label={`Workspace: ${wsName}`} onClick={() => setWsOpen((v) => !v)}>
            <Icon name="folder" size={16} /><span className="ws-name ellipsis">{wsName}</span><Icon name="chevronsUpDown" size={14} className="ws-chev" />
          </button>
          {wsOpen && (
            <div ref={wsMenu} className="ws-menu" role="menu">
              <WorkspaceMenu projects={p.projects} currentId={p.projectId} busy={held} onSelect={(id) => { setWsOpen(false); p.onSelectProject(id); }} onChoose={() => { setWsOpen(false); p.onAddProject(); }} />
              <button role="menuitem" aria-label="Connect to a company" className="ws-item" onClick={() => { setWsOpen(false); p.onConnectCompany(); }}>Connect to a company</button>
              {p.projectId && <FolderLight folder={p.projectId} name={wsName} />}
              {newLook() && p.projectId && <>
                <hr className="ws-line" />
                <button role="menuitem" className="ws-item" disabled={p.busy || ownWork} title={p.busy || ownWork ? "Not while a chat of this folder is at work" : undefined}
                  onClick={() => { setWsOpen(false); p.onRemoveProject(p.projectId!); }}>Remove this folder from the list</button>
              </>}
            </div>
          )}
        </div>
        <IconButton dense icon="panelLeft" label="Hide this pane" title="Hide (Cmd/Ctrl+B)" onClick={p.onClose} />
      </div>}
      <div className="side-search">
        <Icon name="search" size={16} />
        <input className="search" type="search" aria-label="Find a chat" placeholder="Find a chat" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && query) { e.preventDefault(); setQuery(""); } }} />
        {query.trim() !== "" && <label className="all-projects"><input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} /> In all folders</label>}
      </div>
      <div className="side-scroll">
        {hits !== null ? (
          <>
            <div className="side-title">Results</div>
            {hits.length === 0 && <p className="hint-small" role="status">{lookFailed ? "The chats could not be searched just now." : "Nothing found."}</p>}
            {hits.map((h) => (
              <button key={`${h.projectId}/${h.id}`} className="item-main row hit" onClick={() => p.onOpenSession(h.projectId, h.id)}>
                <span className="ellipsis"><Found text={h.title} words={query.trim()} /></span>
                {(everywhere || h.snippet) && <span className="snippet">{everywhere ? `${h.projectName} · ` : ""}<Found text={h.snippet} words={query.trim()} /></span>}
              </button>
            ))}
          </>
        ) : (
          <>
            {!dev ? (
              <>
                {!p.bare && <button className="new-chat" onClick={p.onNewChat} disabled={!p.projectId}><Icon name="pencil" size={16} /> New chat</button>}
                {surf}{boards}
                {p.projects.length === 0 && <p className="hint-small">{ux.noWorkspaceShort}</p>}
                {(() => {
                  const groups = chatGroups(p.sessions);
                  return <>{groups.length === 0 && p.projectId && !p.error && <p className="hint-small" role="status">{p.loading ? "Reading your chats…" : ux.emptyChats}</p>}{groups.map(([label, list]) => (
                    <div key={label}>
                      <div className="side-title">{label}</div>
                      {list.map((x) => (
                        <div key={x.id} className="chat-row">
                          {renaming?.id === x.id ? (
                            <input className="rename" autoFocus aria-label="Chat name" value={renaming.text} onChange={(e) => setRenaming({ id: x.id, text: e.target.value })}
                              onBlur={() => finishRename(x, true)} onKeyDown={(e) => { if (e.key === "Enter") finishRename(x, true); else if (e.key === "Escape") { e.preventDefault(); finishRename(x, false); } }} />
                          ) : (
                            <button className={`item-main row ${x.id === p.sessionId ? "active" : ""}`} onPointerDown={(e) => p.onRowDown?.(e, x)} onClick={() => p.onOpenSession(p.projectId!, x.id)}>
                              <span className="ellipsis" title={x.title}>{x.title === "New conversation" ? "New chat" : x.title}</span>{mark(x.id)}<span className="date">{chatTime(x.modified)}</span>
                            </button>
                          )}
                          <button className="row-more" aria-haspopup="menu" aria-expanded={menuFor === x.id} aria-label={`Options for ${x.title}`} onClick={() => { setConfirming(false); setMenuFor(menuFor === x.id ? null : x.id); }} disabled={p.busy || x.unsaved}>⋯</button>
                          {menuFor === x.id && <div onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setMenuFor(null); setConfirming(false); } }}><RowMenu pinned={x.pinned} confirming={confirming} waits={waitsFor(x.id)} onPick={(a) => pickFromMenu(x, a)} onGroup={p.onToGroup && (() => { setMenuFor(null); setConfirming(false); p.onToGroup!(x); })} /></div>}
                        </div>
                      ))}
                    </div>
                  ))}</>;
                })()}
              </>
            ) : (
              <>
            {surf}{boards}
            <div className="side-title">
              Folders
              <button className="link" onClick={p.onAddProject} disabled={held}>+ Add</button>
            </div>
            {p.projects.length === 0 && <p className="hint-small">Choose a folder. The AI works there and saves new files there.</p>}
            {p.projects.map((project) => (
              <div key={project.id} className={`item ${project.id === p.projectId ? "active" : ""}`}>
                <button className="item-main" onClick={() => p.onSelectProject(project.id)} disabled={held} title={project.path}>
                  {project.name}
                </button>
                {project.id === p.projectId && (
                  <button className="link" onClick={() => p.onRemoveProject(project.id)} disabled={held} title="Remove from list (the folder is untouched)">×</button>
                )}
              </div>
            ))}
            {p.projectId && (
              <>
                <div className="side-title">
                  Chats
                  <button className="link" onClick={p.onNewChat}>+ New</button>
                </div>
                {p.sessions.length === 0 && <p className="hint-small">{ux.emptyChats}</p>}
                {p.sessions.map((s) => (
                  <button key={s.id} className={`item-main row ${s.id === p.sessionId ? "active" : ""}`} onPointerDown={(e) => p.onRowDown?.(e, s)} onClick={() => p.onOpenSession(p.projectId!, s.id)}>
                    <span className="ellipsis" title={s.title}>{s.title}</span>{mark(s.id)}
                    <span className="date">{chatTime(s.modified)}</span>
                  </button>
                ))}
              </>
            )}
              </>
            )}
          </>
        )}
      </div>
      {p.error && <p className="side-error" role="alert">{p.error}</p>}
      {!p.bare && <ProfileButton open={p.settingsOpen} onOpen={p.onProfile} />}
    </nav>
  );
}
