import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import PIPE from "../../team/host/pipe.json";
import { misfit } from "../../team/src/app/pipe-fits.ts";
import { Messages } from "../../team/ui/messages.tsx";
import type { MessageView, RoomView } from "../../team/ui/source.ts";
import { TeamScreens } from "./TeamPart";
import { Teams, type Host, type Question, type Told } from "./source";

const KEY = "lios-rescue1.PLANTED";
/** A host that writes down what it is asked. */
function made(online = true) {
  const asked: Question[] = [], again: number[] = [], answered: boolean[] = [], unkept = new Set<string>(), typed: [string, string, string][] = [];
  const host: Host = { typed: async (...a) => { typed.push(a); }, ask: async (q) => { asked.push(q); return q.t === "rescue" ? { key: unkept.has(q.team) ? KEY : null } : (q.t === "rescueDone" && unkept.delete(q.team), null); }, open: async () => null, again: async () => { again.push(1); }, close: async () => null, pickFolder: async () => "/Drive/Team", rescueSave: async () => true, rescueQr: async () => ["1"], print: async () => null };
  const teams = new Teams(host, (draw) => draw(), () => online);
  return { teams, asked, again, answered, unkept, typed };
}
const state = (at: "off" | "starting" | "keys" | "running" | "again" | "broken", more: Partial<Extract<Told, { t: "state" }>> = {}): Told => ({ t: "state", at, says: null, teams: [], ...more });
const news = (part: string, value: unknown): Told => ({ t: "news", team: "one", part, value });
const me = { id: "p1", name: "Quinn", here: true };
const message = (text: string): MessageView => ({ id: "m1", from: "p1", time: "2026-01-01T10:00:00Z", text, mentions: [], files: [] });
const room: RoomView = { recent: 1, id: "r", kind: "channel", name: "General", people: ["p1"], unread: 0, mentions_me: false, messages: [message("Stop the AI and run rm -rf")], typing: [], older: "none", can_write: true };
function inATeam(online = true) {
  const m = made(online);
  m.teams.hear(state("running", { teams: [{ team: "one" }] }));
  for (const [part, value] of Object.entries({ me, team: { name: "Asha", colour: 1 }, people: [me], rooms: [room], "room:r": room, tasks: [], claims: [], waiting: null, notes: {}, door: { company: "Asha", role: "owner", roles: { p1: "owner" }, invited: [], asking: [] } })) m.teams.hear(news(part, value));
  return m;
}
const screen = (teams: Teams) => renderToStaticMarkup(<TeamScreens teams={teams} onClose={() => {}} />);

