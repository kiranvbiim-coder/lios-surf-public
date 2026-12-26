// A computer that is in no team yet: makes a company, or asks to be let in with an invitation until someone has compared the numbers (CONTRACT 5.3).
import type { Connection, Message, TeamId, Transport } from "../contract.ts";
import { canonical, parseStrict } from "../codec.ts";
import { invitationText, Joining, placeText, readInvitation, readPlace, type Invitation, type TeamPlace } from "../core/join.ts";
import { newIdentity, type Identity } from "../core/records.ts";
import { readRescue } from "./keys.ts";
import { ANSWER_LASTS, answerMessage, codeIn, CROWDED, mayCall, NO_DIRECT_CALL, NO_DIRECT_CALL_THERE, NO_WAY_MS } from "./answer.ts";
import { addressesOf } from "./lines.ts";
import { ADDRESS_SERVER, isPublic, Kept } from "./where.ts";
import type { StartView } from "../../ui/source.ts";

const ASKS = " To find each other, both computers ask a small LiOS server which address they come from. It sees that address and the number of the computer, nothing else, and keeps nothing.";
/** The message a person sends. Everything around the last line is for reading; whatever is pasted back, only that part counts. */
export const invitationMessage = (i: Invitation, from: string): string => `${from} invites you to "${i.team_name}" in LiOS.\n1. Open LiOS on your computer.\n2. Choose "I have an invitation" and paste this whole message. If the last line can be pressed, you can press it.\n\nYour colleagues' computers will see your internet address, as in a direct call.${ADDRESS_SERVER ? ASKS : ""}\n\nlios-surf:join#lios1.${invitationText(i)}`;
export const readMessage = (text: string): Invitation | null => codeIn(text, "lios1.", readInvitation);

/** For the owner whose computer is gone, from any colleague. An invitation says the same, and is taken too. */
export const placeMessage = (p: TeamPlace, from: string): string => `${from} sends you the way back into "${p.team_name}" in LiOS.\n1. Open LiOS on your new computer.\n2. Choose "I have my rescue key" and paste this whole message, then your rescue key.\n\nThis message alone lets nobody in.\n\nlios-team1.${placeText(p)}`;
export const readWay = (text: string): TeamPlace | null => codeIn(text, "lios-team1.", readPlace) ?? readMessage(text);

