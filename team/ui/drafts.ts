// What someone has written and not yet sent, whatever is on screen. Words, chosen people, the reply, a half-changed message and the
// words of a send that has not been confirmed go to source.note(), so they are there after a crash. Files are asked for again then.
import { mentionsIn } from "./mentions.ts";
import type { MessageView, Person, PersonId, TeamSource } from "./source.ts";

type Reply = Pick<MessageView, "id" | "from" | "text">;
export interface Draft { text: string; files: readonly File[]; reply?: Reply; failed?: string; picked: readonly PersonId[]; again: readonly string[] /* names of files to attach again after a restart */ }
type Sent = Omit<Draft, "failed">;
interface Kept { text: string; picked: readonly PersonId[]; files: string[]; reply?: Reply; edit?: { id: string; text: string }; out: { text: string; picked: readonly PersonId[]; files: string[]; reply?: Reply }[] }
const EMPTY: Draft = { text: "", files: [], picked: [], again: [] };

const all = new WeakMap<TeamSource, Drafts>();
export const draftsOf = (source: TeamSource): Drafts => all.get(source) ?? all.set(source, new Drafts(source)).get(source)!;
const both = (a: string, b: string) => (a && b ? `${a}\n${b}` : a || b);

export class Drafts {
  private rooms = new Map<string, Draft>(); private edits = new Map<string, { id: string; text: string }>(); private out = new Map<string, Sent[]>(); private cbs = new Set<() => void>(); private n = 0;
  constructor(private source: TeamSource) {}
  subscribe = (f: () => void) => { this.cbs.add(f); return () => { this.cbs.delete(f); }; };
  version = () => this.n;

  get(room: string): Draft {
    const have = this.rooms.get(room); if (have) return have;
    let d = EMPTY; const kept = this.source.note(`draft:${room}`);
    if (kept) try {
      const k = JSON.parse(kept) as Kept, view = this.source.room(room), me = this.source.me().id;
      const last = typeof view === "object" && "messages" in view ? view.messages.findLast((m) => m.from === me && !m.ai_for)?.text : undefined;
      const lost = k.out.filter((s) => s.text !== last || !s.text); // the last one did arrive before the crash: not twice
      d = { text: [...lost.map((s) => s.text), k.text].reduce(both, ""), files: [], picked: [...lost.flatMap((s) => s.picked), ...k.picked], again: [...lost.flatMap((s) => s.files), ...k.files], ...(lost[0]?.reply ?? k.reply ? { reply: lost[0]?.reply ?? k.reply } : {}) };
      if (k.edit) this.edits.set(room, k.edit);
    } catch { d = { ...EMPTY, text: kept }; }
    this.rooms.set(room, d); return d;
  }
  private keep(room: string) {
    const d = this.get(room), edit = this.edits.get(room), out = (this.out.get(room) ?? []).map((s) => ({ text: s.text, picked: s.picked, files: [...s.files.map((f) => f.name), ...s.again], reply: s.reply }));
    const k: Kept = { text: d.text, picked: d.picked, files: [...d.files.map((f) => f.name), ...d.again], ...(d.reply ? { reply: d.reply } : {}), ...(edit ? { edit } : {}), out };
    this.source.note(`draft:${room}`, k.text || k.files.length || k.edit || k.out.length || k.reply ? JSON.stringify(k) : "");
    this.n++; for (const f of [...this.cbs]) f();
  }
  set(room: string, part: Partial<Draft>) { const d = { ...this.get(room), ...part }; if (part.reply) d.reply = { id: part.reply.id, from: part.reply.from, text: part.reply.text }; this.rooms.set(room, d); this.keep(room); }
  /** Something here that has not gone out: shown in the list of conversations. */
  waiting(room: string): "" | "Draft" | "Not sent" { const d = this.get(room); return d.failed ? "Not sent" : d.files.length || d.again.length || d.text || this.edits.has(room) ? "Draft" : ""; }

  /** Empties the box at once; the stored copy goes only when the send is on the disk. If it can't be saved, everything comes back in front of what was written since. */
  async send(room: string, people: readonly Person[]): Promise<void> {
    const { failed: _, ...d } = this.get(room), text = d.text.trim(), sent: Sent = { ...d, text }; if (!text && !d.files.length) return;
    this.out.set(room, [...(this.out.get(room) ?? []), sent]); this.rooms.set(room, EMPTY); this.keep(room);
    const done = () => this.out.set(room, this.out.get(room)!.filter((s) => s !== sent));
    try { await this.source.send(room, { text, mentions: mentionsIn(text, people, d.picked), files: [...d.files], ...(d.reply ? { reply_to: d.reply.id } : {}) }); done(); this.keep(room); }
    catch (e) {
      const now = this.get(room); done();
      this.set(room, { text: both(text, now.text), files: [...d.files, ...now.files], again: [...d.again, ...now.again], reply: d.reply ?? now.reply, picked: [...d.picked, ...now.picked], failed: e instanceof Error && e.message ? e.message : "It could not be saved here." } as Partial<Draft>);
    }
  }
  editing(room: string) { this.get(room); return this.edits.get(room); }
  edit(room: string, e: { id: string; text: string } | undefined) { this.get(room); if (e) this.edits.set(room, e); else this.edits.delete(room); this.keep(room); }
}
