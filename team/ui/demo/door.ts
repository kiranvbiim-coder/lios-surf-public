// Made-up people coming in and going, and a computer that is in no team yet: only for looking at the screens and for tests.
import type { ComputerView, DoorView, LeaveView, PeopleSource, StartSource, StartView } from "../source.ts";
import { demo, type Scene } from "./source.ts";

export const STEPS = ["choose", "asking", "unreachable", "answer", "answer_over", "same_wifi", "numbers", "entering", "failed"] as const;
export type DoorScene = Scene | "member" | "alike" | "twins" | "crowded";
const CLAIM = { id: "c1", by: ["a", "r"], owner: "k", next: "p", since: "2026-12-20T09:00:00Z", earliest: "2027-01-03T09:00:00Z" };

/** `claim`: someone asks for a new owner; "stop": this person is the owner. */
export function demoDoor(scene: DoorScene = "normal", claim?: "stop" | "see"): PeopleSource {
  const team = demo(scene === "member" || scene === "alike" || scene === "twins" || scene === "crowded" ? "normal" : scene), alone = scene === "empty", cbs = new Set<() => void>(), changed = () => { for (const f of [...cbs]) f(); };
  let leaving: LeaveView = scene === "offline" || scene === "member" ? { state: "possible" } : scene === "out" ? { state: "out" } : { state: "not_yet", why: "You own this team. Hand it over first, under People, at the name of whoever is to own it.", here: ["Your team goes on without you, but nobody can invite or take out people any more.", "New things then get no common order any more."] };
  let claims = claim ? [{ ...CLAIM, can_stop: claim === "stop" }] : [];
  let computers: Record<string, ComputerView[]> = {
    k: [{ id: "k1", this_one: true, main: true, here: true, confirmed: true }], p: [{ id: "p1", here: true, confirmed: true, can_remove: true }, { id: "p2", here: false, confirmed: false, can_confirm: true, can_remove: true }],
    r: [{ id: "r1", here: true, confirmed: true, can_remove: true }], a: [{ id: "a1", here: false, confirmed: true, can_remove: true, let_in: [{ id: "p2", person: "p", confirmed: false }] }], d: [{ id: "d1", here: false, confirmed: true, can_remove: true }],
  };
  let door: DoorView = { company: "Nair Furniture", role: scene === "member" ? "member" : "owner", roles: { k: "owner", a: "admin" }, invited: alone ? [] : [{ id: "i1", name: "Meera", asking: 0 }, { id: "i2", name: "Joseph", asking: 1 }], asking: alone ? [] : [{ id: "x1", name: "Joseph", invited_as: "Joseph", ready: false }] };
  if (scene === "alike" || scene === "twins") door = { ...door, invited: [{ id: "i2", name: "Ravi", asking: 2 }], asking: [{ id: "x1", name: scene === "alike" ? "R\u0430vi" : "Ravi", invited_as: "Ravi", ready: false }, { id: "x2", name: "Ravi K", invited_as: "Ravi", ready: false }] }; // the first with a letter from another alphabet
  if (scene === "crowded") door = { ...door, invited: [{ id: "i1", name: "Meera", asking: 16, crowded: true }], asking: Array.from({ length: 16 }, (_, i) => ({ id: `x${i}`, name: "Meera", invited_as: "Meera", ready: false, ...(i ? {} : { answered: true as const }) })) };
  const words = (name: string) => `Hello ${name}, join us in LiOS.\nOpen LiOS, choose "I have an invitation" and paste this whole message:\n\nMADE-UP-INVITATION-${name.toUpperCase()}`;
  const without = (id: string) => { door = { ...door, asking: door.asking.filter((a) => a.id !== id) }; changed(); };
  return {
    ...team, subscribe: (f) => { cbs.add(f); const off = team.subscribe(f); return () => { cbs.delete(f); off(); }; },
    computers: () => computers, leaving: () => leaving,
    waiting: () => (leaving.state === "out" && scene !== "out" ? { kind: "removed", left: true } : team.waiting()),
    async leaveTeam() { leaving = { state: scene === "offline" ? "waits" : "out" }; changed(); }, async stayInTeam() { leaving = { state: "possible" }; changed(); }, async deleteHere() { throw new Error("This is the demo: nothing is deleted."); },
    async confirmComputer(id) { computers = Object.fromEntries(Object.entries(computers).map(([p, l]) => [p, l.map((c) => (c.id === id ? { ...c, confirmed: true, can_confirm: undefined } : c))])) as typeof computers; changed(); },
    async nameMain(id) { computers = Object.fromEntries(Object.entries(computers).map(([p, l]) => [p, l.map(({ main: _, ...c }) => (c.id === id ? { ...c, main: true as const, can_main: undefined } : c))])) as typeof computers; changed(); },
    async removeComputer(id, also) { computers = Object.fromEntries(Object.entries(computers).map(([p, l]) => [p, l.filter((c) => c.id !== id && !also.includes(c.id))])); changed(); },
    claims: () => claims, async stopClaim() { claims = []; changed(); },
    door: () => (scene === "loading" ? "loading" : door),
    async invite(name) { door = { ...door, invited: [...door.invited, { id: `i${door.invited.length + 1}`, name, asking: 0 }] }; changed(); return words(name); },
    async invitation(id) { return words(door.invited.find((i) => i.id === id)?.name ?? ""); },
    async wayBack() { return "Priya sends you the way back into \"Nair Furniture\" in LiOS.\n\nlios-team1.eyJ0ZWFtIjoi"; },
    async cancelInvite(id) { door = { ...door, invited: door.invited.filter((i) => i.id !== id) }; changed(); },
    async look(id) { setTimeout(() => { door = { ...door, asking: door.asking.map((a) => (a.id === id ? { ...a, ready: true } : a)) }; changed(); }, 400); },
    async letIn(id, numbers) { if (numbers.replace(/\D/g, "") !== "123456789012") throw new Error("These are not the same numbers. Ask for them again."); without(id); },
    async takeAnswer(text) { if (!/made-up-answer/i.test(text)) throw new Error("This answer is for another invitation."); door = { ...door, calling: [{ name: "Meera" }] }; changed(); },
    async refuse(id) { without(id); }, async setRole(person, role) { door = { ...door, roles: { ...door.roles, [person]: role } }; changed(); }, async removePerson() { throw new Error("This is the demo: nobody is taken out."); },
  };
}
export function demoStart(step: (typeof STEPS)[number]): { source: StartSource; view: StartView } {
  const company = "Nair Furniture", view: StartView = step === "choose" ? { step } : step === "numbers" ? { step, company, numbers: "1234 5678 9012" } : step === "same_wifi" ? { step, company, why: "This computer's internet connection doesn't allow a direct call. Come in once in the same Wi-Fi." } : step === "answer" || step === "answer_over" ? { step: "answer", company, ...(step === "answer_over" ? { over: true as const } : {}), from: "Quinn", text: "Hello Quinn, this is my answer. Paste the whole message in LiOS under People, Invited:\n\nMADE-UP-ANSWER-MEERA" } : step === "failed" ? { step, company, why: "The numbers were not the same. Ask for a new invitation." } : { step, company };
  return { view, source: { start: () => view, async create() { throw new Error("This is the demo: no company is made."); }, async join() { throw new Error("This is the demo: nobody can be reached."); }, async newAnswer() { throw new Error("This is the demo: no answer is made."); }, async stopJoin() {} } };
}
