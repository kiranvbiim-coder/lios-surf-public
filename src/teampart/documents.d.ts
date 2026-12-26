import type { ReactNode } from "react";
import type { DocsSource, TeamSource } from "../../team/ui/source.ts";
/** `at`: the open document; without it the list. */
export default function Documents(props: { source: TeamSource; docs: DocsSource; at?: string; onOpen: (id: string | undefined) => void }): ReactNode;
