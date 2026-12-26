import { useState } from "react";
import { Button, Field, Fold, Notice, Row, Switch } from "../kit/parts";
import { Select } from "../kit/Select";
import { Asks } from "../pageParts";
import { type Own, OrderedTicks, OwnPage, Wrong, useOwn, wrongAt } from "./shared";
import { HIDDEN, keyOwners, listShown, offered, recordShown, serviceName, stepped, ticked, toldValue, withTold } from "./settingsLogic";
import { SERVICES, type Told } from "./pictureServices";

const ON = "images.urls.enabled", WAYS = "images.urls.backends", TOLD = "images.urls.options", KEYS = "images.urls.credentials";
const name = (service: string, label: string) => `${label}, ${serviceName(service)}`;

/** One thing a service is told, in the control that fits it. */
function ToldBox({ own, service, of: [key, label, kind, needed, byDefault, choices], value }: { own: Own; service: string; of: Told; value: unknown }) {
  const at = `told ${service} ${key}`, shown = value ?? byDefault, [typed, setTyped] = useState<string | null>(null);
  const save = (next: unknown) => own.change(at, TOLD, (raw) => withTold(raw, service, key, next));
  const title = needed ? `${label} (needed)` : label, odd = value !== undefined && typeof value === "object";
  if (odd) return <Row title={label}><span>Not understood here. It stays as it is.</span></Row>;
  if (kind === "boolean") return <Row title={title} error={wrongAt(own, at)}><Switch label={name(service, label)} on={shown === true} onChange={save} /></Row>;
  if (kind === "select") return <Row title={title} error={wrongAt(own, at)}><Select dense label={name(service, label)} value={shown === null ? null : String(shown)} choices={[...new Set([...(choices ?? []), ...(shown === null ? [] : [String(shown)])])].map((id) => ({ id, label: id }))} onChange={save} /></Row>;
  const leave = () => { if (typed === null) return; const next = toldValue(kind, typed); setTyped(null); if (next === undefined) own.fail(at, "Write a number."); else if (next !== (shown ?? "")) save(next); };
  return <Field label={title} aria-label={name(service, label)} spellCheck={false} inputMode={kind === "number" ? "numeric" : undefined} value={typed ?? String(shown ?? "")} onChange={setTyped} onBlur={leave} onKeyDown={(e) => { if (e.key === "Enter") leave(); }} error={wrongAt(own, at)} />;
}

/** Pictures go to the AI as links instead of inside the message. */
export function PictureLinks() {
  const own = useOwn(), [asking, setAsking] = useState(false);
  return (
    <OwnPage own={own} name="picture-links" when="It holds at once, in the open chat too." lead="Long chats with many pictures get smaller this way. If no service takes a picture, it goes inside the message as before.">
      {(now) => {
        const byDefault = own.defs[WAYS]?.default, ways = listShown(now[WAYS], byDefault), told = recordShown(now[TOLD]), on = (now[ON] ?? own.defs[ON]?.default) === true;
        const others = offered().filter((id) => !ways.includes(id)), owners = keyOwners(now[KEYS]), usual = listShown(byDefault, []);
        const text = (id: unknown) => (typeof id === "string" && id in SERVICES ? { name: serviceName(id) } : null);
        const needs = (id: string) => {
          const [, tells] = SERVICES[id]; if (tells.length === 0) return null;
          return <Fold key={id} title={`Set up ${serviceName(id)}`}>
            {tells.map((t) => <ToldBox key={t[0]} own={own} service={id} of={t} value={recordShown(told[id])[t[0]]} />)}
          </Fold>;
        };
        const list = { text, onTick: (id: string, to: boolean) => own.change(WAYS, WAYS, (raw, d) => ticked(raw, d, id, to, 1)), onMove: (x: unknown, by: -1 | 1) => own.change(WAYS, WAYS, (raw, d) => stepped(raw, d, x, by)) };
        return <>
          <Notice kind="warning">Your pictures then go to an outside service first. Whoever has the link may be able to open the picture.</Notice>
          <Row title="Send pictures as links" error={wrongAt(own, ON)}><Switch label="Send pictures as links" on={on} onChange={(to) => own.change(ON, ON, () => to)} /></Row>
          <section>
            <h3>Services, tried from the first to the last</h3>
            <OrderedTicks label="Services in order" items={ways} more={others.filter((id) => usual.includes(id))} {...list} />
            <Wrong own={own} at={WAYS} />
            {ways.filter((id): id is string => text(id) !== null).map(needs)}
            <Fold title="More services" note={String(others.filter((id) => !usual.includes(id)).length)}><OrderedTicks label="More services" items={[]} more={others.filter((id) => !usual.includes(id))} {...list} /></Fold>
          </section>
          {owners && <section>
            <h3>Saved keys</h3>
            <Row title={owners.length > 0 ? owners.map(serviceName).join(", ") : "Keys of services"} error={wrongAt(own, KEYS)}><span>{HIDDEN}</span><Button dense quiet aria-label="Remove the saved keys" onClick={() => setAsking(true)}>Remove</Button></Row>
            {asking && <Asks label="Remove the saved keys" answers={<><Button dense danger onClick={() => { setAsking(false); own.change(KEYS, KEYS, () => null); }}>Remove them</Button><Button dense quiet onClick={() => setAsking(false)}>Keep them</Button></>}>They cannot be brought back, and this app does not take new ones. A service that needs its key stops working.</Asks>}
          </section>}
          <p className="k-says">Services that need a key are not offered: the key would stand unprotected in a settings file.</p>
        </>;
      }}
    </OwnPage>
  );
}
