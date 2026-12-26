/** The `@` mention the engine reads as "this file's contents" (checked on the real engine: a plain name, a quoted name with a space and a full
 *  path outside the workspace all arrive as the file; an unquoted name with a space does not). Inside the workspace the short path is used. */
export function mentionFor(path: string, root: string | null): string {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const [p, r] = [norm(path), root ? norm(root) : null];
  const shown = r && p.startsWith(`${r}/`) ? p.slice(r.length + 1) : p;
  return /\s/.test(shown) ? `@"${shown}"` : `@${shown}`;
}

/** The message box text with mentions for these files added at the end. */
export function insertMentions(draft: string, paths: string[], root: string | null): string {
  if (paths.length === 0) return draft;
  const lead = draft === "" || /\s$/.test(draft) ? draft : `${draft} `;
  return `${lead}${paths.map((p) => mentionFor(p, root)).join(" ")} `;
}