export interface Making { /** the owner, on a new computer, with the rescue key */ back?(at: TeamPlace, rescue: string): Promise<void>; known?(people: string[]): Promise<void>; stopBack?(): Promise<void>; create(company: string, name: string): Promise<void>; enter(team: TeamId, me: Identity, reach: string[]): Promise<void>; /** with the newcomer's own key, for one attempt */ link(me: Identity): Transport & { stop?(): Promise<void> }; /** else the addresses in the invitation */ dial?: string[]; /** where this computer can be called from outside (where.ts); left out: no answers are made */ outside?(link: Transport): Promise<string[]>; /** where it can be called in the same network */ near?(link: Transport): string[]; /** tests: how soon to ask again after others took the place */ crowded_ms?: number; /** tests: how often the port is asked for */ keep_ms?: number; /** how long an answer may stand unanswered before both are told that there is no way */ no_way_ms?: number; /** tests on one computer: 127.0.0.1 counts */ here?: boolean }
/** So long only the direct way is tried, without troubling anybody. */
const DIRECT_MS = 12_000, /** the last line closed: so long the other of two may still be on its way */ OTHER_LINE_MS = 1000, ASK_AGAIN_MS = 60_000, CROWDED_MS = 20_000;
/** Names under which LiOS itself speaks on the screens. */
const notOurs = (name: string): void => { if (/^(lios|you|ai)$/i.test(name.normalize("NFKC").trim())) throw new Error("LiOS uses this name itself. Write your own name."); };
export class Start {
  #view: StartView = { step: "choose" }; #turn = 0; #cbs = new Set<() => void>(); #hang: (() => void) | null = null; #anew: (() => Promise<void>) | null = null;
  constructor(private make: Making) {}
  get view(): StartView { return this.#view; }
  subscribe(f: () => void): () => void { this.#cbs.add(f); return () => { this.#cbs.delete(f); }; }
  #show(v: StartView): void { this.#view = v; for (const f of [...this.#cbs]) f(); }

  /** A team is being made: that can take long, since the Keychain may ask. The page can be closed and opened meanwhile, so a second press is possible. It would put its own rescue key in place of the team's. */
  #making = false;
  #free(): void { if (this.#making) throw new Error("Your team is being made. Wait a moment. If your computer asks for your password, answer that first."); }
  async create(company: string, name: string): Promise<void> { if (!company.trim() || !name.trim()) throw new Error("Fill in both names."); notOurs(name); this.#free();
    if (!["choose", "failed"].includes(this.#view.step)) throw new Error("You are on your way into another team. Stop that first.");
    this.#making = true; try { await this.make.create(company.trim(), name.trim()); } finally { this.#making = false; } }
  /** Back as the owner. `place.ts` goes on from here: it shows its own steps. */
  async comeBack(text: string, key: string): Promise<void> {
    const at = readWay(text), rescue = readRescue(key); if (!at || !at.reach.length) throw new Error("This is not a whole message from your team. Ask a colleague to copy it once more."); if (!rescue) throw new Error("This is not a whole rescue key. It begins with lios-rescue1 and has no gaps.");
    this.#free(); if (!["choose", "failed"].includes(this.#view.step)) throw new Error("You are on your way into another team. Stop that first.");
    this.#making = true; try { await this.make.back?.(at, rescue.text); } finally { this.#making = false; }
  }
  async backIn(...people: string[]): Promise<void> { await this.make.known?.(people); }
  async join(text: string, name: string): Promise<void> {
    const inv = readMessage(text), reach = this.make.dial?.length ? this.make.dial : inv?.reach ?? []; if (!name.trim()) throw new Error("Write your name."); notOurs(name);
    if (!inv || !reach.length) throw new Error("This is not a whole invitation. Copy the whole message once more.");
    this.#free();
    void this.#ask(inv, name.trim(), reach, /^\s*(.{1,80}?) invites you to "/m.exec(text)?.[1], ++this.#turn).catch((e: Error) => this.#show({ step: "failed", company: inv.team_name, why: e.message }));
  }
  /** The answer on the screen is too old: another one. */
  async newAnswer(): Promise<void> { await this.#anew?.(); }
  /** Back to the beginning; the invitation stays good. */
  async stopJoin(): Promise<void> { await this.make.stopBack?.(); this.#turn++; this.#hang?.(); this.#show({ step: "choose" }); }

  /** The line broke after the numbers were shown: whoever was let in is greeted, a stranger hears nothing. */
  async #isIn(t: Transport, reach: string[], called: () => boolean): Promise<boolean> {
    for (let i = 0; i < 5; i++) for (const a of reach) {
      if (called()) return false; // the inviter's own call is here: asked on that one
      const c = await t.connect(a).catch(() => null); if (!c) continue;
      const greeted = await Promise.race([new Promise<boolean>((r) => { c.onReceive((f) => { try { const t = (parseStrict(f) as Message).t; if (t !== "ping") r(t === "hello" || t === "have" || t === "records"); } catch { r(false); } }); c.onClosed(() => r(false)); }), Bun.sleep(2000).then(() => false)]); void c.close("asked"); return greeted;
    }
    return false;
  }
  async #ask(inv: Invitation, name: string, reach: string[], from: string | undefined, turn: number): Promise<void> {
    const company = inv.team_name, me = newIdentity(), t = this.make.link(me), began = performance.now(); this.#show({ step: "asking", company }); // one key and one port for all attempts: the answer names both
    let answer: { text: string; made: number; at: string[]; renewed?: true } | null = null, asked = -Infinity, crowded = false, broke = false, shownAt = 0, over_ = false, paused = false;
    // His call and the inviter's may cross, and each side sees the two lines in its own order. Which of them stays, the inviter's computer decides alone, by the rule in host.ts (the one dialled by
    // the smaller device id), and it alone closes the other: here none is closed because there is a second, so never both. He says the same wish on each of them, and what is asked again gets the same answer.
    const lines = new Map<Connection, /** dialled here */ boolean>(), live = () => turn === this.#turn; let next = Promise.withResolvers<void>(), dialling: Promise<void> | null = null;
    let j = new Joining(inv, name, me), commit = "", reply: Message[] = [], shown = false, heard = false, last: { why: string; shown: boolean; heard: boolean } | null = null;
    const ring = () => { const n = next; next = Promise.withResolvers<void>(); n.resolve(); }, wait = (ms: number) => Promise.race([Bun.sleep(ms), next.promise]), hang = (why: string) => { for (const c of [...lines.keys()]) { lines.delete(c); void c.close(why); } ring(); };
    /** This attempt is over; what comes from now on belongs to the next. */
    const finish = (why: string) => { last ??= { why, shown, heard }; j = new Joining(inv, name, me); commit = ""; reply = []; shown = heard = false; hang(why); }; this.#hang = () => hang("changed my mind");
    const take = (c: Connection, mine: boolean): void => {
      // The inviter may call him: only he (the key of the line proves it, the invitation names the computer), only while he asks. Anybody else is closed at once without a byte.
      if (over_ || !live() || (!mine && c.remote !== inv.inviter)) { void c.close("not for you"); return; }
      if (c.remote !== inv.inviter && lines.size) { void c.close("another line"); return; } // a colleague's computer, from the invitation: only while the inviter's own is not there
      for (const [x, own] of [...lines]) if (own === mine || x.remote !== c.remote) { lines.delete(x); void x.close("another line"); } // dialled twice by the same side: it has lost the first one
      lines.set(c, mine); let first = true; const say = (all: Message[]) => { for (const m of all) c.send(canonical(m)).catch(() => {}); }; say(j.start());
      c.onReceive((f) => {
        if (!lines.has(c)) return; let m: Message; try { m = parseStrict(f) as Message; } catch { lines.delete(c); void c.close("not understood"); ring(); return; }
        if (m.t === "bye") return finish(m.reason);
        if (shown && m.t !== "sas" && m.t !== "ping") return; // let in already: these are for the computer of the team we are about to be
        if (m.t === "join_status" && m.status === "waiting") { heard = true; if (!crowded) this.#show({ step: "asking", company }); } // only now it is true that they know of him
        const begins = m.t === "sas" && m.step === "commit" ? m.commit : null, new_ = first;
        if (begins !== null) { first = false; if (begins === commit) return say(reply); // the same request, now on this line
          if (new_ && commit) { j = new Joining(inv, name, me); if (shown) { shown = false; broke = true; this.#show({ step: "asking", company }); } } commit = begins; } // there the first request is gone, and this is a new one
        const s = j.receive(m); if (begins !== null) reply = s.send; say(s.send);
        if (s.numbers) { shown = true; if (live()) this.#show({ step: "numbers", company, numbers: s.numbers }); } if (s.ended) finish(s.ended);
      });
      c.onClosed(() => { if (lines.delete(c)) ring(); }); ring();
    };
    /** The port his answer names is kept; if the network gave him another one all the same, the text is made anew and says so. Pasted or not: nobody can know, so it has to be sent again. */
    const kept = new Kept({ look: () => this.make.outside!(t), wanted: () => live() && !!answer && !lines.size && Date.now() - answer.made <= ANSWER_LASTS, changed: (at) => { answer = { text: answerMessage(inv, me, at), made: Date.now(), at, renewed: true }; shownAt = 0; showAnswer(answer); }, ...(this.make.keep_ms ? { every_ms: this.make.keep_ms } : {}) });
    /** With an answer out there he keeps to the hours of the clock (answer.ts), or the inviter's router may give away the place. */
    const quiet = () => !!answer && !crowded && !mayCall(Date.now(), false);
    /** One at a time: a call that is on its way when the inviter's comes is not lost, it is the second line. */
    const dial = () => { dialling ??= (async () => { for (const a of reach) { if (over_ || !live() || lines.size || quiet()) return; const x = await t.connect(a).catch(() => null); if (x) { if (paused) void x.close("not now"); else take(x, true); return; } } })().finally(() => { dialling = null; ring(); }); };
    const ears = Promise.resolve(t.listen((c) => take(c, false))).catch(() => null), deaf = async () => { over_ = true; await (await ears)?.stop(); await t.stop?.(); }; // a transport that cannot listen: only his own calls
    /** Nobody answers. Can both call at once, if the inviter hears where we are? */
    const noWay = async (): Promise<void> => {
      if (answer) { kept.named(answer.at); return showAnswer(answer); } // made already, also when others took our place: it stays, whatever else is tried
      if (!this.make.outside || performance.now() - began < DIRECT_MS) return this.#show({ step: "unreachable", company });
      if (!reach.flatMap(addressesOf).some((a) => isPublic(a, this.make.here))) return this.#show({ step: "same_wifi", company, why: NO_DIRECT_CALL_THERE });
      if (performance.now() - asked < ASK_AGAIN_MS) return; asked = performance.now(); const at = await this.make.outside(t); if (!live() || lines.size) return;
      if (!at.length) return this.#show({ step: "same_wifi", company, why: NO_DIRECT_CALL }); answer = { text: answerMessage(inv, me, at), made: Date.now(), at };
      kept.named(answer.at);
      showAnswer(answer);
    };
    const showAnswer = (a: { text: string; made: number; renewed?: true }) => { shownAt ||= performance.now(); this.#show({ step: "answer", company, text: a.text, ...(a.renewed ? { renewed: true as const } : {}), ...(crowded ? { crowded: true as const } : {}), ...(from ? { from } : {}), ...(!crowded && performance.now() - shownAt > (this.make.no_way_ms ?? NO_WAY_MS) ? { slow: true as const } : {}), ...(Date.now() - a.made > ANSWER_LASTS ? { over: true as const } : {}) }); };
    /** Others ask with the same invitation and took our place. Pasted there, the answer keeps one for this very computer. Nobody needs to call it for that, so any address will do. */
    const pushedOut = async (): Promise<void> => {
      if (!answer) { const at = [...((await this.make.outside?.(t)) ?? []), ...(this.make.near?.(t) ?? [])]; if (!live() || shown) return; if (at.length) answer = { text: answerMessage(inv, me, at), made: Date.now(), at }; }
      if (answer) showAnswer(answer);
    };
    this.#anew = async () => { answer = null; asked = -Infinity; shownAt = 0; await (crowded ? pushedOut() : noWay()); };
    try { for (let tries = 0; live(); tries++) {
      if (!lines.size && !last && quiet()) { await noWay(); if (!lines.size) await wait(500); continue; }
      if (!lines.size && !last) { dial(); while (!lines.size && dialling && live()) await next.promise; }
      if (!live()) return;
      if (!lines.size && !last) {
        if (tries > 2 || performance.now() - began >= DIRECT_MS) await noWay();
        if (!lines.size) await wait(Math.min(answer ? 1000 : 5000, 300 * 2 ** tries)); continue;
      }
      for (let gone = 0; live() && !last;) { // until it ends, or no line has stood for a moment
        if (lines.size) { gone = 0; await next.promise; continue; }
        gone ||= performance.now(); const left = OTHER_LINE_MS - (performance.now() - gone); if (left > 0) await wait(left); else finish("");
      }
      if (!live()) return; const { why: end, shown: seen, heard: known } = last!; last = null;
      if (end === "let in" || (seen && end === "" && (await this.#isIn(t, reach, () => lines.size > 0)))) { this.#show({ step: "entering", company }); await deaf(); await this.make.enter(inv.team, me, reach); return; }
      if (!live()) return;
      if (end === "refused") { this.#show({ step: "failed", company, why: broke ? "This invitation is over. It was used or cancelled, or the connection broke three times while the numbers were being compared. Ask for a new one." : "This invitation was used, cancelled, or is too old. Ask for a new one." }); return; }
      if (end === "not let in" || end === "unusable key" || end === "the other side changed its key") { this.#show({ step: "failed", company, why: end === "not let in" ? "They answered that the numbers were not the same. Call them, and try once more with the same invitation." : "Something was wrong with the connection. Don't go on. Call the person who invited you." }); return; }
      if (seen) { broke = true; if (live() && !lines.size) { this.#show({ step: "asking", company }); if (crowded) await pushedOut(); } } // the old numbers count no more. Each time after the numbers is a try, and the third ends the invitation (core/join.ts)
      if (end === CROWDED) { crowded = paused = true; await pushedOut(); for (const until = performance.now() + (this.make.crowded_ms ?? CROWDED_MS); live() && !lines.size && performance.now() < until;) await wait(200); paused = false; continue; } // only a request again: no try of the numbers is used up. The inviter's own call means that the answer was pasted: at once
      if (!end && !known && !seen && performance.now() - began >= DIRECT_MS && (answer || performance.now() - asked >= ASK_AGAIN_MS)) { asked = performance.now(); await pushedOut(); } // closed again and again without a word: no place for a stranger there. Pasted, the answer keeps one
      if (end) await Bun.sleep(1000); // ended before anyone decided: ask again
    } } finally { over_ = true; kept.stop(); hang("changed my mind"); if (live()) this.#anew = this.#hang = null; await deaf(); }
  }
}
