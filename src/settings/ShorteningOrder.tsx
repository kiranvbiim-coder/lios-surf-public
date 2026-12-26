import { useState } from "react";
import { idOf, keyName } from "../fallbackLogic";
import { Field, Fold, IconButton, State } from "../kit/parts";
import { Select } from "../kit/Select";
import { modelChoices, useModels } from "./helpersHere";
import { type Own, OrderedTicks, OwnPage, Wrong, useOwn, wrongAt } from "./shared";
import { WAYS, limitOf, listShown, percentTyped, recordShown, stepped, ticked, withEntry } from "./settingsLogic";

const FULL = "compaction.methodOrder", BREAK = "compaction.idleMethodOrder", LIMITS = "compaction.modelThresholds";
/** What a model begins with when it gets a limit of its own. */
const USUAL = "80%";

/** At how much a model's chats are shortened. It is saved when the box is left or Enter is pressed. */
function Limit({ own, of, name, value }: { own: Own; of: string; name: string; value: unknown }) {
  const limit = limitOf(value), was = "percent" in limit ? String(limit.percent) : "", [typed, setTyped] = useState<string | null>(null);
  const leave = () => {
    if (typed === null) return;
    const next = percentTyped(typed); setTyped(null);
    if (typed.trim() === was) return;
    if (next === null) own.fail(of, "Write a number from 1 to 99."); else own.change(of, LIMITS, (raw) => withEntry(raw, of, next));
  };
  return (
    <li>
      <span className="chain-name">{name}<small>{"percent" in limit ? "Shorten at this % of what it can hold" : `Now ${limit.words}. A % here takes its place.`}</small></span>
      <Field short label={`Shorten ${name} at, in %`} labelHidden inputMode="decimal" value={typed ?? was} onChange={setTyped} onBlur={leave} onKeyDown={(e) => { if (e.key === "Enter") leave(); }} error={wrongAt(own, of)} />
      <IconButton icon="x" label={`Remove the limit of ${name}`} onClick={() => own.change(of, LIMITS, (raw) => withEntry(raw, of, undefined))} />
    </li>
  );
}

/** How a long chat is shortened, what is tried first, and when. */
export function ShorteningOrder() {
  const own = useOwn(), models = useModels();
  return (
    <OwnPage own={own} name="shortening" when="It holds at once, in the open chat too." lead="A chat that gets too long for the model is shortened, so the work can go on. If one way does not work, the next one is tried.">
      {(now) => {
        const order = (key: string, label: string, after: boolean) => {
          const items = listShown(now[key], own.defs[key]?.default);
          return <>
            <OrderedTicks label={label} items={items} more={WAYS.filter(([id, , , works]) => (works || !after) && !items.includes(id)).map(([id]) => id)}
              text={(id) => { const way = WAYS.find((w) => w[0] === id); return way ? { name: way[1], says: after && !way[3] ? "Not used after a break in this app." : way[2] } : null; }}
              onTick={(id, on) => own.change(key, key, (raw, d) => ticked(raw, d, id, on, 1))} onMove={(x, by) => own.change(key, key, (raw, d) => stepped(raw, d, x, by))} />
            <Wrong own={own} at={key} />
          </>;
        };
        const limits = recordShown(now[LIMITS]), free = (models ?? []).filter((m) => !Object.hasOwn(limits, idOf(m))), names = Object.keys(limits);
        return <>
          <section><h3>When a chat gets too long</h3>{order(FULL, "Ways, the first one first", false)}</section>
          <section><h3>When you come back after a break</h3>{order(BREAK, "Ways after a break, the first one first", true)}</section>
          <Fold title="A limit for one model" note={names.length > 0 ? String(names.length) : "none"} start={names.length > 0}>
            {names.length > 0 && <ul className="chain" aria-label="Limits by model">{names.map((of) => <Limit key={of} own={own} of={of} name={keyName(of, models ?? [])} value={limits[of]} />)}</ul>}
            {!models ? <State kind="loading" title="Reading your models…" rows={1} /> : free.length > 0 ? <Select inPlace label="Add a model" value={null} placeholder="Add a model" choices={modelChoices(free, "", [])} onChange={(id) => own.change(LIMITS, LIMITS, (raw) => withEntry(raw, id, USUAL))} /> : models.length === 0 && <p className="k-says">Open a chat to choose from your models.</p>}
            <Wrong own={own} at={LIMITS} />
          </Fold>
        </>;
      }}
    </OwnPage>
  );
}
