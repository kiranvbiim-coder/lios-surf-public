import { useState } from "react";
import { ROLES, idOf, keyName, providerName, roleName } from "../fallbackLogic";
import { Button, Field, Fold, Notice, State, Tick } from "../kit/parts";
import { useModels } from "./helpersHere";
import { OrderedTicks, OwnPage, Wrong, useOwn } from "./shared";
import { asList, besideModels, entryText, listShown, modelTicked, namesModel, providersOf, same, stepped, ticked } from "./settingsLogic";

const OFF = "disabledProviders", ONLY = "enabledModels", FIRST = "modelProviderOrder", TURNS = "cycleOrder";
/** So many models are drawn; the rest is found by typing. */
const DRAWN = 60;

/** Which providers and models the AI may use, and which come first. */
export function ProvidersAndModels() {
  const own = useOwn(), models = useModels(), [find, setFind] = useState("");
  return (
    <OwnPage own={own} name="providers-models" when="It holds at once, in the open chat too." lead="Leave everything as it is to use all you have signed in to.">
      {(now) => {
        if (!models) return <State kind="loading" title="Reading your models…" rows={4} />;
        const list = (key: string) => listShown(now[key], own.defs[key]?.default), off = list(OFF), only = list(ONLY), first = list(FIRST), turns = list(TURNS);
        const providers = providersOf(models, off, first), words = find.trim().toLowerCase(), beside = besideModels(only, models);
        const found = models.filter((m) => `${m.name} ${idOf(m)} ${providerName(m.provider)}`.toLowerCase().includes(words)).sort((a, b) => Number(namesModel(only, idOf(b))) - Number(namesModel(only, idOf(a)))), unused = off.filter((x) => typeof x === "string").length, used = off.length === 0 ? "all" : unused === 0 ? "not all" : `${unused} not used`;
        const provider = (id: unknown) => (typeof id === "string" ? { name: providerName(id) } : null);
        return <>
          {models.length === 0 && <Notice>Open a chat to see your models.</Notice>}
          <Fold title="Providers in use" note={used} start>
            {providers.map((id) => <Tick key={id} on={!off.includes(id)} onChange={(on) => own.change(OFF, OFF, (raw, d) => ticked(raw, d, id, !on))}>{providerName(id)}</Tick>)}
            {off.filter((x) => typeof x !== "string").map((x, i) => <p key={i} className="k-says">Not used. {entryText(x)}. It stays as it is.</p>)}
            <Wrong own={own} at={OFF} />
          </Fold>
          <Fold title="Models for “Next model”" note={only.length === 0 ? "all" : `${only.length} chosen`}>
            <p className="k-says">None ticked: it goes through all of them. You can still choose any model yourself.</p>
            {models.length > 7 && <Field type="search" label="Find a model" labelHidden placeholder="Find a model" value={find} onChange={setFind} />}
            {found.slice(0, DRAWN).map((m) => <Tick key={idOf(m)} on={namesModel(only, idOf(m))} onChange={(on) => own.change(ONLY, ONLY, (raw) => modelTicked(raw, idOf(m), on))}>{`${m.name}, ${providerName(m.provider)}`}</Tick>)}
            {found.length > DRAWN && <p className="k-says">{found.length - DRAWN} more. Type to find one.</p>}
            {beside.length > 0 && <ul className="chain" aria-label="Also in this list">{beside.map((x, i) => {
              const name = typeof x === "string" ? keyName(x, models) : entryText(x);
              return <li key={i}><span className="chain-name">{name}{typeof x !== "string" && <small>It stays as it is.</small>}</span>{typeof x === "string" && <Button dense quiet aria-label={`Take ${name} out`} onClick={() => own.change(ONLY, ONLY, (raw) => asList(raw, []).filter((y) => !same(y, x)))}>Take out</Button>}</li>;
            })}</ul>}
            <Wrong own={own} at={ONLY} />
          </Fold>
          <Fold title="Which provider first" note={first.length === 0 ? "by itself" : `${first.length} in order`}>
            <p className="k-says">Where several providers have the same model, the first one here is taken.</p>
            <OrderedTicks label="Providers in order" items={first} more={providers.filter((id) => !first.includes(id))} text={provider} onTick={(id, on) => own.change(FIRST, FIRST, (raw, d) => ticked(raw, d, id, on))} onMove={(x, by) => own.change(FIRST, FIRST, (raw, d) => stepped(raw, d, x, by))} />
            <Wrong own={own} at={FIRST} />
          </Fold>
          <Fold title="For the model keys" note={`${turns.length} in order`}>
            <p className="k-says">The keys that change the model go through these kinds of work. Which model does each is chosen under Models.</p>
            <OrderedTicks label="Kinds of work in order" items={turns} more={ROLES.map(([r]) => r).filter((r) => !turns.includes(r))} text={(r) => (ROLES.some((x) => x[0] === r) ? { name: roleName(r as string) } : null)} onTick={(id, on) => own.change(TURNS, TURNS, (raw, d) => ticked(raw, d, id, on, 1))} onMove={(x, by) => own.change(TURNS, TURNS, (raw, d) => stepped(raw, d, x, by))} />
            <Wrong own={own} at={TURNS} />
          </Fold>
        </>;
      }}
    </OwnPage>
  );
}
