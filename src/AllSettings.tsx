import { setDevView } from "./devView";
import { useEffect, useMemo, useRef, useState } from "react";
import { emptyNumber, keptFor, keyHint, numberToSave, onScreen, shownText, textToSave } from "./settingEdit";
import { CURATED, defaultHere, describe, effectHere, groupOf, headingOrder, isSecret, label } from "./settingGroups";
import { brandValue } from "./brand";
import { type SettingDef, changeSetting, settingDefs, settingOverrides } from "./ipc";
import { Badge, Button, Field, Notice, Row, State, Switch, TextArea, Tick } from "./kit/parts";
import { Select } from "./kit/Select";
import { WordList } from "./WordList";
import { listKind } from "./wordListLogic";
import { Asks, Word } from "./pageParts";
import { ux } from "./uxText";

const text = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
const readable = (json: string): boolean => { try { JSON.parse(json); return true; } catch { return false; /* the answer to the question; the field says it in words */ } };

/** The choices of a list: shown in brand words, saved as the engine names them. */
export const choicesOf = (options: string[] = []) => options.map((o) => ({ id: o, label: brandValue(o) }));

export function Control({ k, def, value, onChange }: { k: string; def: SettingDef; value: unknown; onChange: (v: unknown) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const touched = useRef(false), box = { label: k, labelHidden: true, "aria-label": k } as const;
  // A key has no box: the engine would keep it as plain text. The host refuses it too (config.rs).
  if (isSecret(k)) return <span className="k-says" data-added="">{keyHint(value)}</span>;
  switch (def.type) {
    case "boolean":
      return <Switch label={k} on={value === true} onChange={onChange} />;
    case "enum":
      return <Select label={k} value={String(value)} placeholder="Not set" onChange={onChange} choices={choicesOf(def.options ?? [])} />;
    case "number": {
      const current = typeof value === "number" ? value : null;
      return <Field {...box} type="number" step="any" placeholder={emptyNumber(k)} value={draft ?? String(current ?? "")} onChange={setDraft} onBlur={(e) => {
        const save = e.target.validity.badInput ? undefined : numberToSave(current, e.target.value);
        if (save !== undefined) onChange(save);
        // An emptied box of a setting that stands at its default anyway shows it again.
        if (e.target.value === "" && !e.target.validity.badInput && current !== null) setDraft(String(def.default ?? ""));
      }} />;
    }
    case "string":
      return <Field {...box} value={draft ?? shownText(value)} onChange={(v) => { touched.current = true; setDraft(v); }}
        onBlur={(e) => { const save = textToSave(touched.current, shownText(value), e.target.value); touched.current = false; if (save) onChange(save.value); }} />;
    default: // array, record: edited as JSON
      return <TextArea {...box} rows={2} spellCheck={false} value={draft ?? text(value)} onChange={setDraft} error={draft !== null && !readable(draft) ? "This cannot be saved yet: it is not valid JSON." : undefined}
        onBlur={() => { if (draft === null || !readable(draft)) return; if (draft !== text(value)) onChange(JSON.parse(draft)); setDraft(null); }} />;
  }
}

/** All settings the AI has and which of them were changed; the search and the tabs of the page need them too. */
export function useSettings() {
  const [defs, setDefs] = useState<Record<string, SettingDef>>({});
  const [changed, setChanged] = useState<Record<string, unknown>>({});
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);
  const [unread, setUnread] = useState<string | null>(null);
  const read = () => { setUnread(null); void Promise.all([settingDefs(), settingOverrides()]).then(([d, o]) => { setDefs(d); setChanged(o); }, (e) => setUnread(String(e))); };
  useEffect(read, []);
  /** Gives back why it was not saved, or `null`. */
  const apply = async (k: string, value: unknown): Promise<string | null> => {
    setError(null);
    try {
      await changeSetting(k, value);
      setChanged((c) => { const n = { ...c }; if (value === null) delete n[k]; else n[k] = onScreen(k, value); return n; });
      setApplied(true);
      window.dispatchEvent(new Event("lios-settings"));
      return null;
    } catch (e) { setError(`${k}: ${String(e)}`); return String(e); }
  };
  return { defs, changed, error, applied, apply, unread, read };
}

/** Whether a setting answers the search: by the name that is shown, by its own name, or by what is said of it. */
export const found = (k: string, def: SettingDef, query: string) => { const q = query.trim().toLowerCase(); return [k, label(k), def.description].some((t) => t.toLowerCase().includes(q)); };

