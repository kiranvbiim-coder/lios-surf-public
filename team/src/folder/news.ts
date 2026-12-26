// How old is what the folder gives (CONTRACT 5.4)? Per computer, by its own clock, since no other time is signed by anyone. And when did it last move?
import type { DeviceId } from "../contract.ts";
import { b64e, canonical } from "../codec.ts";
import { sha } from "./format.ts";
import type { FolderState } from "./state.ts";

export interface ComputerNews {
  device: DeviceId; /** Its newest file here that opens. null: none with a time one can believe. */ at: number | null;
  /** Files that it or others have named and that are not here, or do not open: at least so many. */ missing: number;
  /** It says it wrote something in the future: its clock was wrong, or it is lying. */ clockAhead: boolean;
}
export interface News { last: number | null; computers: ComputerNews[]; /** The answer "go on" is an answer to exactly this. */ token: string }
const SLACK = 600_000;

export function newsOf(s: FolderState, now: number): News {
  const by = new Map<DeviceId, ComputerNews>(), of = (device: DeviceId) => { let c = by.get(device); if (!c) by.set(device, c = { device, at: null, missing: 0, clockAhead: false }); return c; };
  for (const t of s.times(now + SLACK)) if (t.at !== null || t.ahead) { const c = of(t.device); c.at = t.at; c.clockAhead = !!t.ahead; }
  const missing = new Set([...s.named().map((n) => `${n.device} ${n.k}`), ...s.odds().filter((x) => !s.file(x.path)).map((x) => `${x.device} ${x.path.slice(46, -4)}`)]);
  for (const m of missing) of(m.slice(0, 43)).missing++;
  const computers = [...by.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || (a.device < b.device ? -1 : 1)), last = computers[0]?.at ?? null;
  return { last, computers, token: b64e(sha(canonical({ last: last ?? 0, list: computers.map((c) => ({ device: c.device, at: c.at ?? 0, missing: c.missing, ahead: c.clockAhead })) }))) };
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
/** "10:40" today, else "12 December", with the year if it is another one. */
export const when = (at: number, now: number): string => (sameDay(at, now) ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(at)
  : new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) }).format(at));
export const newsText = (n: News, now: number): string => (n.last === null ? "Nothing in this folder opens with this key." : `Last news from ${when(n.last, now)}. Others may have newer work.`);
/** null: nothing to say. Only said when something of ours has not been read by anyone; otherwise there may simply be no news. */
export const movingText = (m: { last: number; unread: number }, now: number, after = 3_600_000): string | null =>
  (m.unread && now - m.last >= after ? `The shared folder has not moved since ${when(m.last, now)}. Check that its sync program is running here.` : null);
