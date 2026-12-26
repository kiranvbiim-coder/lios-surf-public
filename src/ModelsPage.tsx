import { tooSmall, tooSmallWords } from "./modelSize";
import { quiet, orElse } from "./failed";
import { useAskAgain } from "./askAgain";
import { useEffect, useRef, useState } from "react";
import { changeSetting, chooseModel, listModels, lookForModels, sessionView, settingOverrides, type ModelChoice } from "./ipc";
import { ROLES, addable, chainOf, entryName, idOf, keyName, listFor, moved, parts, providerName, recordOf, rolesToSave, roleName, setName, setsOf, withChain } from "./fallbackLogic";
import { Badge, Button, Field, Fold, IconButton, Notice, Row, State, Switch } from "./kit/parts";
import { type Choice, Select } from "./kit/Select";
import "./accounts.css";

type Settings = Record<string, unknown>;
type Save = (key: string, value: unknown) => Promise<void>;
/** What is tried when a model cannot answer is read at that moment (pin turn-recovery.ts); which model does which work is settled when a chat starts. */
const savedWords = (key: string) => (key.startsWith("retry.") ? "Saved. It holds at once, in the open chat too." : "Saved. It applies from the next chat you start.");

/** The person's own models as a list with a search, under their providers; `none` is what an empty choice means. */
const modelOptions = (models: ModelChoice[]): Choice[] => [...models].sort((a, b) => providerName(a.provider).localeCompare(providerName(b.provider))).map((m) => ({ id: idOf(m), label: m.name, group: providerName(m.provider), words: idOf(m), ...(tooSmall(m.contextWindow) ? { disabled: true, detail: tooSmallWords(m.contextWindow!) } : {}) }));
function Models({ label, models, value, none, disabled, onChange }: { label: string; models: ModelChoice[]; value: string; none: string; disabled: boolean; onChange: (id: string) => void }) {
  const gone = value !== "" && !models.some((m) => idOf(m) === value);
  return <Select label={label} value={value} placeholder={none} disabled={disabled} onChange={onChange} choices={[...(label === "Main model" ? [] : [{ id: "", label: none }]), ...(gone ? [{ id: value, label: entryName(value, models).name, detail: "not available now" }] : []), ...modelOptions(models)]} />;
}

/** Which models go on when one cannot answer, in order. */
export function Chain({ first, chain, models, busy, onChange }: { first: string | null; chain: string[]; models: ModelChoice[]; busy: boolean; onChange: (chain: string[]) => void }) {
  const more = addable(models, chain, first), list = useRef<HTMLOListElement>(null);
  /** An entry under the hand: where it was taken, how far it has come, and the place it would fall into. The arrows do the same by keys. */
  const [drag, setDrag] = useState<{ from: number; y: number; by: number; to: number } | null>(null);
  const placeAt = (from: number, y: number): number => {
    const rows = [...(list.current?.querySelectorAll("[data-entry]") ?? [])].map((r) => r.getBoundingClientRect());
    const over = rows.findIndex((r) => y < r.bottom);
    return rows.length === 0 ? from : over < 0 ? rows.length - 1 : over;
  };
  const hold = (i: number) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => { if (busy || e.button !== 0 || chain.length < 2) return; setDrag({ from: i, y: e.clientY, by: 0, to: i }); e.currentTarget.setPointerCapture(e.pointerId); },
    onPointerMove: (e: React.PointerEvent) => setDrag((d) => (d && d.from === i ? { ...d, by: e.clientY - d.y, to: Math.abs(e.clientY - d.y) < 6 ? i : placeAt(i, e.clientY) } : d)),
    onPointerUp: () => { if (drag && drag.from === i && drag.to !== i) onChange(moved(chain, i, drag.to)); setDrag(null); },
    onPointerCancel: () => setDrag(null),
  });
  return <>
    <ol ref={list} className="chain" aria-label="The models in order">
      <li><span className="chain-at">1</span><span className="chain-name">{first ? keyName(first, models) : "The model in use"} <Badge>First</Badge></span></li>
      {chain.map((entry, i) => {
        const { name, known } = entryName(entry, models);
        return (
          <li key={`${entry}-${i}`} data-entry="" data-held={drag?.from === i || undefined} data-falls={drag && drag.to === i && drag.from !== i ? (drag.to > drag.from ? "after" : "before") : undefined}>
            <span className="chain-at">{i + 2}</span><span className="chain-name" data-can-drag={chain.length > 1 || undefined} title={chain.length > 1 ? "Drag to change the order" : undefined} {...hold(i)}>{name}{!known && <small>not available now, passed over</small>}</span>
            <IconButton icon="arrowUp" label={`Move ${name} up`} disabled={busy || i === 0} onClick={() => onChange(moved(chain, i, i - 1))} />
            <IconButton icon="arrowDown" label={`Move ${name} down`} disabled={busy || i === chain.length - 1} onClick={() => onChange(moved(chain, i, i + 1))} />
            <IconButton icon="x" label={`Remove ${name}`} disabled={busy} onClick={() => onChange(chain.filter((_, n) => n !== i))} />
          </li>
        );
      })}
    </ol>
    {more.length > 0
      ? <Select inPlace label="Add a model" value={null} placeholder="Add a model" disabled={busy} choices={modelOptions(more)} onChange={(id) => onChange([...chain, id])} />
      : <p className="k-says">{models.length < 2 ? "Sign in to another provider to have a second model." : "All your models are in the list."}</p>}
  </>;
}