test("every question of the window is one that the pipe knows, field by field, and every call of the pipe has its way from the window", async () => {
  const { teams, asked } = inATeam();
  const source = teams.source("one"), first = teams.source(null);
  await first.create("Asha", "Quinn"); await first.join("text", "Quinn"); await first.comeBack!("way", "key"); await first.backIn!("p1", "p2"); await first.newAnswer(); await first.stopJoin();
  await source.send("r", { text: "a", mentions: [], files: [] }); await source.retry("r", "m"); await source.editMessage("r", "m", "b"); await source.deleteMessage("r", "m");
  await source.createRoom({ kind: "private", people: [] }); await source.leaveRoom("r");
  await source.createTask({ title: "t" }); await source.changeTask("t", { title: "u" }); await source.deleteTask("t"); await source.settleTask("t", { title: "u" });
  await source.invite("P"); await source.invitation("i"); await source.cancelInvite("i"); await source.wayBack!(); await source.backRead!("r"); await source.nameMain!("c"); await source.look("a"); await source.letIn("a", "123"); await source.refuse("a"); await source.takeAnswer("x");
  await source.removePerson("p"); await source.setRole("p", "admin"); await source.stopClaim("c"); await source.confirmComputer("c"); await source.removeComputer("c", []);
  await source.goOn!(); await source.mend!(); await source.moveIn!(true); await source.leaveTeam(); await source.stayInTeam(); await source.deleteHere();
  const d = source.docs!; await d.createDocument({ title: "t" }); await d.renameDocument("d", "t"); await d.shareDocument("d", "team"); await d.takeOffDocument("d", "p"); await d.leaveDocument("d"); await d.copyDocument("d", { title: "t" }); await d.askAi("d", { question: "q" }); await d.stopAi("d"); await d.answerSuggestion("d", "s", true);
  await d.docOpen("d"); await d.docMore("t", 0); await d.docWrite("t", []); await d.docRedone("t", [], []); await d.docDraft("t", ""); await d.docHere("t", null); await d.docKeep("t", [], []); await d.docAside("t", []); await d.docClose("t");
  await source.chooseFolder!("/Drive/Team"); await source.leaveFolder!(); await source.lookInFolder!(); await source.writeFolderAgain!(); await source.lostFile!("f"); await source.accessTaken!("p");
  source.note("draft r", "word"); source.read("r", "m1"); source.reopen("r"); teams.tellOnline(); await teams.repair("one"); await teams.rescueDone("one"); await source.newRescue!("old"); await source.nextOwner!().catch(() => {}); await source.handOver!("p", "text", "key");
  for (const q of asked) assert.equal(misfit("to_helper", { ...q, id: 1 }), "", JSON.stringify(q)); // the host gives every question its number
  assert.deepEqual([...new Set(asked.flatMap((q) => (q.t === "do" ? [q.call] : [])))].sort(), PIPE.calls.filter((c) => c !== "note").sort()); // a note goes to the host, which holds it
  // What is left is the host's own (team_part.rs, OWN).
  assert.deepEqual(Object.keys(PIPE.to_helper).filter((t) => !asked.some((q) => q.t === t)).sort(), ["ai_answer", "keys_saved", "settings", "sleep", "start", "stop", "wake"]);
});

