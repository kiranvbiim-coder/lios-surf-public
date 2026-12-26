/** The engine's `/tree` and `/rewind` pickers as they run here: their own state, keys and rows; the window only draws what they say. */
export interface TreeEntry { id: string; parentId: string | null; type: string; [field: string]: unknown }
export interface TreeNode { entry: TreeEntry; children: TreeNode[]; label?: string }
export interface TreePart { t: string; s?: string; strong?: boolean }
export type TreeCell = "node" | "rail" | "blank" | "across" | "cross" | "tee" | "corner";
export interface TreeRow { id: string; depth: number; branch: boolean; last: boolean; guides: readonly boolean[]; active: boolean; label?: string; parts: readonly TreePart[]; graph?: { cells: readonly TreeCell[]; split: boolean } }
export interface TreeTerm { entries: readonly TreeRow[]; field: { text: string; cursor: number }; maxRows: number; label?: { text: string; cursor: number }; filterLabel: string; total: number }
export interface TreeKey { id: string; text?: string; kind?: "press" | "repeat" | "release"; raw?: string }
export interface TreeAction { id: string; label: string; keys?: readonly string[]; primary?: boolean; end?: boolean }
export interface TreeDrawn { type: string; props: Record<string, unknown> }
export interface TreePicker {
  title: string; placeholder: string; total: number; tabs: readonly { id: string; label: string }[];
  tab(): string; selected(): string | null; empty(): TreePart[]; focus(): "list" | "preview"; actions(): TreeAction[]; term(): TreeTerm;
  onKey(key: TreeKey): boolean; onSelect(id: string): void; onActivate(id: string): void; onAction(act: string, event: { value?: string }): void;
  children: readonly (() => TreeDrawn | TreeDrawn[] | null)[];
}
export interface TreeSelectorProps {
  roots: readonly TreeNode[]; currentLeafId: string | null; terminalHeight: number; initialFilterMode?: string; sessionName?: string;
  onSelect(entryId: string, options: { summarize: boolean }): void; onCancel(): void; onLabelChange?(entryId: string, label: string | undefined): void;
}
export function TreeSelector(props: TreeSelectorProps): { props: { children: { props: TreePicker } } };

/** The rewind picker: the turns of the current path, and beside an outlined turn the branches that part there. */
export interface RewindMessage { role: string; content?: unknown; toolName?: string; stopReason?: string; errorMessage?: string }
export interface RewindTurn { blocks: readonly RewindMessage[]; outlined: boolean }
export interface RewindTerm {
  counter: { t: string; s: string }; filter?: { text: string; cursor: number }; sideLabel: string; truncated: boolean; empty?: string;
  turns: readonly RewindTurn[]; columns: readonly { label: string; active: boolean; turns: readonly RewindTurn[] }[];
}
export interface BranchIndex { readonly roots: readonly TreeNode[] }
export interface BranchPath { rootId: string; entries: TreeEntry[] }
export interface RewindSelectorProps {
  entries: readonly TreeEntry[]; startAt?: string; ignoreEscapeUntil?: number;
  siblingPaths(turnId: string): readonly BranchPath[]; branchCount(entryId: string): number; branchesAt(turnId: string): number;
  onSelect(entryId: string): void; onCancel(): void;
}
export function RewindSelector(props: RewindSelectorProps): { props: { term(): RewindTerm; onKey(key: TreeKey): boolean; onAction(act: string): void } };
export function hasRewindPoint(entries: readonly TreeEntry[]): boolean;
export function isTranscriptEntry(entry: TreeEntry): boolean;
export function indexBranches(roots: readonly TreeNode[]): BranchIndex;
export function forkSiblings(index: BranchIndex, entryId: string): TreeNode[];
export function siblingBranchPaths(index: BranchIndex, entryId: string): BranchPath[];
export function sessionLeafCounts(roots: readonly TreeNode[], currentLeafId: string | null): Map<string, number>;
/** Opens a picker: whatever the one before it was still following ends. */
export function open<T>(build: () => T): T;
