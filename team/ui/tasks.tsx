// Tasks of the whole team in three columns. The head stays, each column scrolls by itself.
import { useId, useState, type ReactNode } from "react";
import { State, Tabs } from "./kit/parts.tsx";
import { Select } from "./kit/Select.tsx";
import { Ask, Button, Dialog, Face, More, Notice, useAct, useTeam } from "./parts.tsx";
import { Readers, SeenLine } from "./readers.tsx";
import type { Person, OtherValue, PersonId, TaskStatus, TaskView, TeamSource } from "./source.ts";
import "./tasks.css";
import { STATUS, dueWords, names, saveWords, seenBy, waitingWords } from "./words.ts";

const ORDER: TaskStatus[] = ["todo", "doing", "done"], SHOWN = 20, KIND = "application/x-lios-task";

export function Tasks({ source }: { source: TeamSource }) {
  useTeam(source);
  const tasks = source.tasks(), me = source.me().id, people = source.people(), team = people.filter((p) => !p.removed).map((p) => p.id), waiting = source.waiting(), over = waiting?.kind === "removed", act = useAct(), ready = Array.isArray(tasks) && !over;
  const [mine, setMine] = useState(false), [open, setOpen] = useState<string | "new">(), [on, setOn] = useState<TaskStatus>(), [all, setAll] = useState(false), [seen, setSeen] = useState(false);
  const make = (main: boolean) => <Button main={main} onClick={() => setOpen("new")}>New task</Button>, every = Array.isArray(tasks) ? tasks : [];
  const list = every.filter((t) => !mine || t.who === me).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.title.localeCompare(b.title)), task = every.find((t) => t.id === open);
  const move = (id: string, status: TaskStatus) => { if (ready && every.find((t) => t.id === id)?.status !== status) void act.run(() => source.changeTask(id, { status })); };
  return <div className="spot"><div className="spot-parts"><section className="sheet tasks" aria-label="Tasks">
    <header className="topbar"><div className="titles"><h1>Tasks</h1><SeenLine open={seen} onOpen={() => setSeen(!seen)}>{over ? "You are no longer in the team. What you have stays readable here." : seenBy({ kind: "channel", name: "", people: team }, people, me).replace("see this", "see these")}</SeenLine></div>{ready && every.length > 0 && make(true)}</header>
    {every.length > 0 && <div className="whose"><Tabs label="Whose tasks" tabs={[{ id: "all", label: "All tasks" }, { id: "mine", label: "Mine" }]} value={mine ? "mine" : "all"} onChange={(v) => setMine(v === "mine")} /></div>}
    {(waiting || act.error) && <div className="above">{waiting && <Notice tone="warn" title={waitingWords(waiting).title}>{waitingWords(waiting).text}</Notice>}{act.error && <Notice tone="bad" title="That was not saved" actions={<Button quiet onClick={act.clear}>Close</Button>}>{act.error}</Notice>}</div>}
    {tasks === "loading" ? <div className="cols" role="status">{ORDER.map((s) => <section key={s} className="t-col"><h2>{STATUS[s]}</h2><div className="ghosts"><i /><i /><i /></div></section>)}<span className="sr">Opening your tasks</span></div>
      : !Array.isArray(tasks) ? <div className="middle"><State kind="error" title="Your tasks didn't open" says={tasks.failed}><Button onClick={() => source.reopen()}>Try again</Button></State></div>
      : !every.length ? <div className="middle"><State kind="empty" title="No tasks yet" says={over ? undefined : source.can.ai ? "Write one yourself, or ask the AI to find them in a document." : "Write the first one. The whole team sees it."}>{ready && make(true)}</State></div>
      : !list.length ? <div className="middle"><State kind="empty" title="Nothing is waiting for you"><Button onClick={() => setMine(false)}>See all tasks</Button></State></div>
      : <div className="cols">{ORDER.map((status) => {
        const same = list.filter((t) => t.status === status), here = status === "done" ? same.sort((a, b) => (b.done_at ?? "").localeCompare(a.done_at ?? "")) : same, shown = status === "done" && !all ? here.slice(0, SHOWN) : here; // finished last comes first
        return <section key={status} className={`t-col${on === status ? " over" : ""}`} aria-labelledby={`col-${status}`}
          onDragOver={(e) => { if (ready && e.dataTransfer.types.includes(KIND)) { e.preventDefault(); setOn(status); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOn(undefined); }}
          onDrop={(e) => { const id = e.dataTransfer.getData(KIND); setOn(undefined); if (id) { e.preventDefault(); move(id, status); } }}>
          <h2 id={`col-${status}`}>{STATUS[status]} <span className="mut">{here.length}</span></h2>
          <ul>{shown.map((t) => <Card key={t.id} t={t} source={source} me={me} ready={ready} onOpen={() => setOpen(t.id)} onMove={(s) => move(t.id, s)} act={act.run} />)}
            {shown.length < here.length && <li><Button quiet onClick={() => setAll(true)}>Show all {here.length}</Button></li>}{!here.length && <li className="mut none">Nothing here</li>}</ul>
        </section>;
      })}</div>}
    </section>
    {seen && <Readers ids={team} people={people} me={me} says="Tasks belong to the whole team: these people can read and change them. Whoever joins later can too." onClose={() => setSeen(false)} />}
    {open === "new" && <TaskForm source={source} ready={ready} onClose={() => setOpen(undefined)} />}
    {task && <TaskForm key={task.id} source={source} task={task} ready={ready} onClose={() => setOpen(undefined)} />}
    {open && open !== "new" && !task && <Dialog title="This task is gone" onClose={() => setOpen(undefined)}><p>Someone deleted it while you had it open.</p></Dialog>}
  </div></div>;
}