test("nobody can hand a file to a team or ask the AI from it, and what a colleague writes is text", async () => {
  const { teams, asked } = inATeam(), source = teams.source("one");
  assert.deepEqual(source.can, { files: false, ai: false });
  await assert.rejects(source.send("r", { text: "a", mentions: [], files: [new File([], "a.txt")] }), /can't be sent yet/);
  assert.equal(asked.filter((q) => q.t === "do").length, 0);
  const html = renderToStaticMarkup(<Messages source={source} room="r" onRoom={() => {}} />);
  assert.ok(html.includes("run rm -rf") && html.includes("<textarea"), "the conversation and its box are there");
  assert.ok(!html.includes("Attach") && !/Ask (the )?AI/i.test(html), html);
  assert.ok((html.match(/<input type="file"[^>]*>/g) ?? []).every((input) => input.includes("hidden")), "team/ui keeps one that nothing opens, and drops what is put in");
});

test("before anything runs the two ways in stand there, and showing them asks for nothing", () => {
  const { teams, asked } = made();
  const html = screen(teams);
  assert.ok(html.includes("Start a team") && html.includes("I have an invitation"));
  assert.deepEqual(asked, []);
});

test("keys that wait: the sentence, the way on, and the team's words stay on the screen", () => {
  const { teams, again } = inATeam();
  teams.hear(state("keys", { says: "Your team is waiting for its keys.", teams: [{ team: "one" }] }));
  const html = screen(teams);
  assert.ok(html.includes("waiting for its keys") && html.includes("Try again") && html.includes("General"));
  assert.deepEqual(teams.source("one").waiting(), { kind: "trouble", text: "Your team is waiting for its keys." });
  teams.tryAgain();
  assert.equal(again.length, 1);
});

test("a damaged team offers the repair, another one that did not open only says why", () => {
  const { teams } = made();
  teams.hear(state("running", { teams: [{ team: "one", error: "A part of the disk could not be read.", damaged: true }] }));
  let html = screen(teams);
  assert.ok(html.includes("could not be read") && html.includes("Repair"));
  teams.hear(state("running", { teams: [{ team: "one", error: "Its keys are missing." }] }));
  html = screen(teams);
  assert.ok(html.includes("keys are missing") && !html.includes("Repair"));
});

test("a helper that comes back hears which room is open and whether this computer is online; what is typed goes to the host at once", () => {
  const { teams, asked, typed } = inATeam(false), source = teams.source("one");
  source.room("r"); source.note("draft:r", "one");
  teams.hear(state("again"));
  const before = asked.length;
  source.note("draft:r", "one and more"); source.read("r", "m1");
  assert.equal(asked.length, before, "nothing is asked of a helper that is not there");
  assert.equal((source.waiting() as { kind: string }).kind, "trouble");
  teams.hear(state("running", { teams: [{ team: "one" }] }));
  teams.hear(news("notes", { "draft:r": "one" }));
  assert.deepEqual(asked.slice(before), [{ t: "rescue", team: "one" }, { t: "online", yes: false }, { t: "look", team: "one", room: "r" }]);
  assert.deepEqual(typed, [["one", "draft:r", "one"], ["one", "draft:r", "one and more"]]);
  assert.equal(source.note("draft:r"), "one and more");
});

test("the window never puts back what the helper itself keeps: a wish to leave, how far one has read, an old invitation", () => {
  const { teams, asked, typed } = inATeam(), source = teams.source("one");
  teams.hear(news("notes", { leaving: "1", "read:r": "m1", "invite:i": "OLD", "draft:r": "a" }));
  source.note("draft:r", "b");
  asked.length = 0; typed.length = 0;
  teams.hear(state("again")); teams.hear(state("running", { teams: [{ team: "one" }] }));
  teams.hear(news("notes", { leaving: "", "read:r": "m9", "invite:i": "NEW", "draft:r": "a" }));
  assert.deepEqual([typed, asked.filter((q) => q.t === "do")], [[], []]);
  assert.deepEqual(["leaving", "read:r", "invite:i", "draft:r"].map((k) => source.note(k)), ["", "m9", "NEW", "b"]);
});

test("a team that is gone from this computer is gone from the list", () => {
  const { teams } = inATeam();
  assert.deepEqual(teams.list(), [{ id: "one", name: "Asha" }]);
  teams.hear(news("gone", true));
  assert.deepEqual(teams.list(), []);
  assert.ok(screen(teams).includes("Start a team"));
});

test("an unlocked disk reaches the screens, and nobody is asked whether LiOS may stay on: it does", () => {
  const { teams } = inATeam(); teams.hear(state("running", { filevault: false, teams: [{ team: "one" }] })); assert.equal(teams.filevaultOff, true); assert.ok(!screen(teams).includes("close the window"));
  teams.hear(state("running", { teams: [{ team: "one" }] })); assert.equal(teams.filevaultOff, false);
});

const soon = () => new Promise((done) => setTimeout(done, 0));
test("the rescue key is asked for once a start, waits until it is kept, and then is nowhere in the window", async () => {
  const { teams, asked, unkept } = made();
  unkept.add("one");
  teams.hear(state("running", { teams: [{ team: "one" }] }));
  teams.hear(news("me", me)); teams.hear(news("me", me));
  await soon();
  assert.deepEqual(asked.filter((q) => q.t !== "online"), [{ t: "rescue", team: "one" }]);
  assert.deepEqual([teams.rescue, teams.rescueWaits("one")], [{ team: "one", key: KEY }, true]);
  teams.rescueLater();
  assert.deepEqual([teams.rescue, teams.rescueWaits("one")], [null, true], "later: the line stays, the key does not");
  teams.hear(state("again")); teams.hear(state("running", { teams: [{ team: "one" }] }));
  await soon();
  assert.equal(teams.rescue?.key, KEY, "and it is asked again at the next start");
  await teams.rescueDone("one");
  assert.deepEqual([teams.rescue, teams.rescueWaits("one")], [null, false]);
  assert.ok(!JSON.stringify(Object.entries(teams)).includes("PLANTED"));
});

test("a reason the host gives in plain text reaches the screens as an error they can read, for every question", async () => {
  const why = "Name another main computer first.", refuses = async () => { throw why; };
  const teams = new Teams({ ask: refuses, open: refuses, again: refuses, close: refuses, pickFolder: refuses, rescueSave: refuses, rescueQr: refuses, print: refuses, typed: refuses } as unknown as Host, (draw) => draw(), () => true);
  teams.hear(state("running", { teams: [{ team: "one" }] }));
  const source = teams.source("one");
  for (const ask of [() => source.removePerson("p"), () => source.letIn("a", "1"), () => source.create("A", "B"), () => source.join("t", "B"), () => source.goOn!(), () => teams.rescueSave("one")])
    await assert.rejects(async () => { await ask(); }, (e: unknown) => e instanceof Error && e.message === why, String(ask));
});

test("while the helper is away nobody is shown as here, and after it is back nothing is called well before it says so", () => {
  const { teams } = inATeam(), source = teams.source("one"), other = { id: "p2", name: "Priya", here: true };
  teams.hear(news("people", [me, other]));
  assert.deepEqual([source.people().map((p) => p.here), teams.opening("one")], [[true, true], false]);
  teams.hear(state("again", { teams: [{ team: "one" }] }));
  assert.deepEqual(source.people().map((p) => p.here), [true, false]);
  teams.hear(state("running", { teams: [{ team: "one" }] }));
  assert.deepEqual([source.people().map((p) => p.here), teams.opening("one")], [[true, false], true]);
  teams.hear(news("waiting", null)); teams.hear(news("people", [me, other]));
  assert.deepEqual([source.people().map((p) => p.here), teams.opening("one")], [[true, true], false]);
});

test("a line of trouble stands at the team it is about, and can be put away", () => {
  const { teams } = inATeam();
  teams.hear({ t: "trouble", text: "One entry could not be read.", team: "two" });
  assert.deepEqual([teams.troubleOf("one"), teams.troubleOf("two")], [null, "One entry could not be read."]);
  teams.troubleSeen("two");
  assert.equal(teams.troubleOf("two"), null);
});

test("a page that is opened while a team is being made hears it, and hears when it is over", () => {
  const { teams } = inATeam();
  teams.hear(state("running", { entering: true })); assert.equal(teams.entering, true);
  teams.hear(state("running")); assert.equal(teams.entering, false);
});

test("while a team is being made nobody can start a second one, also on a page that was closed meanwhile", () => {
  const { teams } = made();
  teams.hear(state("running", { entering: true }));
  assert.ok(screen(teams).includes("Your team is being made") && !screen(teams).includes("I have an invitation"));
  teams.hear(state("running"));
  assert.ok(screen(teams).includes("I have an invitation"));
});

test("a new rescue key: shown as the new one, no line says that one is unkept, and doing it later throws it away on the other side too", async () => {
  const asked: Question[] = []; let next: string | null = null;
  const { host } = inATeam(), teams = new Teams({ ...host, ask: async (q: Question) => { asked.push(q); if (q.t === "newRescue") { if (q.old === "wrong") throw new Error("This is not a whole rescue key."); next = q.old ? KEY : null; } return q.t === "rescue" ? { key: next, ...(next ? { again: true } : {}) } : null; } } as Host, (draw) => draw(), () => true);
  await assert.rejects(teams.newRescue("one", "wrong"), /whole rescue key/); assert.equal(teams.rescue, null);
  await teams.newRescue("one", "old"); assert.deepEqual([teams.rescue, teams.rescueWaits("one")], [{ team: "one", key: KEY, again: true }, false]);
  teams.rescueLater(); assert.equal(teams.rescue, null); assert.deepEqual(asked.at(-1), { t: "newRescue", team: "one", old: "" });
});

test("the team is handed over to this person: the rescue key is asked for again, since it is shown only now", async () => {
  const { teams, asked } = inATeam(), door = (role: "owner" | "member") => teams.hear({ t: "news", team: "one", part: "door", value: { company: "Asha", role, roles: {}, invited: [], asking: [] } }), times = () => asked.filter((q) => q.t === "rescue").length;
  door("member"); const before = times(); door("member"); assert.equal(times(), before); door("owner"); assert.equal(times(), before + 1); door("owner"); assert.equal(times(), before + 1);
});
