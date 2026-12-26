// Company watch: what the host keeps (watch.rs). Nothing of it is given to the AI.
import { invoke } from "../host";

export interface News { title: string; source: string; at: string; url: string }
export interface Watched { ticker: string; readAt: number | null; bars: [day: number, close: number][]; news: News[]; problem: string | null }
export interface Watch { hasKey: boolean; companies: Watched[] }

export const watchState = () => invoke<Watch>("watch_state");
export const watchKey = (key: string | null) => invoke<Watch>("watch_key", { key });
export const watchAdd = (name: string) => invoke<Watch>("watch_add", { name });
export const watchRemove = (name: string) => invoke<Watch>("watch_remove", { name });
export const watchRefresh = (name: string) => invoke<Watch>("watch_refresh", { name });

/** The newest close of the US market that is surely over: 21:30 UTC of the last weekday (16:00 in New York, winter or summer, and a little after). */
export function lastClose(now: number): number {
  const at = new Date(now);
  for (let back = 0; ; back++) {
    const close = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() - back, 21, 30), day = new Date(close).getUTCDay();
    if (close <= now && day !== 0 && day !== 6) return close;
  }
}
/** Read by itself once a day: only what was read before and is older than the newest close. */
export const due = (company: Watched, now: number): boolean => company.readAt !== null && company.readAt < lastClose(now);