const on = (s: Settings, key: string, byDefault: boolean): boolean => (typeof s[key] === "boolean" ? (s[key] as boolean) : byDefault);
const text = (s: Settings, key: string, byDefault: string): string => (typeof s[key] === "string" ? (s[key] as string) : byDefault);
const number = (s: Settings, key: string, byDefault: number): number => (typeof s[key] === "number" ? (s[key] as number) : byDefault);

/** A number that is saved when the person leaves the box or presses Enter; an empty or wrong one goes back to what was. */
function Figure({ label, value, min, max, busy, onSave }: { label: string; value: number; min: number; max: number; busy: boolean; onSave: (n: number) => void }) {
  const [typed, setTyped] = useState(String(value));
  useEffect(() => setTyped(String(value)), [value]);
  const done = () => { const n = Number(typed); if (typed.trim() !== "" && Number.isInteger(n) && n >= min && n <= max && n !== value) onSave(n); else setTyped(String(value)); };
  return <Field short label={label} labelHidden inputMode="numeric" value={typed} disabled={busy} onChange={setTyped} onBlur={done} onKeyDown={(e) => { if (e.key === "Enter") done(); }} />;
}

/** When the switch happens, and when it goes back. The values shown are the ones that apply: the engine's own until something is changed. */
export function FallbackRules({ settings, busy, save }: { settings: Settings; busy: boolean; save: Save }) {
  const early = on(settings, "retry.usageAwareFallback", false), wait = on(settings, "retry.waitForUsageReset", false);
  const back = text(settings, "retry.fallbackRevertPolicy", "cooldown-expiry") !== "never";
  return <>
    <Row title="Go on with the next model">
      <Select label="Go on with the next model" value={text(settings, "retry.fallbackOn", "any")} disabled={busy} onChange={(v) => void save("retry.fallbackOn", v)} choices={[{ id: "any", label: "whatever the reason" }, { id: "usage-limit", label: "only at a usage limit" }, { id: "except-usage-limit", label: "except at a usage limit" }]} />
    </Row>
    <Row title="Return to the first model" says="As soon as it works again."><Switch label="Return to the first model" on={back} disabled={busy} onChange={(v) => void save("retry.fallbackRevertPolicy", v ? null : "never")} /></Row>
    <Row title="Don't wait when a provider is too busy" says="Off: in the middle of a piece of work the same model is tried again first."><Switch label="Don't wait when a provider is too busy" on={on(settings, "retry.rateLimitWalksChain", false)} disabled={busy} onChange={(v) => void save("retry.rateLimitWalksChain", v || null)} /></Row>
    <Row title="Change before a limit is reached" says="For subscriptions that say how much is left."><Switch label="Change before a limit is reached" on={early} disabled={busy} onChange={(v) => void save("retry.usageAwareFallback", v || null)} /></Row>
    {early && <>
      <Row title="When less than this is left, in %"><Figure label="Percent left" value={number(settings, "retry.usageReservePct", 10)} min={1} max={99} busy={busy} onSave={(n) => void save("retry.usageReservePct", n)} /></Row>
      <Row title="And every account is that low"><Select label="When every account is that low" value={text(settings, "retry.usageReservePolicy", "confirm")} disabled={busy} onChange={(v) => void save("retry.usageReservePolicy", v)} choices={[{ id: "confirm", label: "ask me first" }, { id: "auto", label: "go on with the next model" }, { id: "fail-closed", label: "stop" }]} /></Row>
    </>}
    <Row title="Wait for a limit to end" says="When nothing else is left. It can be hours; Stop ends it."><Switch label="Wait for a limit to end" on={wait} disabled={busy} onChange={(v) => void save("retry.waitForUsageReset", v || null)} /></Row>
    <Row title="Longest wait otherwise, in minutes" says="If it would be longer, the chat stops and says why."><Figure label="Minutes to wait at most" value={Math.round(number(settings, "retry.maxDelayMs", 300_000) / 60_000)} min={1} max={1440} busy={busy} onSave={(n) => void save("retry.maxDelayMs", n * 60_000)} /></Row>
  </>;
}

