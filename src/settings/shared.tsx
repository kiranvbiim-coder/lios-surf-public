import "../accounts.css";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { quiet } from "../failed";
import { changeSetting, settingDefs, settingOverrides } from "../ipc";
import { Button, IconButton, Notice, State, Tick } from "../kit/parts";
import { type Defs, type Settings, entryText, same, settled } from "./settingsLogic";

/** Makes the next value of a setting out of the one that is saved. It is asked again right before it is saved, so another change made meanwhile is not lost. */
export type Make = (raw: unknown, byDefault: unknown) => unknown;
const words = (e: unknown) => String(e).replace(/^Error: /, "");

/** The settings of the AI for one page. A change is drawn at once and saved in its turn; one that does not hold is told at its place (`at`) and what was there stands again. */
export function useOwn() {
  const [now, setNow] = useState<Settings | null>(null), [defs, setDefs] = useState<Defs>({}), [unread, setUnread] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ at: string; text: string } | null>(null), [busy, setBusy] = useState(false), [saved, setSaved] = useState(false);
  const drawn = useRef<Settings>({}), held = useRef<Settings>({}), waiting = useRef(0), line = useRef(Promise.resolve());
  const draw = (all: Settings) => { drawn.current = all; setNow(all); };
  const read = useCallback(() => { setUnread(null); void Promise.all([settingDefs(), settingOverrides()]).then(([d, o]) => { setDefs(d); held.current = o; draw(o); }, (e) => setUnread(words(e))); }, []);
  useEffect(read, [read]);
  /** Does one thing after those before it, and says at `at` why it did not hold. */
  const inTurn = (at: string, what: () => Promise<void>) => {
    setFailed(null); setSaved(false); setBusy(true); waiting.current++;
    line.current = line.current.then(what).then(() => setSaved(true), (e) => { setSaved(false); setFailed({ at, text: words(e) }); }).then(() => { if (--waiting.current === 0) { setBusy(false); draw(held.current); } });
    return line.current;
  };
  /** Several settings that belong together: all of them hold, or none. `make` gives those that are to change. */
  const changeAll = (at: string, make: (all: Settings) => Settings): void => {
    const next = (all: Settings) => Object.entries(make(all)).map(([key, value]) => [key, settled(value, defs[key]?.default ?? null)] as const).filter(([key, value]) => !same(value, all[key] ?? null));
    try { draw(next(drawn.current).reduce((all, [key, value]) => put(all, key, value), drawn.current)); } catch (e) { setFailed({ at, text: words(e) }); return; }
    void inTurn(at, async () => {
      const before = await settingOverrides(); held.current = before;
      try { for (const [key, value] of next(before)) { await changeSetting(key, value); held.current = put(held.current, key, value); } }
      catch (e) {
        for (const key of Object.keys({ ...before, ...held.current })) if (!same(held.current[key], before[key])) { await changeSetting(key, before[key] ?? null); held.current = put(held.current, key, before[key] ?? null); }
        throw e;
      } finally { if (!same(held.current, before)) window.dispatchEvent(new Event("lios-settings")); }
    });
  };
  const change = (at: string, key: string, make: Make): void => changeAll(at, (all) => ({ [key]: make(all[key], defs[key]?.default ?? null) }));
  return { now, defs, unread, read, failed, busy, saved, change, changeAll, inTurn, fail: (at: string, text: string) => setFailed({ at, text }) };
}
const put = (all: Settings, key: string, value: unknown): Settings => { const { [key]: _, ...others } = all; return value === null ? others : { ...others, [key]: value }; };
export type Own = ReturnType<typeof useOwn>;

/** Why the last change at this place did not hold. */
export const Wrong = ({ own, at }: { own: Own; at: string }) => (own.failed?.at === at ? <p className="k-wrong" role="alert">{own.failed.text}</p> : null);
export const wrongAt = (own: Own, at: string): string | undefined => (own.failed?.at === at ? own.failed.text : undefined);

