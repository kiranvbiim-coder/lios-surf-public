/** The widths of the window's three columns, in one place (docs/design/SHELL-MAP.md): the list of chats, the chat, the work. Everything that needs one asks here. */
export const RAIL = { least: 360, most: 900 } as const;
/** What each column wants, and the least it is given before one has to go: the least are those of the three-column window before the new look. */
const WISH = { list: 240, chat: 380, work: 540, gap: 26, end: 20 } as const;
const LEAST = { list: 180, chat: RAIL.least, work: 220, gap: 6, end: 6 } as const;
/** From here all three stand beside each other. Under it the list or the work gives way, whichever was not used last. */
export const THREE = LEAST.list + LEAST.chat + LEAST.work + LEAST.gap + LEAST.end;
/** From here on nothing has to give up anything but the work a part of its wish. */
const FULL = 980;
/** The window from which the work has all it wants beside the chat. A page (Settings, Git) needs it: under this it lies over the chat, as the sheets did; and the work comes by itself only from here. */
export const roomyFrom = (listOpen: boolean): number => (listOpen ? WISH.list : 0) + WISH.chat + WISH.gap + WISH.work + WISH.end;

/** What the conversation gets when nobody moved the line: 32 % of the window, whole steps of 4, up to 540: a full card of a step has room. */
export const railByItself = (width: number): number => Math.min(540, Math.max(WISH.chat, Math.ceil((width * 0.32) / 4) * 4));

export interface Columns { list: number; chat: number; gap: number; work: number; end: number }
/** The columns of a window of this width. `wanted`: the width of the chat the person dragged to. */
export function columns(width: number, open: { list: boolean; work: boolean }, wanted: number | null, /** The width of the list of chats where there is room for all. */ listWish: number = WISH.list): Columns {
  if (!open.work) { const list = open.list ? listWish : 0; return { list, chat: width - list, gap: 0, work: 0, end: 0 }; }
  const room = Math.min(1, Math.max(0, (width - THREE) / (FULL - THREE))), size = (what: keyof typeof WISH) => Math.round(LEAST[what] + (WISH[what] - LEAST[what]) * room);
  const list = open.list ? size("list") + Math.round((listWish - WISH.list) * room) : 0, gap = size("gap"), end = size("end"), least = size("chat");
  const most = Math.max(least, Math.min(RAIL.most, width - list - gap - end - WISH.work));
  const chat = Math.min(most, Math.max(least, Math.round(wanted ?? railByItself(width))));
  return { list, chat, gap, work: width - list - chat - gap - end, end };
}

const KEY = "lios.shell.v2";
export interface Kept { /** The width of the chat as the person left it, for each folder; a folder without one goes by itself. */ rails: Record<string, number>; /** The list of chats is open: at the start, and until the person closes it. */ list: boolean; /** The right side is open: once the person opened it, until they close it. */ work: boolean; /** The chats that are shown alone. */ alone: string[] }
/** Which of the two sides stand beside the chat. Where they do not both fit, the one that was not used last gives way; what the person chose is kept (as the panes of the three-column window did). */
export function sidesShown(wanted: { list: boolean; work: boolean }, width: number, last: "list" | "work"): { list: boolean; work: boolean } {
  const tight = wanted.list && wanted.work && width < THREE;
  return { list: wanted.list && !(tight && last === "work"), work: wanted.work && !(tight && last === "list") };
}
export function loadKept(store: Pick<Storage, "getItem"> = localStorage): Kept {
  try {
    const raw = JSON.parse(store.getItem(KEY) ?? "null");
    if (raw && typeof raw === "object") return {
      rails: Object.fromEntries(Object.entries(raw.rails && typeof raw.rails === "object" ? raw.rails as object : {}).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])).slice(-100).map(([k, w]) => [k, Math.min(RAIL.most, Math.max(RAIL.least, w))])),
      list: raw.list !== false,
      work: raw.work === true,
      alone: Array.isArray(raw.alone) ? raw.alone.filter((x: unknown) => typeof x === "string").slice(-200) : [],
    };
    // The window before the new look (up to 17.1) kept the two sides under another name: whoever had closed the list or opened the files finds them so. Its widths were those of other columns.
    const before = raw === null ? JSON.parse(store.getItem("lios.layout.v1") ?? "null") : null;
    if (before && typeof before === "object") return { rails: {}, list: before.leftOpen !== false, work: before.rightOpen === true, alone: [] };
  } catch { /* a damaged value falls back to what nobody chose */ }
  return { rails: {}, list: true, work: false, alone: [] };
}
export function saveKept(k: Kept, store: Pick<Storage, "setItem"> = localStorage) {
  try { store.setItem(KEY, JSON.stringify(k)); } catch { /* storage may be full or closed: it holds until the window closes */ }
}
