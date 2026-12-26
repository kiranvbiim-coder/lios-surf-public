import { useState } from "react";
import { brand } from "../brand";
import { Field, Fold, Notice, Row, State, Switch } from "../kit/parts";
import { Select } from "../kit/Select";
import { modelChoices, useHelpers, useModels } from "./helpersHere";
import { OwnPage, useOwn, wrongAt } from "./shared";
import { type Settings, asRecord, helperNames, listShown, modelOf, recordShown, ticked, wayOf, withEntry } from "./settingsLogic";

const OFF = "task.disabledAgents", MODEL = "task.agentModelOverrides", SECOND = "task.agentAdvisor", HAND = "task.agentPrewalk";
/** The two things a helper can do with another model, and what a plain yes means. */
const WAYS = [
  { key: SECOND, title: "Second opinion", says: "Another model reads along and speaks up. It costs more.", yes: "Yes, by the Advisor model" },
  { key: HAND, title: "Hand over to a fast model", says: "It plans and begins on its own model; from the first change of a file on, the other one goes on.", yes: "Yes, to the Fast model" },
];
const changes = (now: Settings, name: string): string => [listShown(now[OFF], []).includes(name) && "Off", modelOf(recordShown(now[MODEL]), name) && "own model", ...WAYS.map((w) => wayOf(recordShown(now[w.key]), name) && w.title.toLowerCase())].filter(Boolean).join(", ");

/** A card for each helper: whether it is used, its model, a second opinion, and handing over. */
export function HelperCards() {
  const own = useOwn(), helpers = useHelpers(), models = useModels(), [find, setFind] = useState(""), [open, setOpen] = useState<string | null>(null);
  return (
    <OwnPage own={own} name="helper-cards" when="On or off holds from the next chat you start, the rest from the next helper that starts." lead="A helper does a part of the work beside the chat. What is not chosen here stays as the helper was made.">
      {(now) => {
        if (!helpers || !models) return <State kind="loading" title="Reading the helpers…" rows={4} />;
        const names = helperNames([...helpers.keys()], listShown(now[OFF], []), ...[MODEL, SECOND, HAND].map((k) => recordShown(now[k]))), words = find.trim().toLowerCase();
        const shown = names.filter((n) => `${n} ${helpers.get(n) ?? ""}`.toLowerCase().includes(words));
        if (names.length === 0) return <State kind="empty" title="No helper is known yet" />;
        return <>
          {names.length > 7 && <Field type="search" label="Find a helper" labelHidden placeholder="Find a helper" value={find} onChange={setFind} />}
          {shown.length === 0 && <p className="k-says" role="status">No helper is called so.</p>}
          <div>{shown.map((name) => {
            const at = (what: string) => `${name} ${what}`, model = modelOf(recordShown(now[MODEL]), name);
            return (
              <Fold key={name} title={brand(name)} note={changes(now, name) || undefined} open={open === name} onToggle={() => setOpen(open === name ? null : name)}>
                <p className="k-says">{helpers.has(name) ? brand(helpers.get(name)!) : "This helper is not found now. What is set for it is kept."}</p>
                <Row title="On" error={wrongAt(own, at("on"))}><Switch label={`Use the helper ${name}`} on={!listShown(now[OFF], []).includes(name)} onChange={(on) => own.change(at("on"), OFF, (raw, byDefault) => ticked(raw, byDefault, name, !on))} /></Row>
                <Row title="Model" error={wrongAt(own, at("model"))}><Select dense label={`Model of ${name}`} value={model} choices={modelChoices(models, model, [{ id: "", label: "As the helper was made" }])} onChange={(to) => own.change(at("model"), MODEL, (raw) => withEntry(raw, name, to || undefined))} /></Row>
                {WAYS.map((w) => {
                  const way = wayOf(recordShown(now[w.key]), name);
                  return <Row key={w.key} title={w.title} says={w.says} error={wrongAt(own, at(w.key))}><Select dense label={`${w.title}: ${name}`} value={way} choices={modelChoices(models, way, [{ id: "", label: "As the helper was made" }, { id: "on", label: w.yes }, { id: "off", label: "No" }])} onChange={(to) => own.change(at(w.key), w.key, (raw) => withEntry(asRecord(raw), name, to || undefined))} /></Row>;
                })}
              </Fold>
            );
          })}</div>
          {models.length === 0 && <Notice>Open a chat to choose from your models.</Notice>}
        </>;
      }}
    </OwnPage>
  );
}