/** The models of this app. `models`: the main one, one for each kind of work, and whole sets under a name. `order`: those that take over. */
export function ModelsPage({ part, onChanged }: { part: "models" | "order"; onChanged: () => void }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [models, setModels] = useState<ModelChoice[]>([]);
  const [main, setMain] = useState<string | null>(null);
  const [picked, setRole] = useState<string | null>(null);
  const [name, setTypedName] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(part === "order" ? "order" : null);
  const [busy, setBusy] = useState(false);
  const [looking, setLooking] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  /** Only the newest reading counts: one from before a save may answer after it. `unread`: what stands there as an error is that of the reading. */
  const turn = useRef(0), unread = useRef(false);
  const load = async () => {
    const at = ++turn.current, all = await Promise.all([settingOverrides(), listModels(), sessionView().catch(orElse(null, "without a chat no main model is known yet"))]).catch((e: unknown) => { if (at === turn.current) throw e; return null; });
    if (!all || at !== turn.current) return;
    const [s, m, v] = all;
    setSettings(s); setModels(m); setMain(v?.model && m.some((x) => idOf(x) === `${v.model!.provider}/${v.model!.id}`) ? `${v.model.provider}/${v.model.id}` : null);
  };
  const again = useAskAgain();
  useEffect(() => { void load().then(() => { if (unread.current) { unread.current = false; setSaid(null); } }, (e) => { unread.current = true; setSaid({ ok: false, text: String(e) }); }); }, [again]);
  const act = async (what: () => Promise<string>) => {
    unread.current = false; setBusy(true); setSaid(null);
    try { const ok = await what(); await load(); setSaid({ ok: true, text: ok }); } catch (e) { setSaid({ ok: false, text: String(e) }); await load().catch(quiet("the failure itself is said above")); } finally { setBusy(false); }
  };
  const save: Save = (key, value) => act(async () => { await changeSetting(key, value); return savedWords(key); });
  // The lists are read again first: another window, or a command typed in a chat, may have changed another one meanwhile.
  const change = (key: string, next: (now: Record<string, unknown>) => Record<string, unknown> | null) => act(async () => { await changeSetting(key, next(recordOf((await settingOverrides())[key]))); return savedWords(key); });
  const pick = async (id: string) => { const m = models.find((x) => idOf(x) === parts(id).model); if (!m) throw new Error(`${entryName(id, models).name} is not available with your accounts now.`); await chooseModel(m.provider, m.id); onChanged(); };

  if (!settings) return said ? <Notice kind="error" actions={<Button dense onClick={() => { setSaid(null); void load().catch((e) => setSaid({ ok: false, text: String(e) })); }}>Try again</Button>}>{said.text}</Notice> : <State kind="loading" title="Reading your models…" rows={3} />;
  const roles = recordOf(settings.modelRoles), chains = recordOf(settings["retry.fallbackChains"]), sets = setsOf(settings.modelPresets);
  const own = (r: string) => (typeof roles[r] === "string" ? parts(roles[r] as string).model : "");
  const toggle = (name: string) => () => setOpen(open === name ? null : name);
  const inOrder = ROLES.filter(([r]) => r !== "default");
  const odd = Object.keys(chains).filter((k) => k !== "web" && !ROLES.some(([r]) => r === k)); // the order of the search services stands on the page Web
  const used = listFor(chains, main), role = picked ?? used;
  const typed = setName(name);
  const saveSet = () => {
    if ("problem" in typed) { setSaid({ ok: false, text: typed.problem }); return; }
    if (!main) { setSaid({ ok: false, text: "Choose the main model first." }); return; }
    void change("modelPresets", (all) => ({ ...all, [typed.name]: { ...recordOf(all[typed.name]), modelRoles: rolesToSave(roles, main) } })).then(() => setTypedName(""));
  };
  const useSet = (set: { name: string; roles: Record<string, string> }) => act(async () => {
    if (set.roles.default) await pick(set.roles.default);
    const { default: _, ...others } = set.roles;
    const kept = recordOf((await settingOverrides()).modelRoles).default;
    const next = kept === undefined ? others : { ...others, default: kept };
    await changeSetting("modelRoles", Object.keys(next).length > 0 ? next : null);
    return `Now on the set ${set.name}. The main model changed in this chat; the others apply from the next chat you start.`;
  });

  const others = inOrder.filter(([r]) => own(r) !== "").length;
  const look = () => { setLooking(true); void act(async () => { await lookForModels(); return "The lists are up to date. New models are there from the next chat you start."; }).finally(() => setLooking(false)); };
  const said_ = busy ? <Notice>{looking ? "Looking for new models. This can take a few minutes." : "Saving…"}</Notice> : said && <Notice kind={said.ok ? "quiet" : "error"}>{said.text}</Notice>;
  if (part === "order") {
    const lists = [...ROLES.map(([r, label]) => ({ id: r, label: label === "Main" ? "Main model" : label, group: "Kinds of work", detail: chainOf(chains, r).length > 0 ? `${chainOf(chains, r).length} after it` : undefined })), ...odd.map((r) => ({ id: r, label: keyName(r, models), group: "Lists of their own", detail: `${chainOf(chains, r).length} after it` }))];
    return (
      <div className="k-stack" data-testid="order-page">
        <p className="k-lead">If the first can't answer, the next one goes on with the same work. Your chat's text then goes to that provider too.</p>
        <Fold title="Who goes on" note={open === "order" ? undefined : `${chainOf(chains, role).length} after the first`} open={open === "order"} onToggle={toggle("order")}>
          <Row title="For"><Select label="For" value={role} choices={lists} disabled={busy} onChange={setRole} /></Row>
          {role === "default" && used !== "default" && <p className="k-says">Not used now: the main model has a list of its own, “{keyName(used, models)}”.</p>}
          <Chain first={role === "default" ? main : ROLES.some(([r]) => r === role) ? own(role) || null : role} chain={chainOf(chains, role)} models={models} busy={busy} onChange={(chain) => void change("retry.fallbackChains", (now) => withChain(now, role, chain))} />
        </Fold>
        <Fold title="When it changes, and when it waits" open={open === "rules"} onToggle={toggle("rules")}><FallbackRules settings={settings} busy={busy} save={save} /></Fold>
        <div data-testid="models-said">{said_}</div>
      </div>
    );
  }
  return (
    <div className="k-stack" data-testid="models-page">
      {models.length === 0 && <Notice>No model is available yet. Sign in under Accounts first.</Notice>}
      <Row title="Main model" says="Answers you in the chat. New models are looked for only when you press."><Models label="Main model" models={models} value={main ?? ""} none="Choose a model" disabled={busy} onChange={(id) => id && void act(async () => { await pick(id); return "This chat now uses it, and so do new chats here."; })} /><Button quiet disabled={busy} onClick={look}>Look for new models</Button></Row>
      <Fold title="Other kinds of work" note={others > 0 ? `${others} chosen` : "chosen by itself"} open={open === "roles"} onToggle={toggle("roles")}>
        {inOrder.map(([r, label, what]) => (
          <Row key={r} dense title={label} says={what}><Models label={`Model for ${label}`} models={models} value={own(r)} none="Chosen by itself" disabled={busy} onChange={(id) => void change("modelRoles", (now) => { const { [r]: __, ...others } = now; const next = id ? { ...others, [r]: id } : others; return Object.keys(next).length > 0 ? next : null; })} /></Row>
        ))}
      </Fold>
      <Fold title="Saved sets" note={sets.length > 0 ? String(sets.length) : "none yet"} open={open === "sets"} onToggle={toggle("sets")}>
        <p className="k-says">Keep the models above under a name, for example Finance or Coding, and change them all at once.</p>
        {sets.map((s) => (
          <Row key={s.name} title={s.name} says={Object.entries(s.roles).map(([r, id]) => `${roleName(r)}: ${entryName(id, models).name}`).join(", ")}>
            {removing === s.name
              ? <><Button danger disabled={busy} onClick={() => { setRemoving(null); void change("modelPresets", (all) => { const { [s.name]: _, ...others } = all; return Object.keys(others).length > 0 ? others : null; }); }}>Remove {s.name}</Button><Button quiet onClick={() => setRemoving(null)}>Keep it</Button></>
              : <><Button disabled={busy} aria-label={`Use the set ${s.name}`} onClick={() => void useSet(s)}>Use</Button><Button quiet disabled={busy} aria-label={`Remove the set ${s.name}`} onClick={() => setRemoving(s.name)}>Remove</Button></>}
          </Row>
        ))}
        <form className="set-new" onSubmit={(e) => { e.preventDefault(); saveSet(); }}>
          <Field label="Name of the set" labelHidden placeholder="A name, for example Finance" value={name} disabled={busy} onChange={setTypedName} />
          <Button type="submit" disabled={busy || name.trim() === ""}>{!("problem" in typed) && sets.some((s) => s.name === typed.name) ? "Save over it" : "Save as a set"}</Button>
        </form>
      </Fold>
      <div data-testid="models-said">{said_}</div>
    </div>
  );
}
