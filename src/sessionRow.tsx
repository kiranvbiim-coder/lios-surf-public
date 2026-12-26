import { ux } from "./uxText";
import { newLook } from "./newlook/look";

export type RowAction = "rename" | "pin" | "unpin" | "fork" | "export" | "delete";

/** What a saved chat's menu offers, in order. */
export function rowActions(s: { pinned?: boolean }): { id: RowAction; label: string }[] {
  return [
    { id: "rename", label: "Rename" },
    s.pinned ? { id: "unpin", label: "Unpin" } : { id: "pin", label: "Pin" },
    { id: "fork", label: "Fork: carry on in a copy" },
    { id: "export", label: "Export as a web page" },
    { id: "delete", label: "Delete" },
  ];
}

/** A new chat name: one trimmed line of at most 120 characters, or null when nothing is left. */
export function cleanTitle(text: string): string | null {
  const one = text.split(/\s+/).filter(Boolean).join(" ").slice(0, 120).trim();
  return one || null;
}

/** The list scrolls so far that the whole menu can be seen. */
const intoView = (menu: HTMLElement | null) => menu?.scrollIntoView?.({ block: "nearest" });

/** The small menu under a chat's "⋯" button. Deleting asks once more. */
export function RowMenu({ pinned, confirming, waits = () => false, onPick, onGroup }: { pinned?: boolean; confirming: boolean; /** Puts this chat into a tab of Group Surf. */ onGroup?: () => void; /** What has to wait until the AI is done. */ waits?: (a: RowAction) => boolean; onPick: (a: RowAction | "keep") => void }) {
  if (confirming) {
    return (
      <div className="row-menu" role="menu" ref={intoView} aria-label="Delete this chat">
        <p className="fine">Delete this chat? It goes to the Trash.</p>
        <button role="menuitem" aria-label="Yes, delete" className="danger" onClick={() => onPick("delete")}>Yes, delete</button>
        <button role="menuitem" aria-label="Keep it" onClick={() => onPick("keep")}>Keep it</button>
      </div>
    );
  }
  const items = rowActions({ pinned }).map((a) => (
    <button key={a.id} role="menuitem" aria-label={a.label} className={a.id === "delete" ? "danger" : undefined} disabled={waits(a.id)} title={waits(a.id) ? ux.waitsForRun : undefined} onClick={() => onPick(a.id)}>{a.label}</button>
  ));
  // In the new look what takes something away stands last.
  if (onGroup) items.splice(newLook() ? items.findIndex((b) => b.key === "delete") : items.length, 0, <button key="group" role="menuitem" aria-label="Add to Group Surf" onClick={onGroup}>Add to Group Surf</button>);
  return <div className="row-menu" role="menu" ref={intoView} aria-label="Chat options">{items}</div>;
}
