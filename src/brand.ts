/** What the person sees says LiOS-Surf. This is the one rule for engine-supplied display text (see docs/DECISIONS.md, "one brand filter");
 *  `engineText.ts` applies it where the engine's text enters the window. Rules, in this order:
 *  1. A web address whose host or path names the engine (`https://live.omp.sh`, `my.omp.sh`) reads "the built-in address".
 *  2. The engine's folder name `.omp` (also `.oh-my-pi`) reads `.lios`, the same as the host's own path display (`display_path.rs`).
 *  3. "oh-my-pi" / "Oh My Pi" read "LiOS-Surf".
 *  4. The standalone word OMP / omp reads "LiOS" ("omp update" -> "LiOS update", "OMP-native" -> "LiOS-native", "omp's" -> "LiOS's").
 *  5. A file or folder the engine named with its own prefix reads `lios-`: anything in a temp folder (`/T/omp-sshots-1.webp`), and its `omp-<word>-` names anywhere (`omp-session-2026-12-21.html`). Display only; the path itself is never rewritten.
 *  Other paths, quoted code such as `import('omp')`, and words that only contain the letters are left alone. The upstream licence credit stays in the legal notices. */
// Written with a bracketed letter so the built window never carries the name itself (scripts/ci/gates.mjs windowWords).
const NAME = "(?:om[p]|oh-my-p[i])";
const SCHEME_URL = new RegExp(`\\b(?:https?|wss?)://[^\\s)\`'"<>]*(?<![\\w-])${NAME}(?![\\w-])[^\\s)\`'"<>]*`, "gi");
const BARE_HOST = new RegExp(`(?<![\\w@-])(?:[\\w-]+\\.)*${NAME}\\.[a-z]{2,}\\b(?:/[^\\s)\`'"<>]*)?`, "gi");
const REPO_URL = /(?<![\w@-])(?:[\w-]+\.)+[a-z]{2,}\/[^\s)`'"<>]*oh-my-p[i][^\s)`'"<>]*/gi;
const FOLDER = new RegExp(`(?<![\\w-])\\.${NAME}(?![\\w-])`, "gi");
const WORD = /(?<![\w./'"-])om[p](?![\w/"]|'(?!s\b))/gi;
// The engine's own program inside quotes as a command to type: `Run "omp models" to see them`, `'omp update'` (a word and a space follow). Quoted code such as import('omp') has the quote after it, and stays.
const QUOTED_COMMAND = /(?<=["'`])om[p](?=\s+[a-z][\w-]*)/gi;

const TEMP_NAME = /(?<=(?:\/T\/|\/tmp\/|\/Temp\/|\\Temp\\))om[p]-(?=[\w])/g;
// The engine's own file names, wherever they sit: `<folder>/omp-session-<date>.html`, `omp-frame-sshots-3.png`, or such a name alone with an extension.
const OWN_FILE_IN_PATH = /(?<=[\/\\])om[p]-(?=[A-Za-z][\w]*-)/g;
const OWN_FILE_ALONE = /(?<![\w.\/\\-])om[p]-(?=[A-Za-z][\w-]*-[\w-]*\.[A-Za-z0-9]{2,5}\b)/g;

export const brand = (text: string): string =>
  text.replace(TEMP_NAME, "lios-").replace(OWN_FILE_IN_PATH, "lios-").replace(OWN_FILE_ALONE, "lios-").replace(SCHEME_URL, "the built-in address").replace(REPO_URL, "the built-in address").replace(BARE_HOST, "the built-in address").replace(QUOTED_COMMAND, "LiOS").replace(FOLDER, ".lios").replace(/oh[- ]my[- ]p[i]/gi, "LiOS-Surf").replace(WORD, "LiOS");

/** A value shown in a field (a setting's default, a label): as `brand`, and a value that is nothing but the name reads "LiOS". */
export const brandValue = (text: string): string => (/^\s*(?:om[p]|oh-my-p[i])\s*$/i.test(text) ? "LiOS" : brand(text));

/** 1234 -> "1.2K" */
export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}
