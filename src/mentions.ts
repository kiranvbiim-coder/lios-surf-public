import { orElse } from "./failed";
import { invoke } from "./host";
import { mcpServers, searchFiles } from "./ipc";
import type { ServerRow } from "./serversLogic";

/** One line of the list behind `@`: what is shown, and the words that come into the box when it is chosen. */
export interface MentionRow { key: string; label: string; desc?: string; insert: string }

/** The names of the other computers in the person's own `~/.ssh/config`. The host reads the names and gives nothing else of that file. */
const sshHosts = () => invoke<string[]>("ssh_hosts");

/** The most lines the list shows (Composer.tsx). */
const SHOWN = 40;

/** What the AI can be pointed to besides files; each does something in the engine (19.8.2, atoms/parse.ts and tests/mentions.rs):
 *  - `help://eval/browser` gives the AI its browser in this chat, also where it is off in the settings;
 *  - `ssh://name/` is a place the AI's reading and writing steps open over the person's own SSH;
 *  - a tool server has no link of its own: its name, as in the names of its tools, tells the AI which tools are meant.
 *  Not here: mouse and keyboard (`help://eval/computer` would switch them on; modesLogic.ts does not offer that either), and saved secrets (the engine
 *  uses them by name, `@s:name`, but only its own terminal can save or list them, so there would be nothing to show). */
export function others(query: string, servers: ServerRow[], hosts: string[]): MentionRow[] {
  const asked = query.toLowerCase();
  const on = [...new Set(servers.filter((s) => s.enabled).map((s) => s.name))];
  const all: (MentionRow & { words: string })[] = [
    { key: "help:browser", label: "Browser", desc: "the AI may use its own browser in this chat", insert: "help://eval/browser", words: "browser web" },
    ...on.map((name) => ({ key: `server:${name}`, label: name, desc: "tool server", insert: `the ${name} tools`, words: `${name} tool server` })),
    ...hosts.map((name) => ({ key: `ssh:${name}`, label: name, desc: "another computer, over SSH", insert: `ssh://${name}/`, words: `${name} ssh` })),
  ];
  return all.filter((r) => r.words.toLowerCase().includes(asked)).map(({ words: _, ...row }) => row);
}

/** Files first, as they always were; the others after them, with room kept so that they are in the list. */
export function together(files: string[], rest: MentionRow[]): MentionRow[] {
  const kept = rest.slice(0, Math.max(10, SHOWN - files.length));
  return [...files.slice(0, SHOWN - kept.length).map((f) => ({ key: f, label: `@${f}`, insert: `@${f}` })), ...kept];
}

/** The list behind `@`, given to `show` twice: the files as soon as they are found, and again with the others after them. Files that cannot be searched are
 *  said by the caller; without the others the files still stand there. */
export async function behindAt(projectId: string, query: string, show: (rows: MentionRow[]) => void): Promise<void> {
  const rest = Promise.all([
    mcpServers(projectId).catch(orElse<ServerRow[]>([], "the list behind @ goes without tool servers")),
    sshHosts().catch(orElse<string[]>([], "the list behind @ goes without other computers")),
  ]);
  const files = await searchFiles(projectId, query);
  show(together(files, []));
  show(together(files, others(query, ...(await rest))));
}