/** A page of settings: what it is for, its parts, and that a change was saved. `when`: from when on it holds. */
export function OwnPage({ own, name, lead, when, children }: { own: Own; name: string; lead: string; when: string; children: (now: Settings) => ReactNode }) {
  if (!own.now) return own.unread ? <Notice kind="error" actions={<Button dense onClick={own.read}>Try again</Button>}>The settings could not be read. {own.unread}</Notice> : <State kind="loading" title="Reading the settings…" rows={4} />;
  return (
    <div className="k-stack" data-testid={name}>
      <p className="k-lead">{lead}</p>
      {children(own.now)}
      <div data-testid={`${name}-said`}>{own.busy ? <Notice>Saving…</Notice> : own.saved && <Notice>Saved. {when}</Notice>}</div>
    </div>
  );
}

/** A list whose order counts: what is in it, ticked and with a way to move each, and under it what can be added. `text`: a plain name, or `null` for what is not understood; that one stays, and only moves. */
export function OrderedTicks({ label, items, more, text, onTick, onMove }: { label: string; items: unknown[]; /** What can be ticked and is not. */ more: string[]; text: (item: unknown) => { name: string; says?: string } | null; onTick: (id: string, on: boolean) => void; onMove: (item: unknown, by: -1 | 1) => void }) {
  const box = useRef<HTMLDivElement>(null), to = useRef<{ item: string; way?: "up" | "down" } | null>(null);
  const mark = (item: unknown) => (typeof item === "string" ? item : JSON.stringify(item));
  // The line that was pressed is drawn at another place: the keyboard goes with it.
  useLayoutEffect(() => {
    const go = to.current; if (!go) return; to.current = null;
    const row = [...(box.current?.querySelectorAll<HTMLElement>("[data-item]") ?? [])].find((r) => r.dataset.item === go.item);
    const button = (way: string) => row?.querySelector<HTMLElement>(`[data-way="${way}"]:not(:disabled)`);
    ((go.way && (button(go.way) ?? button(go.way === "up" ? "down" : "up"))) || row?.querySelector<HTMLElement>("input"))?.focus();
  });
  const tick = (id: string, on: boolean) => { to.current = { item: id }; onTick(id, on); };
  const move = (item: unknown, by: -1 | 1) => { to.current = { item: mark(item), way: by < 0 ? "up" : "down" }; onMove(item, by); };
  return (
    <div ref={box} className="k-stack">
      {items.length > 0 && <ol className="chain" aria-label={label}>
        {items.map((item, i) => {
          const known = typeof item === "string" ? text(item) : null, name = known?.name ?? entryText(item), id = mark(item);
          return (
            <li key={`${id}-${items.slice(0, i).filter((x) => same(x, item)).length}`} data-item={id}>
              <span className="chain-at">{i + 1}</span>
              <span className="chain-name">{known ? <Tick on onChange={() => tick(id, false)}>{name}</Tick> : <>{name}<small>Not understood here. It stays as it is.</small></>}{known?.says && <small>{known.says}</small>}</span>
              {items.length > 1 && <><IconButton data-way="up" icon="arrowUp" label={`Move ${name} up`} disabled={i === 0} onClick={() => move(item, -1)} /><IconButton data-way="down" icon="arrowDown" label={`Move ${name} down`} disabled={i === items.length - 1} onClick={() => move(item, 1)} /></>}
            </li>
          );
        })}
      </ol>}
      {more.length > 0 && <ul className="chain" aria-label={`Not in use: ${label}`}>
        {more.map((id) => <li key={id} data-item={id}><span className="chain-name"><Tick on={false} onChange={() => tick(id, true)}>{text(id)?.name ?? id}</Tick>{text(id)?.says && <small>{text(id)!.says}</small>}</span></li>)}
      </ul>}
    </div>
  );
}

/** Reads something the page can do without; `null` until it is there, and `none` when it does not come. */
export function useAlso<T>(ask: () => Promise<T>, none: T, why: string): T | null {
  const [got, setGot] = useState<T | null>(null);
  useEffect(() => { void ask().then((v) => setGot(v ?? none), (e) => { quiet(why)(e); setGot(none); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return got;
}
