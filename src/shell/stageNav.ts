/** Where the right side of the window is: one of this chat's tabs, or a page of its own. With a way back and forward, like a browser.
 *  Nothing here draws or asks; the shell keeps one `Nav` and every button, key and typed command changes it through these functions. */
export type PageId = "settings" | "account" | "endpoint" | "suites" | "library" | "skills" | "servers" | "git" | "history" | "usage" | "modes" | "memory" | "bring" | "ownhelpers" | "tools" | "beside" ;
/** `part`: which part of the page was asked for (a tab of Account, one of the chat tools). */
export type Place = { tab: string; /** The person pressed the first tab: it stays, whatever else has something. */ chosen?: true } | { page: PageId; part?: string };
export interface Nav { past: Place[]; now: Place; next: Place[] }

export const HOME: Place = { tab: "home" };
export const START: Nav = { past: [], now: HOME, next: [] };
const MOST = 50;

/** The pages of their own; every other page is a part of Settings, which has its own head (SettingsPanel.tsx). */
const OWN: readonly PageId[] = ["beside", "git", "history"];
export const isSettings = (page: PageId): boolean => !OWN.includes(page);
export const same = (a: Place, b: Place): boolean => ("tab" in a ? "tab" in b && a.tab === b.tab && a.chosen === b.chosen : "page" in b && a.page === b.page && a.part === b.part);
export const onPage = (n: Nav): { page: PageId; part?: string } | null => ("page" in n.now ? n.now : null);
/** The tab that is shown, or that lies under the open page. */
export const tabOf = (n: Nav): string => {
  if ("tab" in n.now) return n.now.tab;
  for (let i = n.past.length - 1; i >= 0; i--) { const p = n.past[i]; if ("tab" in p) return p.tab; }
  return "home";
};

export function go(n: Nav, to: Place): Nav {
  return same(n.now, to) ? n : { past: [...n.past, n.now].slice(-MOST), now: to, next: [] };
}
export function back(n: Nav): Nav {
  const to = n.past.at(-1);
  return to ? { past: n.past.slice(0, -1), now: to, next: [n.now, ...n.next] } : n;
}
export function forward(n: Nav): Nav {
  const to = n.next[0];
  return to ? { past: [...n.past, n.now], now: to, next: n.next.slice(1) } : n;
}
/** The page is done with: back to the tab under it. The page stays in reach with "forward". */
export const closePage = (n: Nav): Nav => (onPage(n) ? go(n, { tab: tabOf(n) }) : n);

/** A tab that is gone (the helpers of another chat, a Suite that was switched off) is no place any more. */
export function without(n: Nav, there: readonly string[]): Nav {
  const ok = (p: Place) => !("tab" in p) || there.includes(p.tab);
  if ([...n.past, n.now, ...n.next].every(ok)) return n;
  return { past: n.past.filter(ok), now: ok(n.now) ? n.now : { tab: there[0] ?? "home" }, next: n.next.filter(ok) };
}

/** When a run ends its result comes to the front: once for each run, only when the person is on the first tab anyway, and not while they type on the right side. */
export function resultComes(n: Nav, run: number, shownFor: number, typing: boolean): boolean {
  return run > shownFor && !typing && "tab" in n.now && n.now.tab === "home";
}
