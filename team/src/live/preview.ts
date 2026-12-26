// Letters of others before their change is closed and signed. A preview is the unsigned Yjs update of an open change; the signed
// change later holds the same bytes. It goes into a throwaway document that only answers "where would these letters stand", and the
// screen draws them there. Nothing here writes to a document that is saved, and nothing that is saved imports this file.
import * as Y from "yjs";
import { clientIdOf, clientOk, type Session } from "./ai.ts";

type AnyType = Y.AbstractType<any>;
export const PREVIEW_MS = 10_000, PREVIEW_BYTES = 4096;

/** To be drawn, not typed: `at` counts what the editor's document shows in that container. Letters at one `at` are in their order. */
export type Ghost =
  | { from: string; path: string; at: number; text: string }
  | { from: string; path: string; at: number; gone: number };

interface Held { session: Session; update: Uint8Array; since: number }

export class Previews {
  private readonly held = new Map<string, Held>(); // by device
  private screen: Y.Doc | null = null;
  private real: Y.Doc | null = null;
  private readonly follow = (u: Uint8Array) => { if (this.screen) Y.applyUpdate(this.screen, u); };

  /** `doc`: the document as it is now (LiveCopy.doc; another object after a refusal). Only read. */
  constructor(private readonly doc: () => Y.Doc) {}

  /**
   * `session`: whose it claims to be; the caller has checked the device's signature and its right to write here. Returns whether it
   * can be shown.
   */
  take(session: Session, update: Uint8Array, now: number): boolean {
    if (update.length > PREVIEW_BYTES || !clientOk(session, update)) return false;
    const { from, to } = Y.parseUpdateMeta(update), id = clientIdOf(session), start = from.get(id), end = to.get(id), have = Y.getState(this.doc().store, id);
    // Letters already here as a signed change, or letters before these still on their way.
    if (start === undefined || end === undefined || end <= have || start > have) { if (end !== undefined && end <= have) this.drop(session.device); return false; }
    const old = this.held.get(session.device);
    this.held.set(session.device, { session, update, since: now });
    if (old && !extendsIt(old, session, update)) this.screen = null; else if (this.screen) this.apply(update);
    return true;
  }
  drop(device: string): void { if (this.held.delete(device)) this.screen = null; }
  /** Call it now and then: a preview without news goes. */
  tick(now: number): void { for (const [d, h] of this.held) if (now - h.since >= PREVIEW_MS) this.drop(d); }

  /** What to draw now. */
  ghosts(): Ghost[] {
    const real = this.doc();
    for (const [d, h] of this.held) if (Y.parseUpdateMeta(h.update).to.get(clientIdOf(h.session))! <= Y.getState(real.store, clientIdOf(h.session))) this.held.delete(d); // the signed change is here
    if (!this.held.size) return [];
    if (this.real !== real) { this.real?.off("update", this.follow); this.real = real; real.on("update", this.follow); this.screen = null; }
    if (!this.screen) {
      this.screen = new Y.Doc();
      Y.applyUpdate(this.screen, Y.encodeStateAsUpdate(real));
      for (const h of this.held.values()) this.apply(h.update);
    }
    const out: { g: Ghost; order: number }[] = [];
    for (const [from, h] of this.held) this.draw(from, h, real, this.screen, out);
    return out.sort((a, b) => a.g.at - b.g.at || a.order - b.order).map((x) => x.g);
  }
  private apply(update: Uint8Array): void { Y.applyUpdate(this.screen!, update); }

  private draw(from: string, h: Held, real: Y.Doc, screen: Y.Doc, out: { g: Ghost; order: number }[]): void {
    const { structs, ds } = Y.decodeUpdate(h.update);
    const isReal = (it: Y.Item, k: number) => it.id.clock + k < Y.getState(real.store, it.id.client);
    /** How many characters stand left of this item in the editor's document, and with everyone's previews. */
    const before = (it: Y.Item) => { let n = 0, all = 0; for (let l = it.left; l; l = l.left) if (l.countable) { all += l.length; if (isReal(l, 0) && !goneIn(real, l)) n += l.length; } return [n, all] as const; };
    const seen = new Set<Y.Item>();
    for (const s of structs) for (let clock = s.id.clock; clock < s.id.clock + s.length;) {
      const it = Y.getItem(screen.store, Y.createID(s.id.client, clock)) as Y.Item | Y.GC;
      clock = it.id.clock + it.length;
      if (!(it instanceof Y.Item) || seen.has(it) || it.deleted || !(it.content instanceof Y.ContentString) || it.parentSub !== null) continue;
      seen.add(it);
      let known = 0;
      while (known < it.length && isReal(it, known)) known++;
      if (known === it.length) continue;
      const [n, order] = before(it);
      out.push({ g: { from, path: pathOf(it.parent as AnyType), at: n + known, text: it.content.str.slice(known) }, order });
    }
    ds.clients.forEach((dels, client) => {
      const list = real.store.clients.get(client);
      if (!list) return;
      for (const d of dels) {
        if (d.clock >= Y.getState(real.store, client)) continue;
        for (let i = Y.findIndexSS(list, d.clock); i < list.length && list[i]!.id.clock < d.clock + d.len; i++) {
          const it = list[i]!;
          if (!(it instanceof Y.Item) || it.deleted || !it.countable || it.parentSub !== null) continue;
          const a = Math.max(0, d.clock - it.id.clock), b = Math.min(it.length, d.clock + d.len - it.id.clock);
          let n = a;
          for (let l = it.left; l; l = l.left) if (!l.deleted && l.countable) n += l.length;
          out.push({ g: { from, path: pathOf(it.parent as AnyType), at: n, gone: b - a }, order: 0 });
        }
      }
    });
  }
}

/** The older preview is the beginning of the newer one: same session, same start. */
function extendsIt(old: Held, session: Session, update: Uint8Array): boolean {
  if (clientIdOf(old.session) !== clientIdOf(session)) return false;
  const id = clientIdOf(session), a = Y.parseUpdateMeta(old.update), b = Y.parseUpdateMeta(update);
  return a.from.get(id) === b.from.get(id) && a.to.get(id)! <= b.to.get(id)!;
}
/** Screen and real document may cut items differently, so ask the real one. */
function goneIn(real: Y.Doc, it: Y.Item): boolean { const r = Y.getItem(real.store, it.id) as Y.Item | Y.GC; return !(r instanceof Y.Item) || r.deleted; }
function pathOf(t: AnyType): string { return t._item ? `${t._item.id.client}:${t._item.id.clock}` : `root:${Y.findRootTypeKey(t)}`; }
