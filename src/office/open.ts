/** Anywhere in the app can ask for an Office screen; Office.tsx hears it and loads the editor only then. `kind` is the screen's folder here (src/office/<kind>). */
/** A file of the chat's folder. */
export interface FolderFile { projectId: string; path: string }
export type Wanted = { kind: string; from: "new" | "file"; /** Opened without asking, when `from` is "file". */ file?: FolderFile; /** A piece of unsaved work to open (drafts.ts). */ draft?: string };
export const OFFICE_EVENT = "lios-office-open";
/** An Office screen was closed: what was kept aside may have changed. */
export const OFFICE_CLOSED = "lios-office-closed";
/** Leaves the open editor as its Close button does; nothing when none is open. */
export const leaveOffice = (): void => openOffice({ kind: "leave", from: "new" });
export const openOffice = (wanted: Wanted): void => { window.dispatchEvent(new CustomEvent<Wanted>(OFFICE_EVENT, { detail: wanted })); };