function Card({ t, source, me, ready, onOpen, onMove, act }: { t: TaskView; source: TeamSource; me: PersonId; /** it may be changed */ ready: boolean; onOpen: () => void; onMove: (s: TaskStatus) => void; act: (f: () => Promise<unknown>) => Promise<boolean> }) {
  const people = source.people(), who = t.who ? people.find((p) => p.id === t.who) : undefined, due = t.due ? dueWords(t.due, t.status === "done") : undefined, save = saveWords(t.save, people), name = t.who ? (t.who === me ? "You" : names([t.who], people)) : "Nobody yet";
  return <li className={`task ${t.status}`} draggable={ready} onDragStart={(e) => { e.dataTransfer.setData(KIND, t.id); e.dataTransfer.effectAllowed = "move"; }}>
    <Button className="open" title={t.title} onClick={onOpen}><b dir="auto">{t.title}</b></Button>
    {t.unproven && <p className="tiny warnt">{t.by === me ? "From a new computer of yours, not confirmed yet" : `From a new computer of ${names(t.by ? [t.by] : [], people)}, not confirmed yet`}</p>}
    {t.chosen?.filter((c) => c.by !== me && c.field !== "gone" && !t.others?.some((o) => o.field === c.field) && Date.now() - Date.parse(c.at) < 86_400_000).map((c) => <p key={c.field} className="tiny mut" role="status">{names([c.by], source.people())} chose {sayValue(c.field, t[c.field as "title"] ?? null, source.people(), me)}.</p>)}
    {ready && t.others?.map((o, i) => <Choice key={i} t={t} o={o} source={source} me={me} act={act} />)}
    <div className="card-foot">{who && <Face person={who} size="s" />}<bdi className="tiny mut card-who" title={name}>{name}</bdi>{due && <span className={`tiny ${due.late ? "bad" : "mut"}`}>{due.text}</span>}<span className="t-grow" />
      {ready && <More label={`Move ${t.title}`} items={ORDER.filter((s) => s !== t.status).map((s) => ({ says: `Move to ${STATUS[s]}`, go: () => onMove(s) }))} />}</div>
    {save.text && <p className={`tiny ${save.bad ? "bad" : "mut"}`}>{save.text}</p>}
  </li>;
}

