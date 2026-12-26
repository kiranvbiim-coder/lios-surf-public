import answers from "../engineering/terminal-answers.json";

/** The engine answers some commands with a hint for its own terminal or for another program. Here that hint says what can be done in this window; a line
 *  about something only the terminal has is left out. `engineering/terminal-answers.json` has the engine's exact words, checked against the engine itself. */
export function forThisWindow(text: string): string {
  if (text.trim() === "[]") return "No scan is running or saved."; // only /security status answers with a bare list
  const said = answers.reduce((t, a) => t.replaceAll(a.engine, a.here), text);
  return said.split("\n").filter((line) => !(line.startsWith("  /todo") && line.includes("(TUI only)"))).join("\n");
}

/** What the engine prints for a command, read back into what it means. `/context` is a table of bars drawn in characters (context-report.ts in the
 *  engine): here it becomes figures. Anything else keeps its lines as printed. */
export interface ContextReport { window: number; percent: number; rows: { label: string; tokens: number }[]; notes: string[] }

export function contextReport(text: string): ContextReport | null {
  const [first, ...rest] = text.split("\n");
  const head = /^Context window: (\d+) tokens \((\d+)% used\)$/.exec(first.trim());
  if (!head) return null;
  const rows: ContextReport["rows"] = [], notes: string[] = [];
  for (const line of rest) {
    const row = /^ {2}(\S.*?) +\[[█░·]*\](?: \d+%)? +(\d+) tokens$/.exec(line);
    if (row) rows.push({ label: row[1] === "Auto-compact buf" ? "Auto-compact buffer" : row[1], tokens: Number(row[2]) });
    else if (line.trim()) notes.push(line.trim());
  }
  return { window: Number(head[1]), percent: Number(head[2]), rows, notes };
}

/** Whether the answer is a text with headings (`/changelog`, `/memory view`): it is drawn as one, not with its signs. */
export const isWritten = (text: string) => /^#{1,4} \S/.test(text);

/** Whether the printed text lines up in columns, and so needs letters of one width. */
export const inColumns = (text: string) => /\S {2,}\S|[█░│┌└]/.test(text);
