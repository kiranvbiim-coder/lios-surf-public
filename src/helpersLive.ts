// A helper's chat while it works (HelpersChat.tsx): its own events (`helperEvent`) make the lines as they make a chat's (chatState.ts), and what its file
// says is laid over them. The file is the truth for whole messages and steps; the events bring what is not in it yet, and what it never has (thinking,
// the output of a step that still runs). Nothing may stand twice or go missing where the two meet.
import { chatEvent, NEW_CHAT, turnId, type Turn } from "./chatState";
import type { UiEvent } from "./ipc";
import { mergeView, type ModuleName } from "./steps";

export interface HelperLive { all: Turn[]; /** Those of them that stand in the file. */ file: ReadonlySet<number> }
export const NO_LINES: HelperLive = { all: [], file: new Set() };
/** So many of the file's newest lines a whole text is looked for in. */
const NEWEST = 12;

/** One event of the helper's own chat. */
export function helperHeard(was: HelperLive, event: UiEvent, modules: ModuleName[], now?: number): HelperLive {
  const all = chatEvent({ ...NEW_CHAT, turns: was.all }, event, modules, now).turns;
  return all === was.all ? was : { all, file: was.file };
}

/** The same words: a line heard from somewhere in the middle of a message is a part of the whole one in the file. */
const holds = (whole: Turn, part: Turn): boolean => whole.role === part.role && !whole.tool && !part.tool && part.text.trim() !== "" && whole.text.includes(part.text.trim());

/** The file's lines, as they are now, laid over what is shown. Each takes the place of the line that says the same; one the events never brought is put
 *  where it belongs; one the file no longer has (the engine wrote it anew, shorter) goes, with what was heard before it. */
export function helperRead(was: HelperLive, rows: Turn[]): HelperLive {
  const all = [...was.all], ids = new Set<number>(), used = new Set(all.map((t) => t.id));
  let at = 0;
  for (const row of rows) {
    // A step is known by the number of its call, words by what they say. The numbers the rows come with say nothing here (`settled` may hand one on).
    let found = -1;
    for (let i = row.tool ? 0 : at; i < all.length && found < 0; i++) {
      const is = all[i];
      if (ids.has(is.id)) continue;
      if (row.tool ? is.tool?.callId === row.tool.callId : !is.tool && is.role === row.role && (was.file.has(is.id) ? is.text === row.text : holds(row, is))) found = i;
    }
    if (found < 0) {
      const id = used.has(row.id) ? turnId() : row.id;
      all.splice(at, 0, { ...row, id }); ids.add(id); used.add(id); at += 1;
      continue;
    }
    const heard = all[found];
    // What the events brought of a step that still runs stays: the file has its call, not yet its output.
    const tool = row.tool && heard.tool && !row.tool.view?.result ? { ...row.tool, ...heard.tool, view: mergeView(row.tool.view, heard.tool.view) } : row.tool;
    all[found] = { ...row, id: heard.id, ...(tool ? { tool } : {}) };
    ids.add(heard.id); at = found + 1;
  }
  let gone = -1;
  for (let i = 0; i < all.length; i++) if (was.file.has(all[i].id) && !ids.has(all[i].id)) gone = i;
  const newest = rows.slice(-NEWEST);
  // A word that came after the file had its whole message is not said again.
  return { all: all.filter((t, i) => ids.has(t.id) || (i > gone && !was.file.has(t.id) && !(t.role === "assistant" && !t.live && newest.some((r) => holds(r, t))))), file: ids };
}

/** What is drawn: a word that is still being heard is left out while the file's newest lines already say it. */
export function helperShown(state: HelperLive): Turn[] {
  const newest = state.all.filter((t) => state.file.has(t.id)).slice(-3);
  return state.all.filter((t) => !(t.live && t.role === "assistant" && !state.file.has(t.id) && newest.some((r) => holds(r, t))));
}