/** A value in words. */
const sayValue = (field: OtherValue["field"], v: OtherValue["value"], people: Person[], me: PersonId): string => field === "status" ? STATUS[v as TaskStatus] : field === "who" ? (v ? names([v as string], people, me) : "nobody") : field === "due" ? (v ? dueWords(v as string, true).text.replace(/^due /, "") : "no date") : v ? `“${String(v).length > 80 ? `${String(v).slice(0, 80)}…` : v}”` : "nothing";
/** Two people changed one thing without seeing each other. Both are kept; whoever sees this first can choose. */
function Choice({ t, o, source, me, act }: { t: TaskView; o: OtherValue; source: TeamSource; me: PersonId; act: (f: () => Promise<unknown>) => Promise<boolean> }) {
  const people = source.people(), by = o.by === me ? "You" : names([o.by], people), settle = (value: OtherValue["value"]) => void act(() => source.settleTask(t.id, { [o.field]: value }));
  const say = (v: OtherValue["value"]) => sayValue(o.field, v, people, me), first = o.now_by === undefined || o.now_by === o.by ? "" : `${o.now_by === me ? "you" : names([o.now_by], people)} `;
  const now = o.field === "gone" ? false : o.field === "who" ? t.who ?? null : o.field === "due" ? t.due ?? null : t[o.field], what = { title: "wrote", notes: "noted", status: "put this in", who: "gave this to", due: "set the date to", gone: "" }[o.field];
  const place = (here?: boolean) => (here ? "here" : "on another computer"), alone = o.now_by === o.by; // one person, two computers: nobody disagrees
  return <div className="small t-choice" role="status"><span>{o.field === "gone" ? `${by} deleted this while it was being changed.` : alone ? `${by} ${what} ${say(o.value)}${o.by === me ? ` ${place(o.here)}` : ""}, and ${say(now)} ${o.by === me ? place(o.now_here) : "on another computer"}. Now it is ${say(now)}.` : `${by} ${what} ${say(o.value)}${first ? `, ${first}${what} ${say(now)},` : ""} at the same time. Now it is ${say(now)}.`}</span>
    <span className="t-row">{o.field === "gone" ? <><Button dense onClick={() => settle(false)}>Keep it</Button><Button dense danger onClick={() => settle(true)}>Delete it</Button></>
      : <><Button dense onClick={() => settle(now)}>Leave it</Button><Button dense onClick={() => settle(o.value)}>Use {o.field === "status" || o.field === "who" || o.field === "due" ? say(o.value) : o.by === me && !alone ? "mine" : "the other"}</Button>{o.field === "notes" && <Button dense onClick={() => settle(`${now}\n\n${o.value}`)}>Keep both</Button>}</>}</span></div>;
}

type Fields = { title: string; who: string; due: string; notes: string; status: TaskStatus };
const fields = (t?: TaskView): Fields => ({ title: t?.title ?? "", who: t?.who ?? "", due: t?.due ?? "", notes: t?.notes ?? "", status: t?.status ?? "todo" });

