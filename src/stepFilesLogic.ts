import type { Undone } from "./ipc";
import { argsOf, outputOf, type StepTool } from "./steps";

/** The engine's screenshot files as a step's text names them (the window may show them as `lios-sshots-…`). Absolute paths only. */
const SCREENSHOT = /\/[^\s"'`<>()]*\/(?:om[p]|lios)-sshots-[\w-]+\.(?:png|jpe?g|webp|gif)/g;
const MOST_PICTURES = 4;

/** Screenshot files a finished step names without having brought the picture along: the window asks the host to read them. */
export function pictureRefs(tool: StepTool): string[] {
  if (tool.state !== "done" || (tool.images?.length ?? 0) > 0) return [];
  return [...new Set(outputOf(tool).match(SCREENSHOT) ?? [])].slice(0, MOST_PICTURES);
}

/** `agent://CountA`, `local://plan.md`, `ssh://host/x`: something the engine reaches by address. It is no file of the person's: no Open, no Undo. */
export const isAddress = (path: string): boolean => /^[a-z][\w+.-]*:\/\//i.test(path);

/** The file a finished write or edit step changed, as the call named it (project-relative, full, or `~/`). The host checks it is in the project. */
export function writtenFile(tool: StepTool): string | null {
  const path = namedFile(tool);
  return path && !isAddress(path) ? path : null;
}

/** Whether a finished step may have changed a file that Undo can put back: a write or edit, but not to an address. */
export function mayUndoFile(tool: StepTool): boolean {
  if (tool.name !== "write" && tool.name !== "edit") return false;
  const path = namedFile(tool);
  return path === null || !isAddress(path);
}

/** The step the chat's newest change was made in: a file write or edit, or the last thing a Suite did. */
export function newestChange(tools: StepTool[], lastSuiteCall: string | null): string | null {
  return [...tools].reverse().find((t) => t.state === "done" && (mayUndoFile(t) || (lastSuiteCall !== null && t.callId === lastSuiteCall)))?.callId ?? null;
}

function namedFile(tool: StepTool): string | null {
  if (tool.state !== "done" || (tool.name !== "write" && tool.name !== "edit")) return null;
  const { path, input } = argsOf(tool);
  if (typeof path === "string" && path.trim()) return path.trim();
  if (typeof input === "string") return /@@\u200b?:open[ \t]+(.+)/.exec(input)?.[1].trim() || null;
  return null;
}

/** Candidates asked about, and the most cards shown. A command's text can name inputs that are not there, so more are asked about than shown. */
export const MOST_RESULT_CANDIDATES = 8;
export const MOST_RESULT_CARDS = 4;
const RESULT_EXT = "mp4|m4v|mov|webm|html?|png|jpe?g|gif|webp|pdf";
/** A path that starts at a slash or `~/` may hold spaces (the default folder is "My workspace"); it ends at the first file ending. */
const FULL_PATH = new RegExp(`(?:^|[\\s"'\`(=:\\[])((?:~/|/)[^\\n"'\`<>|*?]*?\\.(?:${RESULT_EXT}))(?![\\w/])`, "gi");
/** A relative path is one word (it may have folders in it). */
const RELATIVE_PATH = new RegExp(`(?:^|[\\s"'\`(=:\\[])((?:\\.{1,2}/)?[\\w@%+,.\\-]+(?:/[\\w@%+,.\\-]+)*\\.(?:${RESULT_EXT}))(?![\\w/])`, "gi");

/**
 * Files a finished command or code cell names as a result (a saved page, a screen recording, a picture): paths with a page, picture or video ending in what
 * it printed or was run with. They are only candidates: the host says whether each is a file inside the project, and the window shows a card for those that are.
 */
export function resultFileRefs(tool: StepTool): string[] {
  if (tool.state !== "done" || (tool.name !== "bash" && tool.name !== "eval" && tool.name !== "browser")) return [];
  const found: string[] = [];
  let text = `${outputOf(tool)}\n${Object.values(argsOf(tool)).filter((v) => typeof v === "string").join("\n")}`;
  for (const re of [FULL_PATH, RELATIVE_PATH]) {
    re.lastIndex = 0;
    const named = [...text.matchAll(re)].map((m) => m[1].trim());
    for (const path of named) {
      if (/(?:om[p]|lios)-sshots-/.test(path) || /^https?:/i.test(path) || /^\/\//.test(path)) continue;
      if (!found.includes(path)) found.push(path);
    }
    // What a full path covered is not read again as a relative one ("workspace/out/a.mp4" inside "/Users/k/My workspace/out/a.mp4").
    for (const path of named) text = text.split(path).join(" ");
  }
  // `out/a.mp4` and `/Users/k/proj/out/a.mp4` are one file: keep the full one.
  return found.filter((p) => !found.some((q) => q !== p && q.startsWith("/") && !p.startsWith("/") && q.endsWith(`/${p.replace(/^\.\//, "")}`))).slice(0, MOST_RESULT_CANDIDATES);
}

/** What is said about an Undo beyond "Undone": the question when the person worked on it after the AI, and where their own version went. */
export function undoWords(came: Undone, suite: boolean): string | null {
  if (came.state === "changedSince") return suite
    ? "Something here changed after the AI's change. Undo takes that back too. A copy of how it is now is kept."
    : `You changed ${came.what} after the AI did. Undo puts the old version back and keeps yours beside it.`;
  if (came.state === "done" && came.kept.length) return suite ? "Undone. A copy of how it was is kept." : `Undone. Your own version is now ${came.kept.join(", ")}, in the same folder.`;
  return null;
}
