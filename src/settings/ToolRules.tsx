import { useState } from "react";
import { brand } from "../brand";
import { engineCommand } from "../ipc";
import { Field, Notice, Row } from "../kit/parts";
import { Select } from "../kit/Select";
import { plainTool } from "../steps";
import { OwnPage, useAlso, useOwn, wrongAt } from "./shared";
import { TOOLS, otherTools, recordShown, ruleChoices, ruleOf, withRule } from "./settingsLogic";

const KEY = "tools.approval";
/** The tools the open chat has, by name; Suites and tool servers bring their own. */
const ofChat = async (): Promise<string[]> => (((await engineCommand("get_state")) as { dumpTools?: { name?: unknown }[] } | null)?.dumpTools ?? []).map((t) => t.name).filter((n): n is string => typeof n === "string");

/** What the AI may do with each of its tools. */
export function ToolRules() {
  const own = useOwn(), more = useAlso(ofChat, [], "without a chat only its own tools are listed"), [find, setFind] = useState("");
  return (
    <OwnPage own={own} name="tool-rules" when="It holds at once, in the open chat too." lead="The general choice is the one under the message box. A rule here goes before it, for one tool.">
      {(now) => {
        const rules = recordShown(now[KEY]), words = find.trim().toLowerCase();
        const groups = [...TOOLS, ["Suites, tool servers and others", otherTools(rules, more ?? []).map((t) => [t, brand(plainTool(t))] as [string, string])] as (typeof TOOLS)[number]]
          .map(([group, tools]) => [group, tools.filter(([id, name]) => `${id} ${name} ${group}`.toLowerCase().includes(words))] as const).filter(([, tools]) => tools.length > 0);
        return <>
          <Notice>“Always ask” shows you a question first. While the AI acts on its own, nobody is asked: only “Never” stops a tool then. A helper cannot ask you, so “Always ask” stops it too.</Notice>
          <Field type="search" label="Find a tool" labelHidden placeholder="Find a tool" value={find} onChange={setFind} />
          {groups.length === 0 && <p className="k-says" role="status">No tool is called so.</p>}
          {groups.map(([group, tools]) => (
            <section key={group}>
              <h3>{group}</h3>
              {tools.map(([id, name]) => {
                const rule = ruleOf(rules, id);
                return <Row key={id} title={name} says={id === name ? undefined : <code>{brand(id)}</code>} error={wrongAt(own, id)}><Select dense label={`Rule for: ${name}`} value={rule} choices={ruleChoices(rule)} onChange={(to) => own.change(id, KEY, (raw) => withRule(raw, id, to))} /></Row>;
              })}
            </section>
          ))}
        </>;
      }}
    </OwnPage>
  );
}
