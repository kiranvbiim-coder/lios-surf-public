import { useState } from "react";
import { brand } from "../brand";
import { Field, Fold, Row, State } from "../kit/parts";
import { Select } from "../kit/Select";
import { useHelpers } from "./helpersHere";
import { OwnPage, useOwn, wrongAt } from "./shared";
import { type Settings, helperNames, modelOf, recordShown, speedChoices, withEntry } from "./settingsLogic";

const EACH = "task.agentServiceTierOverrides";
/** The providers that have more than one speed. */
const PROVIDERS: [string, string][] = [["tier.openai", "OpenAI and ChatGPT"], ["tier.anthropic", "Claude"], ["tier.google", "Google"], ["tier.devin", "Devin"]];
const SAME = { id: "inherit", label: "Like the chat" };

/** How fast an answer is wanted, and what it may cost: by provider and by helper. */
export function SpeedAndPrice() {
  const own = useOwn(), helpers = useHelpers(), [find, setFind] = useState("");
  const row = (now: Settings, key: string, title: string, first?: typeof SAME) => {
    const def = own.defs[key]; if (!def) return null;
    const speed = String(now[key] ?? def.default);
    return <Row key={key} title={title} error={wrongAt(own, key)}><Select dense label={`Speed: ${title}`} value={speed} choices={speedChoices(def.options ?? [], speed, first)} onChange={(to) => own.change(key, key, () => to)} /></Row>;
  };
  return (
    <OwnPage own={own} name="speed-price" when="It holds at once in the open chat; for helpers, from the next one that starts." lead="Fast answers sooner and costs more. Cheap can take much longer. Where a model has no such speed, it answers as usual.">
      {(now) => {
        const each = recordShown(now[EACH]), all = own.defs[EACH] && helpers ? helperNames([...helpers.keys()], each) : [], words = find.trim().toLowerCase(), set = Object.keys(each).length;
        return <>
          <section><h3>By provider</h3>{PROVIDERS.map(([key, name]) => row(now, key, name))}</section>
          <section><h3>Beside the chat</h3>{row(now, "tier.subagent", "All helpers", SAME)}{row(now, "tier.advisor", "Second opinion", SAME)}</section>
          {!helpers ? <State kind="loading" title="Reading the helpers…" rows={2} /> : all.length > 0 && <Fold title="A helper on its own" note={set > 0 ? `${set} chosen` : "like all helpers"}>
            {all.length > 7 && <Field type="search" label="Find a helper" labelHidden placeholder="Find a helper" value={find} onChange={setFind} />}
            {all.filter((n) => n.toLowerCase().includes(words)).map((name) => {
              const speed = modelOf(each, name);
              return <Row key={name} dense title={brand(name)} error={wrongAt(own, `helper ${name}`)}><Select dense label={`Speed of ${name}`} value={speed} choices={[...speedChoices(["none", "priority", "flex"], speed === "inherit" ? "" : speed, { id: "", label: "Like all helpers" }), ...(speed === "inherit" ? [SAME] : [])]} onChange={(to) => own.change(`helper ${name}`, EACH, (raw) => withEntry(raw, name, to || undefined))} /></Row>;
            })}
          </Fold>}
        </>;
      }}
    </OwnPage>
  );
}
