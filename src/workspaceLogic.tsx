import { Icon } from "./icons";

export interface FolderChoice { id: string; name: string; path: string; shown?: string; lastUsed?: number; /** The folder it is a second copy of. */ copyOf?: string }

/** The folders, the one a chat was opened in most recently first. Folders never opened keep their order after the opened ones. */
export function recentFirst<T extends { lastUsed?: number }>(list: T[]): T[] {
  return list.map((p, i) => ({ p, i })).sort((a, b) => (b.p.lastUsed ?? 0) - (a.p.lastUsed ?? 0) || a.i - b.i).map((x) => x.p);
}

/** The same, with every second copy right under its folder. */
export function withCopies<T extends { id: string; lastUsed?: number; copyOf?: string }>(list: T[]): T[] {
  const under = (p: T) => p.copyOf !== undefined && list.some((q) => q.id === p.copyOf), all = recentFirst(list);
  return all.filter((p) => !under(p)).flatMap((p) => [p, ...all.filter((c) => under(c) && c.copyOf === p.id)]);
}

/** The folder choice at the start of a chat: every folder the person has worked in (My workspace is one of them), where each one is with the
 *  home folder written `~`, the current one marked, and a way to choose another folder. */
export function WorkspaceMenu({ projects, currentId, busy, onSelect, onChoose }: { projects: FolderChoice[]; currentId: string | null; busy: boolean; onSelect: (id: string) => void; onChoose: () => void }) {
  return (
    <>
      <div className="ws-caption" role="presentation">Recent folders</div>
      {withCopies(projects).map((project) => {
        const current = project.id === currentId;
        return (
          <button key={project.id} role="menuitem" aria-label={`${project.name}, ${project.shown ?? project.path}`} className={`ws-item ws-folder ${current ? "on" : ""}`} aria-current={current ? "true" : undefined} title={project.shown ?? project.path} onClick={() => onSelect(project.id)} disabled={busy}>
            <span className="ws-check" aria-hidden="true">{current && <Icon name="check" size={14} />}</span>
            <span className="ws-folder-text"><span className="ellipsis">{project.name}</span>{project.copyOf && <span className="fine">Second copy</span>}<span className="fine ellipsis">{project.shown ?? project.path}</span></span>
          </button>
        );
      })}
      <button role="menuitem" aria-label="Choose another folder…" className="ws-item" onClick={onChoose} disabled={busy}>Choose another folder…</button>
    </>
  );
}