/** Every setting, grouped by area, searchable, each with the control that fits its type. */
export function AllSettings({ all: { defs, changed, error, applied, apply, unread, read }, query, onlyChanged, devSwitch = false, onPick }: { all: ReturnType<typeof useSettings>; query: string; onlyChanged: boolean; devSwitch?: boolean; /** An area was chosen: the search is over. */ onPick: () => void }) {
  const matches = (k: string) => { return (!onlyChanged || k in changed) && found(k, defs[k], query); };
  const categories = useMemo(() => {
    const out = new Map<string, string[]>();
    const order = (k: string) => { const l = CURATED[groupOf(k)]; return l && l.includes(k) ? l.indexOf(k) : 1000; };
    for (const k of Object.keys(defs).filter(matches).sort((x, y) => order(x) - order(y) || x.localeCompare(y))) (out.get(groupOf(k)) ?? out.set(groupOf(k), []).get(groupOf(k))!).push(k);
    return headingOrder([...out.keys()]).map((g) => [g, out.get(g)!] as [string, string[]]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defs, changed, query, onlyChanged]);
  const [taking, setTaking] = useState<string | null>(null); // the key whose Reset asks first
  const [picked, setPicked] = useState<string | null>(null), box = useRef<HTMLDivElement>(null);
  const searching = query.trim() !== "";
  const active = picked && categories.some(([g]) => g === picked) ? picked : categories[0]?.[0] ?? null;
  const groups = searching ? categories : categories.filter(([g]) => g === active);
  const keys = categories.flatMap(([, l]) => l);

  return (
    <div ref={box} className="all-settings" data-testid="all-settings">
      {devSwitch && <Tick on onChange={() => setDevView(false)}>Developer mode is on: raw steps behind each answer. Untick to go back to the normal screens.</Tick>}
      {applied && <Notice>Saved. Changes apply from the next chat you start. Most of them hold at once, in the open chat too.</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {Object.keys(defs).length === 0 && (unread ? <Notice kind="error" actions={<Button dense onClick={read}>Try again</Button>}>The settings could not be read. {unread}</Notice> : <State kind="loading" title="Reading the settings…" rows={6} />)}
      <div className="p-sides">
        <nav className="settings-cats p-words" aria-label="Setting areas">
          {categories.map(([g, l]) => (
            <Word key={g} className="cat" count={l.length} on={!searching && g === active} onClick={() => { setPicked(g); onPick(); const page = box.current?.querySelector(".settings-list"); if (page) page.scrollTop = 0; }}>{g}</Word>
          ))}
          {categories.length === 0 && Object.keys(defs).length > 0 && <p className="k-says">Nothing matches.</p>}
        </nav>
        <div className="settings-list p-parts">
          {searching && <p className="k-says" role="status">{keys.length} found</p>}
          {groups.map(([group, list]) => (
            <section key={group}>
              <h3>{group}</h3>
              {list.map((k) => {
                const def = defs[k]; const value = k in changed ? changed[k] : defaultHere(k, def);
                const kind = Array.isArray(value) ? listKind(k, def.type) : null, control = <Control key={`${k}-${text(value)}`} k={k} def={def} value={value} onChange={(v) => void apply(k, v)} />;
                return (
                  <div className="setting-row" key={k} data-key={k}>
                    <Row title={<>{label(k)}{k in changed && <> <Badge>changed</Badge></>}</>} says={<>{describe(def)}<code>{k}</code></>}>
                      {k in changed && <Button quiet dense onClick={() => (isSecret(k) ? setTaking(k) : void apply(k, null))} title={isSecret(k) ? undefined : `Default: ${brandValue(text(def.default))}`}>{isSecret(k) ? "Remove" : "Reset"}</Button>}
                      {!kind && control}
                    </Row>
                    {effectHere(k) && <p className="k-says" data-added="">{effectHere(k)}</p>}
                    {isSecret(k) && <p className="k-says" data-added="">{keptFor(value)} {ux.noSafePlace}</p>}
                    {taking === k && <Asks label={`Take away ${label(k)}`} answers={<><Button main data-added="" onClick={() => { setTaking(null); void apply(k, null); }}>Take it away</Button><Button quiet data-added="" onClick={() => setTaking(null)}>Keep it</Button></>}>What is saved here is a key. Once it is taken away it cannot be brought back, and it can't be written here again.</Asks>}
                    {kind && <WordList name={k} kind={kind} list={value as unknown[]} save={(v) => apply(k, v)} asText={control} />}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