/** Holds only what I changed. Everything else shows what the task is now, also while someone else changes it. */
function TaskForm({ source, task, ready, onClose }: { source: TeamSource; task?: TaskView; ready: boolean; onClose: () => void }) {
  const [start] = useState(() => fields(task)), [mine, setMine] = useState<Partial<Fields>>({}), [sure, setSure] = useState(false), act = useAct(), form = useId();
  const now = fields(task), v: Fields = { ...now, ...mine }, title = v.title.trim(), me = source.me().id, everyone = source.people(), people = everyone.filter((p) => !p.removed || p.id === v.who);
  const set = (part: Partial<Fields>) => setMine({ ...mine, ...part }), dirty = (Object.keys(mine) as (keyof Fields)[]).some((k) => mine[k] !== now[k]);
  const say = (k: keyof Fields, x: string) => (k === "who" ? (x ? names([x], everyone, me) : "nobody") : k === "status" ? STATUS[x as TaskStatus] : k === "due" ? (x ? dueWords(x, true).text.replace(/^due /, "") : "no date") : x ? `“${x.length > 80 ? `${x.slice(0, 80)}…` : x}”` : "empty");
  /** Someone else changed the very thing I am changing: said here, never overwritten in silence. */
  const both = (k: keyof Fields) => task && mine[k] !== undefined && now[k] !== start[k] && mine[k] !== now[k] && <span className="t-row tiny warnt theirs" role="status"><span className="t-grow">{task.by && task.by !== me ? names([task.by], everyone) : "Someone"} changed this to {say(k, now[k])} while you were writing. Saving puts yours in its place.</span><Button dense onClick={() => { const { [k]: _, ...rest } = mine; setMine(rest); }}>Take theirs</Button></span>;
  const save = async () => {
    if (!title || act.busy) return;
    const ok = await act.run(async () => {
      if (!task) { await source.createTask({ title, ...(v.who ? { who: v.who } : {}), ...(v.due ? { due: v.due } : {}), ...(v.notes ? { notes: v.notes } : {}) }); return; }
      const diff = (k: keyof Fields) => mine[k] !== undefined && v[k] !== now[k];
      await source.changeTask(task.id, { ...(diff("title") ? { title } : {}), ...(diff("who") ? { who: v.who || null } : {}), ...(diff("due") ? { due: v.due } : {}), ...(diff("notes") ? { notes: v.notes } : {}), ...(diff("status") ? { status: v.status } : {}) });
    });
    if (ok) onClose();
  };
  const why = !ready ? "" : !title ? "Write what is to be done first." : task && !dirty ? "Nothing changed yet." : "", field = (label: string, children: ReactNode) => <div className="field"><span>{label}</span>{children}</div>;
  return <Dialog title={task ? "Task" : "New task"} onClose={onClose} dirty={dirty} foot={ready && <>{task && !sure && <Button quiet danger onClick={() => setSure(true)}>Delete</Button>}<span className="t-grow mut tiny" id={`${form}-why`}>{why}</span><Button type="submit" form={form} main disabled={!!why || act.busy} aria-describedby={`${form}-why`}>{task ? "Save" : "Add task"}</Button></>}>
    {sure && task && <Ask question={`Delete it for ${people.length === 1 ? "good" : `all ${people.length}`}?`} no="Keep it" yes="Delete" busy={act.busy} onNo={() => setSure(false)} onYes={async () => { if (await act.run(() => source.deleteTask(task.id))) onClose(); }} />}
    <form id={form} onSubmit={(e) => { e.preventDefault(); if (!why) void save(); }}><fieldset disabled={!ready}>
      <label className="field">What is to be done?<input required dir="auto" value={v.title} maxLength={300} onChange={(e) => set({ title: e.target.value })} /></label>{both("title")}
      {field("Who does it?", <Select label="Who does it?" disabled={!ready} value={v.who} onChange={(who) => set({ who })} choices={[{ id: "", label: "Nobody yet" }, ...people.map((p) => ({ id: p.id, label: p.id === me ? `${p.name} (you)` : p.name, ...(people.some((x) => x.id !== p.id && x.name === p.name) && p.about ? { detail: p.about } : {}) }))]} />)}{both("who")}
      <label className="field">When is it due?<input type="date" value={v.due} onChange={(e) => set({ due: e.target.value })} /></label>{both("due")}
      {task && <>{field("Where is it?", <Select label="Where is it?" disabled={!ready} value={v.status} onChange={(x) => set({ status: x as TaskStatus })} choices={ORDER.map((id) => ({ id, label: STATUS[id] }))} />)}{both("status")}</>}
      <label className="field">Notes<textarea dir="auto" value={v.notes} onChange={(e) => set({ notes: e.target.value })} /></label>{both("notes")}</fieldset></form>
    {task?.from && <p className="mut">From {task.from.label}</p>}
    {act.error && <Notice tone="bad" title="That was not saved">{act.error}</Notice>}
  </Dialog>;
}
