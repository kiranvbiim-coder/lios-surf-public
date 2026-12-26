// The team's tasks (CONTRACT 4.4). Every field remembers which values it replaced, so two changes made apart are both kept and shown.
import type { DeviceId, PersonId, Rid } from "../contract.ts";
import { MAX_TEXT, MAX_TITLE, isId, isIds, isObject, isText, isTime, only, place, type Entry } from "./entry.ts";

export type Status = "todo" | "doing" | "done";
export interface Fields { title: string; status: Status; who: PersonId | null; due: string | null; notes: string; gone: boolean }
export const FIELDS = ["title", "status", "who", "due", "notes", "gone"] as const;
export type Field = (typeof FIELDS)[number];
/** `over`: the changes this one replaces, as its writer saw them. A new task has `task` left out; its id is the id of the change. */
export interface TaskContent { op: "set"; task?: Rid; set: Partial<Fields>; over: Rid[]; at: string; from?: { doc?: string; label: string } }
export interface Other<F extends Field = Field> { field: F; value: Fields[F]; by: PersonId; on: DeviceId; id: Rid }
export interface Task extends Fields { id: Rid; from?: { doc?: string; label: string }; by: PersonId; done_at?: string; /** values that nobody has chosen against yet */ others: Other[]; /** who set each value that stands */ set_by: Partial<Record<Field, PersonId>>; /** and on which computer */ set_on: Partial<Record<Field, DeviceId>>; /** values someone chose between two */ chosen: { field: Field; by: PersonId; at: string }[]; /** what the next change of a field has to name in `over` */ heads: Record<Field, Rid[]>; last: Rid }

const START: Fields = { title: "", status: "todo", who: null, due: null, notes: "", gone: false };
const OK: { [F in Field]: (v: unknown) => boolean } = {
  title: (v) => isText(v, MAX_TITLE) && v.trim() !== "", status: (v) => v === "todo" || v === "doing" || v === "done", who: (v) => v === null || isId(v),
  due: (v) => v === null || (typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v))), notes: (v) => isText(v, MAX_TEXT), gone: (v) => typeof v === "boolean",
};
export function taskContent(v: unknown): TaskContent | null {
  if (!isObject(v) || v.op !== "set" || !isObject(v.set) || !isIds(v.over, 1000) || !isTime(v.at) || !only(v, ["op", "task", "set", "over", "at", "from"])) return null;
  const set = v.set; if (!Object.keys(set).length || !only(set, FIELDS) || !FIELDS.every((f) => !(f in set) || OK[f](set[f]))) return null;
  if (v.task === undefined ? !("title" in set) || v.over.length : !isId(v.task)) return null;
  if (v.from !== undefined && !(isObject(v.from) && isText(v.from.label, MAX_TITLE) && (v.from.doc === undefined || isId(v.from.doc)) && only(v.from, ["doc", "label"]))) return null;
  return v as unknown as TaskContent;
}

/** All tasks of ONE document, deleted ones left out: a change written anywhere else is not about them. A deletion takes away only what its writer had seen: a change made apart from it brings the task back, with both shown. */
export function taskList(entries: readonly Entry[]): Task[] {
  const all = new Map<Rid, { e: Entry; c: TaskContent }>(), byTask = new Map<Rid, { e: Entry; c: TaskContent }[]>();
  for (const e of place(entries)) { const c = taskContent(e.content); if (!c) continue; const x = { e, c }, task = c.task ?? e.id; all.set(e.id, x); if (e.counts) byTask.set(task, [...(byTask.get(task) ?? []), x]); }
  const out: Task[] = [];
  for (const [id, list] of byTask) {
    const first = all.get(id); if (!first?.e.counts || first.c.task !== undefined) continue; // refused or not here: nothing hangs on it
    const heads = {} as Record<Field, Rid[]>, others: Other[] = [], set_by: Task["set_by"] = {}, set_on: Task["set_on"] = {}, chosen: Task["chosen"] = [], now = { ...START }, last = {} as Record<Field, { e: Entry; c: TaskContent } | undefined>;
    for (const f of FIELDS) {
      const mine = list.filter((x) => f in x.c.set), replaced = new Set<Rid>(), newest = new Map<string, { e: Entry }>();
      for (const x of mine) { // a computer's own next value replaces its last one, named or not: nobody can pile up more than one per computer
        const was = newest.get(x.e.device); if (!was) { newest.set(x.e.device, x); continue; }
        const later = x.e.dseq > was.e.dseq; replaced.add((later ? was : x).e.id); if (later) newest.set(x.e.device, x);
      }
      for (const x of mine) { // everything it stood on, also through a change that was refused later
        const go = [...x.c.over], done = new Set<Rid>(); while (go.length) { const at = go.pop()!; if (done.has(at)) continue; done.add(at); const y = all.get(at); if (!y || (y.c.task ?? y.e.id) !== id) continue; replaced.add(at); if (f in y.c.set && !y.e.counts) go.push(...y.c.over); }
      }
      const open = mine.filter((x) => !replaced.has(x.e.id)), win = open.at(-1); // latest place stands until someone chooses
      heads[f] = open.map((x) => x.e.id); last[f] = win;
      if (win) { set_by[f] = win.e.author; set_on[f] = win.e.device; if (win.c.over.filter((o) => { const y = all.get(o); return y && f in y.c.set; }).length > 1) chosen.push({ field: f, by: win.e.author, at: win.c.at }); (now as Record<Field, unknown>)[f] = win.c.set[f]; const told = new Set([win.c.set[f]]); for (const x of open) if (!told.has(x.c.set[f])) { told.add(x.c.set[f]); others.push({ field: f, value: x.c.set[f]!, by: x.e.author, on: x.e.device, id: x.e.id }); } }
    }
    if (now.gone) { // the deletion covers what it names; anything else is work its writer had not seen
      const seen = new Set(last.gone!.c.over), missed = FIELDS.flatMap((f) => (f === "gone" ? [] : heads[f].filter((h) => !seen.has(h))));
      if (!missed.length) continue;
      now.gone = false; others.push({ field: "gone", value: true, by: last.gone!.e.author, on: last.gone!.e.device, id: last.gone!.e.id });
    }
    const end = list.at(-1)!;
    out.push({ id, ...now, ...(first.c.from ? { from: first.c.from } : {}), by: end.e.author, ...(now.status === "done" && last.status ? { done_at: last.status.c.at } : {}), others, set_by, set_on, chosen, heads, last: end.e.id });
  }
  return out;
}

const MAX_OVER = 1000; // what taskContent accepts: one more and the whole change would be void
/** The content of a change made while looking at `t`. Deleting names everything seen. Choosing between two values is the same: write the one you want. */
export const change = (t: Task, set: Partial<Fields>, at: string): TaskContent => ({ op: "set", task: t.id, set, over: [...new Set((set.gone ? FIELDS : (Object.keys(set) as Field[])).flatMap((f) => t.heads[f]))].slice(-MAX_OVER), at });
/** "Keep it" after someone deleted it. */
export const keepTask = (t: Task, at: string): TaskContent => ({ op: "set", task: t.id, set: { gone: false }, over: t.heads.gone.slice(-MAX_OVER), at });
