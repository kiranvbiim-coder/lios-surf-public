/** "From Limuria": a few words about what this version can do. They ship inside the app; nothing is fetched and nothing about the person is sent. Each sentence says
 *  only what the app does; no prices and no advertisements. */
export interface Item { id: string; title: string; says: string; button: string }

export const ITEMS: readonly Item[] = [
  { id: "board", title: "Your numbers on one page", says: "A Surf board shows the numbers of your own sheet. It only reads the sheet, and no AI is needed to make one.", button: "Open the Surf board" },
  { id: "versions", title: "Go back when you need to", says: "After an answer that changed files, a version of the folder is kept, to compare or go back to.", button: "Show earlier versions" },
  { id: "sea", title: "Everything in one place", says: "Your sea shows this folder's chats, saved jobs and your boards as cards.", button: "Open Your sea" },
];

const SEEN = "lios-news-seen", OFF = "lios-news-off";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export const newsOn = (store: Store = localStorage): boolean => store.getItem(OFF) === null;
export const setNewsOn = (on: boolean, store: Store = localStorage): void => (on ? store.removeItem(OFF) : store.setItem(OFF, "1"));
const seen = (store: Store): string[] => (store.getItem(SEEN) ?? "").split(",").filter(Boolean);
export const putAway = (id: string, store: Store = localStorage): void => store.setItem(SEEN, [...seen(store), id].join(","));
/** The one card to show: the first not put away, none while switched off. */
export const nextItem = (store: Store = localStorage): Item | null => (newsOn(store) ? ITEMS.find((i) => !seen(store).includes(i.id)) ?? null : null);
