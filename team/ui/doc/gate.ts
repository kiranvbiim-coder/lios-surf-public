// Between core's news and the open document. While an input method is still building a letter, whatever would redraw that
// paragraph waits here: the browser ends a composition when its text is touched, and the half letter would be lost or doubled.
// Everything else goes on to LiveHost at once.
import * as Y from "yjs";
import { info, type LiveChange } from "../../src/live/changes.ts";
import type { LiveHost, Opened, Says } from "../../src/live/host.ts";
import { typeId } from "../../src/live/rebuild.ts";
import { openTyping, openUndo } from "../../src/live/seal.ts";

type Verdict = (id: string) => Says | undefined;
type Doubt = { has(id: string): boolean };
/** The paragraph someone is composing in, by the ids of the live document: itself and its texts, and what it lies in. */
interface Busy { own: Set<string>; around: Set<string> }

export class Gate {
  private busy: Busy | "all" | null = null;
  private records: Opened[] = [];
  private later: (() => void)[] = [];
  private latest: Verdict = () => undefined;
  private verdicts = 0;
  private doubt: Doubt | undefined;
  private readonly doubted = new Set<string>(); // as LiveHost was told last
  /** How many things wait. */
  get waiting(): number { return this.records.length + this.verdicts + this.later.length; }
  constructor(private readonly host: LiveHost) {}

  /** In place of LiveHost.take. */
  take(records: Iterable<Opened>, says: Verdict, unproven?: Doubt): void {
    this.latest = says; this.doubt = unproven;
    const told = (id: string, x: boolean) => { if (x) this.doubted.add(id); else this.doubted.delete(id); return x; };
    if (!this.busy) { this.verdicts = 0; this.host.take([...this.records.splice(0), ...records], says, { has: (id) => told(id, unproven?.has(id) ?? false) }); return; }
    const go: Opened[] = [], stay = new Set<string>(this.records.map((r) => r.id)), { log, refused } = this.host.copy;
    for (const r of records) if (stay.has(r.id)) continue; else if (this.touches(r)) { stay.add(r.id); this.records.push(r); } else go.push(r);
    this.verdicts = 0;
    this.host.take(go, (id) => {
      const now = says(id), change = log.get(id), shown = !refused.has(id);
      if (!change || shown === (now === "accepted" || now === "now" || (now === "checking" && shown)) || !this.changes(change)) return now;
      this.verdicts++;
      return shown ? "checking" : "waiting"; // as it was, for now
    }, { has: (id) => { // a computer was confirmed, or no longer is
      const now = unproven?.has(id) ?? false, was = this.doubted.has(id), change = log.get(id);
      if (!change || now === was || !this.changes(change)) return told(id, now);
      this.verdicts++; return was;
    } });
  }
  /** No letter is being composed. */
  get free(): boolean { return this.busy === null; }
  /** Runs now, or when the letter is finished: undo, an edit of the AI. */
  whenFree(fn: () => void): void { if (this.busy) this.later.push(fn); else fn(); }

  /** An input method started in this paragraph of the editor's document. Null: in one that is not written down yet. */
  compose(block: Y.AbstractType<any> | null): void {
    const { view } = this.host, own = new Set<string>(), around = new Set<string>(), id = block && view.realId(block);
    if (!block || !id) { this.busy = "all"; return; }
    own.add(id);
    if (block instanceof Y.XmlFragment) for (const k of block.toArray()) { const r = view.realId(k as Y.XmlText); if (r) own.add(r); }
    for (let t: Y.AbstractType<any> | null = block; t; t = t.parent as Y.AbstractType<any> | null) { const r = view.realId(t); if (r) around.add(r); }
    this.busy = { own, around };
  }
  /** The letter is finished, or given up. */
  done(): void {
    if (!this.busy) return;
    this.busy = null;
    if (this.records.length || this.verdicts) this.take([], this.latest, this.doubt);
    for (const fn of this.later.splice(0)) fn();
  }

  private touches(r: Opened): boolean {
    if (!r.content || this.host.isMine(r)) return false; // closed for this window while it slept, from its own letters: they are on the screen already
    if (r.kind === "withdraw") return Object.keys(openUndo(r.content) ?? {}).some((id) => { const c = this.host.copy.log.get(id); return c !== undefined && this.changes(c); });
    const t = openTyping(r.content);
    if (!t) return false;
    try { info({ id: "", author: "", update: t.update }); return this.hits(t.update); } catch { return false; } // it does not fit: LiveHost says so
  }
  private changes(c: LiveChange): boolean { return c.undo ? Object.keys(c.undo).some((id) => { const x = this.host.copy.log.get(id); return x !== undefined && this.hits(x.update); }) : this.hits(c.update); }

  /** Does this update write in, or take away, the paragraph? When in doubt, yes. */
  private hits(update: Uint8Array): boolean {
    if (this.busy === "all" || !this.busy) return this.busy !== null;
    const { own, around } = this.busy, { store } = this.host.copy.doc, { structs, ds } = Y.decodeUpdate(update);
    const here = (id: Y.ID): Y.Item | Y.GC | null => { const l = store.clients.get(id.client); return l && id.clock < Y.getState(store, id.client) ? l[Y.findIndexSS(l, id.clock)] as Y.Item | Y.GC : null; };
    const inside = new Map<string, string>(); // new letters -> the text they are in
    const ownerOf = (id: Y.ID | null): string | undefined => {
      if (!id) return undefined;
      const s = here(id);
      return s ? (s instanceof Y.Item && s.parent ? typeId(s.parent as Y.AbstractType<any>) : "?") : inside.get(`${id.client}:${id.clock}`);
    };
    for (const s of structs) {
      if (!(s instanceof Y.Item)) continue;
      const p = s.parent, owner = p instanceof Y.ID ? `${p.client}:${p.clock}` : typeof p === "string" ? `root:${p}` : ownerOf(s.origin) ?? ownerOf(s.rightOrigin) ?? "?";
      if (owner === "?" || own.has(owner)) return true;
      for (let i = 0; i < s.length; i++) inside.set(`${s.id.client}:${s.id.clock + i}`, owner);
    }
    for (const [client, dels] of ds.clients) for (const d of dels) {
      const l = store.clients.get(client) ?? [], end = Math.min(d.clock + d.len, Y.getState(store, client));
      for (let i = d.clock < end ? Y.findIndexSS(l, d.clock) : l.length; i < l.length && l[i]!.id.clock < end; i++) {
        const s = l[i]!;
        if (!(s instanceof Y.Item)) continue; // gone already
        if (own.has(typeId(s.parent as Y.AbstractType<any>)) || (s.content instanceof Y.ContentType && around.has(typeId(s.content.type)))) return true;
      }
    }
    return false;
  }
}
