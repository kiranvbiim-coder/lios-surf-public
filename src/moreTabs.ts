/** The tabs of the More window: all of them, for everyone. */
export const MORE_TABS = ["Chat", "Session", "Goal", "Side question", "Queue", "Run a command", "Browser", "Subagents", "Stats", "Shortcuts", "Console"] as const;
export type MoreTab = (typeof MORE_TABS)[number];
/** Only in Developer mode (Quinn, 24 Dec 2026). */
const DEV_TABS: readonly string[] = ["Run a command", "Console"];
export const visibleMoreTabs = (dev: boolean): MoreTab[] => MORE_TABS.filter((t) => dev || !DEV_TABS.includes(t));
export const canOpenMoreTab = (tab: string, dev: boolean): tab is MoreTab => (visibleMoreTabs(dev) as string[]).includes(tab);
