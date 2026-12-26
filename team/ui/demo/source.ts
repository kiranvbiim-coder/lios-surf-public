// Made-up company for looking at the screens and for tests. Nothing leaves this page. Scenes = the states Quinn approved.
import type { MessageView, Person, PersonId, RoomView, SaveState, TaskView, TeamSource, Waiting } from "../source.ts";

export type Scene = "normal" | "empty" | "loading" | "offline" | "main_off" | "failure" | "disk_full" | "long" | "many" | "broken" | "out";
const EVERYONE: SaveState = { at: "everyone" };

export function demo(scene: Scene = "normal", now = new Date()): TeamSource & { arrive(room: string, from: PersonId, text: string): void; set(waiting: Waiting): void; other(id: string, by: PersonId, change: Partial<TaskView>): void; add(p: Person): void } {
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString(), inDays = (n: number) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const alone = scene === "empty", away = scene === "offline";
  const people: Person[] = [{ id: "k", name: "Quinn", here: true }, ...(alone ? [] : [{ id: "p", name: "Priya Nair", here: !away }, { id: "r", name: "Ravi", here: !away }, { id: "a", name: "Asha Rao", here: false }, { id: "d", name: "देविका", here: false }])];
  let n = 0, waiting: Waiting = scene === "offline" ? { kind: "offline" } : scene === "main_off" ? { kind: "main_off", name: "Asha's office computer", since: ago(130), waiting: 3 } : scene === "out" ? { kind: "removed", by: "Asha Rao" } : null;
  const mySave: SaveState = scene === "offline" ? { at: "here" } : scene === "main_off" ? { at: "with", people: ["r", "p"] } : EVERYONE;
  const msg = (from: PersonId, min: number, text: string, more: Partial<MessageView> = {}): MessageView => ({ id: `m${++n}`, from, time: ago(min), text, mentions: people.filter((p) => text.includes(`@${p.name}`)).map((p) => p.id), files: [], ...(from === "k" && !more.ai_for ? { mine: { save: EVERYONE } } : {}), ...more });
  const room = (id: string, kind: RoomView["kind"], name: string, who: PersonId[], messages: MessageView[], more: Partial<RoomView> = {}): RoomView => ({ recent: messages.length, id, kind, name, people: who, messages, unread: 0, mentions_me: false, typing: [], older: "none", can_write: true, ...more });
  const ids = people.map((p) => p.id), long = scene === "long" ? Array.from({ length: 2000 }, (_, i) => msg(["k", "p", "r"][i % 3]!, 4000 - i, `Line ${i + 1}: the shelves in the back room are ${i % 90} cm deep.`)) : [];
  const shop = room("shop", "channel", "Shop opening", ids, [...long,
    msg("p", 1500, "The printer sends the invitations on Friday. Proof is at https://example.com/proof."),
    msg("r", 64, "Keys are with the guard. The electrician comes at 11.", { files: [{ id: "f1", name: "wiring-plan.pdf", bytes: 1_240_000, state: { at: "ready" } }] }),
    msg("r", 63, "He needs someone who can open the back room."),
    msg("k", 58, "I'll be there at 10:45."),
    msg("k", 40, "Here is what Risks says about deliveries: shelves on 3 February, lamps on 6 February.", { ai_for: "k" }),
    msg("d", 21, "मैं भी आ रही हूँ, चाबी मत भूलना।"),
    msg("p", 6, "@Quinn can you bring the paint card? @Ravi already has the brushes.")], { first_unread: undefined, unread: 0, typing: away ? [] : ["r"], older: scene === "long" ? "more" : "none" });
  shop.first_unread = shop.messages.at(-1)!.id;
  if (scene === "offline" || scene === "main_off") shop.messages.push(msg("k", 2, "Yes, it is in my bag.", { mine: { save: mySave } }), msg("k", 1, "", { files: [{ id: "f2", name: "front.jpg", bytes: 8_100_000, state: scene === "offline" ? { at: "waiting" } : { at: "sending", done: 3_000_000 } }], mine: { save: mySave } }));
  if (scene === "failure") shop.messages.push(msg("k", 2, "The whole folder", { files: [{ id: "f3", name: "plan-photos.zip", bytes: 3_200_000_000, state: { at: "failed", why: "it is larger than 2 GB. Put it in the shared folder and send a link.", retry: false } }] }), msg("k", 1, "And the price list", { mine: { save: { at: "here" }, failed: { why: "this computer went to sleep while it was sending.", retry: true } } }));
  const priya = room("priya", "private", "Priya Nair", ["k", "p"], [msg("p", 95, "Can we talk about Meera's pay before Friday?"), msg("k", 93, "Yes. Call me after four."), ...(scene === "failure" ? [msg("p", 9, "", { unreadable: { ask: ["p"] } })] : [msg("p", 9, "Four is good.")])], { unread: 1 });
  const everyone = room("all", "channel", "Everyone", ids, alone ? [] : [msg("a", 3000, "Welcome, all of you.")]);
  const rooms = new Map((alone ? [everyone] : [everyone, shop, priya, room("asha", "private", "Asha Rao", ["k", "a"], []), room("three", "private", "Priya Nair, Ravi", ["k", "p", "r"], [msg("r", 700, "The guard wants the list of names by Monday.")]), room("group", "private", "Shop money", ["k", "p", "a"], [msg("a", 2000, "The bank wants to see the plan.")], { grows: true })]).map((r) => [r.id, r]));
  if (scene === "many") { // 200 people, 64 conversations, long names, something new far down
    for (let i = 0; i < 195; i++) people.push({ id: `x${i}`, name: i === 0 ? "Anna-Katharina von Donaudampfschifffahrtsgesellschaft und Söhne" : `Person ${i}`, here: i % 3 === 0 });
    const everybody = people.map((p) => p.id); for (const r of rooms.values()) if (r.kind === "channel") r.people = everybody;
    shop.messages.push(msg("x0", 1, "A long name must not push the time away."));
    for (let i = 1; i < 60; i++) rooms.set(`n${i}`, { ...room(`n${i}`, "channel", i === 1 ? "Everything about the opening of the new shop in the old town" : `Project ${i}`, everybody, [msg("p", 50 + i, "Hello")]), unread: i > 50 ? 1 : 0 });
  }
  const task = (title: string, status: TaskView["status"], who?: PersonId, due?: number, more: Partial<TaskView> = {}): TaskView => ({ id: `t${++n}`, title, status, ...(who ? { who } : {}), ...(due === undefined ? {} : { due: inDays(due) }), notes: "", save: EVERYONE, ...more });
  let tasks: TaskView[] = alone ? [] : [task("Book the electrician", "todo", "r", 0), task("Print invitations", "todo", "p", 3), task("Order lamps", "todo", undefined, -2, { from: { label: "Launch plan, Risks" } }), task("Confirm the date with the guard", "doing", "k", 1, { save: mySave }), task("Sign the rent papers", "done", "a", -6, { done_at: ago(8000) }), ...(scene === "failure" ? [task("Paint the front", "done", "r", undefined, { done_at: ago(3), others: [{ field: "status", value: "doing", by: "k" }] }), task("Rent a ladder", "todo", "a", 5, { notes: "ask Mehta", others: [{ field: "notes", value: "the guard has one", by: "p" }] }), task("Return the old sign", "todo", "r", undefined, { others: [{ field: "gone", value: true, by: "p" }] })] : [])];

  const cbs = new Set<() => void>(), notes = new Map<string, string>(), later = typeof requestAnimationFrame === "function" ? (f: () => void) => requestAnimationFrame(f) : (f: () => void) => setTimeout(f, 0); let due = false;
  const changed = () => { if (due) return; due = true; later(() => { due = false; for (const f of [...cbs]) f(); }); };
  const disk = () => { if (scene === "disk_full") throw new Error("This computer's disk is full. Free up some space and send again."); };
  const edit = (id: string, f: (r: RoomView) => RoomView) => { const r = rooms.get(id); if (!r) throw new Error("This conversation is no longer here."); rooms.set(id, f(r)); changed(); };
  const change = (roomId: string, id: string, f: (m: MessageView) => MessageView) => edit(roomId, (r) => ({ ...r, messages: r.messages.map((m) => (m.id === id ? f(m) : m)) }));
  const eachFile = (id: string, f: (x: MessageView) => MessageView) => { for (const r of rooms.values()) for (const m of r.messages) if (m.files.some((x) => x.id === id)) change(r.id, m.id, f); };
  return {
    team: () => ({ name: "Nair Furniture", colour: 1 }), reopen: () => changed(),
    can: { files: true, ai: true }, me: () => people[0]!, people: () => people, waiting: () => waiting,
    rooms: () => (scene === "loading" ? "loading" : scene === "broken" ? { failed: "The file on this computer could not be read." } : [...rooms.values()].map((r) => ({ ...r, not_sent: r.messages.filter((m) => m.mine?.failed || m.files.some((f) => f.state.at === "failed")).length }))),
    room: (id) => (scene === "loading" ? "loading" : scene === "broken" ? { failed: "The file on this computer could not be read." } : rooms.get(id) ?? { failed: "It may have been left on this computer." }),
    tasks: () => (scene === "loading" ? "loading" : scene === "broken" ? { failed: "The file on this computer could not be read." } : tasks),
    subscribe: (f) => { cbs.add(f); return () => cbs.delete(f); },
    async send(id, m) { disk(); edit(id, (r) => { const to = r.messages.find((x) => x.id === m.reply_to); return { ...r, messages: [...r.messages, { id: `m${++n}`, from: "k", time: new Date().toISOString(), text: m.text, mentions: m.mentions, files: m.files.map((f) => ({ id: `f${++n}`, name: f.name, bytes: f.size, state: waiting ? { at: "waiting" as const } : { at: "ready" as const } })), ...(to ? { reply_to: { id: to.id, from: to.from, text: to.text } } : {}), mine: { save: mySave } }] }; }); },
    async retry(id, m) { change(id, m, (x) => ({ ...x, mine: { save: mySave } })); },
    async editMessage(id, m, text) { disk(); change(id, m, (x) => ({ ...x, text, edited: true })); },
    async deleteMessage(id, m) { change(id, m, (x) => ({ ...x, deleted: true, text: "", files: [] })); },
    read(id) { const r = rooms.get(id); if (r?.unread) edit(id, (x) => ({ ...x, unread: 0, mentions_me: false })); },
    typing() {}, note: (key, value) => { if (value !== undefined) notes.set(key, value); return notes.get(key) ?? ""; },
    async older(id) { edit(id, (r) => ({ ...r, older: "none", messages: [...Array.from({ length: 30 }, (_, i) => msg("p", 9000 - i, `Older line ${i + 1}`)), ...r.messages] })); },
    async openFile() { throw new Error("This is the demo: there is no real file behind it."); },
    async cancelFile(id) { eachFile(id, (m) => ({ ...m, files: m.files.filter((f) => f.id !== id), ...(m.text || m.files.length > 1 ? {} : { deleted: true }) })); },
    async createRoom(r) { disk(); const old = r.kind === "private" && [...rooms.values()].find((x) => x.kind === "private" && x.people.length === r.people.length && r.people.every((p) => x.people.includes(p))); if (old) return old.id; const id = `c${++n}`; rooms.set(id, room(id, r.kind, r.name ?? r.people.filter((p) => p !== "k").map((p) => people.find((x) => x.id === p)!.name).join(", "), r.people, [])); changed(); return id; },
    async leaveRoom(id) { edit(id, (r) => ({ ...r, left: "by me", can_write: false, unread: 0 })); },
    async createTask(t) { disk(); const id = `t${++n}`; tasks = [...tasks, { id, status: "todo", notes: "", save: mySave, ...t }]; changed(); return id; },
    async changeTask(id, c) { disk(); if (!tasks.some((t) => t.id === id)) throw new Error("Someone deleted this task."); tasks = tasks.map((t) => { if (t.id !== id) return t; const { who, due, ...rest } = c, next: TaskView = { ...t, ...rest, by: "k", save: mySave }; if (c.status === "done" && t.status !== "done") next.done_at = new Date().toISOString(); if (who !== undefined) { if (who) next.who = who; else delete next.who; } if (due !== undefined) { if (due) next.due = due; else delete next.due; } return next; }); changed(); },
    async deleteTask(id) { tasks = tasks.filter((t) => t.id !== id); changed(); },
    async settleTask(id, set) { if (set.gone) { tasks = tasks.filter((t) => t.id !== id); changed(); return; } tasks = tasks.map((t) => { if (t.id !== id) return t; const others = t.others?.filter((o) => !(o.field in set)), next = { ...t, ...(set.gone === false ? {} : set) } as TaskView; if (others?.length) next.others = others; else delete next.others; return next; }); changed(); },
    arrive(id, from, text) { edit(id, (r) => ({ ...r, unread: r.unread + 1, messages: [...r.messages, { ...msg(from, 0, text), time: new Date().toISOString() }] })); },
    other(id, by, c) { tasks = tasks.map((t) => (t.id === id ? { ...t, ...c, by } : t)); changed(); }, // someone else's change arrives
    add(p) { people.push(p); for (const [id, r] of rooms) if (r.kind === "channel") rooms.set(id, { ...r, people: [...r.people, p.id] }); changed(); },
    set(w) { waiting = w; changed(); },
  };
}
