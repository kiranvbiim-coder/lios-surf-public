import { NOT_UNDERSTOOD, ONE_STAYS, type Settings, asRecord, listShown, recordShown, same, withEntry } from "./settingsLogic";

/** Which services search the web, and in which order. The engine keeps the first as the model of the work "web" and the rest as the list of models that take over from it. */
export const FIRST = "modelRoles", REST = "retry.fallbackChains";
const WORK = "web";

/** Every search service of the engine 19.8.2: name, and what one has to know before it works. The names of those without a line here are shown as they are written. */
const SERVICES: Record<string, string> = {
  parallel: "Parallel", hosted: "The AI's own search", exa: "Exa", firecrawl: "Firecrawl", searxng: "Your own SearXNG", startpage: "Startpage", duckduckgo: "DuckDuckGo", ecosia: "Ecosia", google: "Google", mojeek: "Mojeek", public: "Several public pages",
  tavily: "Tavily", kagi: "Kagi", hackernews: "Hacker News", keenable: "Keenable", perplexity: "Perplexity",
  brave: "Brave", deepseek: "DeepSeek", jina: "Jina", kimi: "Kimi", ollama: "Ollama", sofya: "Sofya", synthetic: "Synthetic", tinyfish: "TinyFish", zai: "Z.AI",
};
/** What the engine does by itself, in its order (web/search of 18.22.2, and an offline run of 19.8.2). */
export const USUAL = ["parallel", "hosted", "exa", "firecrawl", "searxng", "startpage", "duckduckgo", "ecosia", "google", "mojeek", "public"].map((id) => `web/${id}`);
/** The services whose key can be typed on this page. It goes into the engine's own store of sign-ins, never into a setting. */
export const KEYED = ["tavily", "exa", "parallel", "kagi"];
/** Those this page offers: they work without a key, or their key can be typed here. */
export const OFFERED = [...USUAL, "web/tavily", "web/kagi", "web/perplexity", "web/keenable", "web/hackernews"];
/** They send nothing without a key of the person's; the others that take one work without it too. */
const ONLY_WITH_KEY = ["tavily", "kagi"];
const ALWAYS_WITHOUT = ["startpage", "duckduckgo", "ecosia", "google", "mojeek", "public", "hackernews", "firecrawl", "keenable", "perplexity"];

const idOf = (item: string) => (item.startsWith("web/") ? item.slice(4) : null);
export const searchName = (id: string): string => SERVICES[id] ?? id;

/** What is known of the things around a service; `keys`: those a key is saved for, `null` while that is not known. */
export interface Around { keys: string[] | null; address: boolean; free: boolean; exa: boolean }
/** One service as a person reads it; `null`: this page does not understand it. A model of a provider can stand in the list too and is named as it is written. */
export function searchText(item: unknown, { keys, address, free, exa }: Around): { name: string; says?: string } | null {
  if (typeof item !== "string" || !item.includes("/")) return null;
  const id = idOf(item); if (id === null) return { name: item };
  const own = keys?.includes(id) ?? false;
  const says = id === "hosted" ? "Only when the model in the chat can search by itself."
    : id === "searxng" && !address ? "Left out until its address is written below."
    : ONLY_WITH_KEY.includes(id) && keys && !own ? "Left out until its key is added below."
    : id === "exa" && !exa ? "Switched off under All settings."
    : !free && (ALWAYS_WITHOUT.includes(id) || (KEYED.includes(id) && keys && !own)) ? "Left out: services without a key of yours are off."
    : undefined;
  return { name: searchName(id), says };
}

const unique = (list: unknown[]) => list.filter((x, i) => list.findIndex((y) => same(x, y)) === i);
const inOrder = (first: unknown, rest: unknown): unknown[] => unique([first ?? USUAL[0], ...((rest ?? USUAL) as unknown[])]);
/** For the eye: the order in force. */
export const orderShown = (all: Settings): unknown[] => { const rest = recordShown(all[REST])[WORK]; return inOrder(recordShown(all[FIRST])[WORK], rest === undefined ? undefined : listShown(rest, [])); };

const orNothing = (r: Record<string, unknown>) => (Object.keys(r).length > 0 ? r : null);
/** The two settings after the order was changed; every other work and every other list in them stays as it is. The usual order is written as nothing at all. An empty rest is written: without it the engine asks its usual services after the first. */
export function reorder(all: Settings, change: (now: unknown[]) => unknown[]): Settings {
  const first = asRecord(all[FIRST])[WORK], rest = asRecord(all[REST])[WORK];
  if ((first !== undefined && typeof first !== "string") || (rest !== undefined && !Array.isArray(rest))) throw new Error(NOT_UNDERSTOOD);
  const now = inOrder(first, rest), next = change(now);
  if (same(now, next)) return {};
  if (next.length === 0) throw new Error(ONE_STAYS);
  if (typeof next[0] !== "string") throw new Error("This one cannot stand first.");
  const usual = same(next, USUAL);
  return { [REST]: orNothing(withEntry(all[REST], WORK, usual ? undefined : next.slice(1))), [FIRST]: orNothing(withEntry(all[FIRST], WORK, usual ? undefined : next[0])) };
}

/** What was typed as an address, ready to be saved: `null` when it is empty, `undefined` when it is none. A name or password inside it would stand in the settings file. */
export function webAddress(typed: string): string | null | undefined {
  const text = typed.trim(); if (text === "") return null;
  try { const url = new URL(text); return /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash ? text.replace(/\/+$/, "") : undefined; } catch { return undefined; /* the answer: what was typed is no address, and the page says so */ }
}
/** Whole seconds, 1 to 300; `undefined`: something else was typed. */
export const secondsOf = (typed: string): number | undefined => (/^\s*\d{1,3}\s*$/.test(typed) && Number(typed) >= 1 && Number(typed) <= 300 ? Number(typed) : undefined);
