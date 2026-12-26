import type * as Y from "yjs";
import type { DocsSource, TeamSource } from "../../team/ui/source.ts";
/** What sharing uses of team/ui/doc/desk.ts. */
export declare class DocDesk {
  static open(team: TeamSource, docs: DocsSource, id: string, options: { quiet: true }): Promise<DocDesk>;
  readonly host: { readonly doc: Y.Doc; close(): void };
  settle(): Promise<void>;
  save(): { at: string };
  close(): Promise<void>;
}
