import { useEffect, useRef, useState } from "react";
import { brand } from "./brand";
import { bringSetting, type BroughtSetting, type OtherSetting, otherSettings, otherSettingsPrograms, type SettingKind } from "./ipc";
import { Badge, Button, Card, Field, Notice, Row, State } from "./kit/parts";
import { Asks } from "./pageParts";

const NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex", terminal: "The AI program in your terminal" };
const KINDS: readonly { kind: SettingKind; title: string }[] = [{ kind: "instructions", title: "Instructions" }, { kind: "skill", title: "Skills" }, { kind: "command", title: "Commands" }, { kind: "server", title: "Tool servers" }];
const SHOWN = 20, id = (s: { kind: SettingKind; name: string }) => `${s.kind} ${s.name}`;
/** A command in a folder (`git/ship`) is typed by its last name. */
const typed = (name: string) => name.split("/").at(-1);

/** What the press will do, said before it. What a tool server or a skill can start is shown in full. */
function Before({ s, from }: { s: OtherSetting; from: string }) {
  const line = s.runs.map((r) => <code key={r}>{r}</code>);
  return <>
    {s.kind !== "server" && s.says && <p><strong>{brand(s.says)}</strong></p>}
    {s.kind === "instructions" && <p>Add what stands in {s.name} of {from} to your own instructions here? The AI reads it at the start of every new chat.</p>}
    {s.kind === "command" && <p>Copy this command? When you type /{typed(s.name)} in a chat, what stands in it is sent to the AI.</p>}
    {s.kind === "skill" && <><p>Copy the skill {s.name}? The AI can use it in your new chats.{line.length > 0 && " It has programs in it, which the AI could run on your computer:"}</p>{line}</>}
    {s.kind === "server" && (line.length ? <><p>Add this tool server? {s.off ? "It comes switched off. When it is on," : s.keys.length ? "When its keys are entered," : "From then on"} this program is started on your computer with your chats:</p>{line}</> : <p>Add this tool server? {s.off ? "It comes switched off. When it is on," : "From then on"} the AI can send things to {s.says} and ask it.</p>)}
    <Missing s={s} />
    {s.kind !== "server" && <p>Keys and passwords in it are hidden in the copy.</p>}
  </>;
}

/** What did not come along, by name. */
const Missing = ({ s }: { s: Pick<OtherSetting, "keys" | "leftOut" | "off"> }) => <>
  {s.keys.length > 0 && <p>Its keys are not copied. You enter {s.keys.length === 1 ? "this one" : "these"} again under Tool servers: <strong>{s.keys.join(", ")}</strong>.</p>}
  {s.leftOut.length > 0 && <p>Not copied, and there is no place for it here yet: {s.leftOut.join("; ")}.{s.off && " Without it the server may not work, so it stays off until you switch it on."}</p>}
</>;

/** Instructions, skills, commands and tool servers of other AI programs on this computer: looked for when asked, brought over one by one, theirs stay as they are. */
export function BringSettings({ onServers }: { onServers: () => void }) {
  const [there, setThere] = useState<string[] | null>(null), [problem, setProblem] = useState<string | null>(null), [from, setFrom] = useState<string | null>(null), [list, setList] = useState<OtherSetting[] | null>(null);
  const [find, setFind] = useState(""), [most, setMost] = useState<Partial<Record<SettingKind, number>>>({}), [asking, setAsking] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [done, setDone] = useState<Record<string, BroughtSetting>>({});
  const asked = useRef<string | null>(null), said = (e: unknown) => setProblem(String(e).replace(/^Error: /, ""));
  useEffect(() => { void otherSettingsPrograms().then(setThere, said); }, []);
  const look = (source: string) => {
    asked.current = source; setAsking(null); setFrom(source); setList(null); setProblem(null); setFind(""); setMost({}); setDone({});
    void otherSettings(source).then((l) => { if (asked.current === source) setList(l); }, (e) => { if (asked.current === source) { said(e); setFrom(null); } });
  };
  const bring = async (s: OtherSetting) => {
    const source = from!;
    setAsking(null); setBusy(id(s)); setProblem(null);
    try { const got = await bringSetting(source, s.kind, s.name); if (asked.current === source) setDone((d) => ({ ...d, [id(s)]: got })); } catch (e) { said(e); } finally { setBusy(null); }
  };
  const name = from ? NAMES[from] ?? from : "", words = find.toLowerCase().split(/\s+/).filter(Boolean), fits = (list ?? []).filter((s) => words.every((w) => `${s.name} ${s.says}`.toLowerCase().includes(w)));
  if (there?.length === 0) return null; // the part about chats says which programs were looked for
  return (
    <div className="k-stack" data-added="" data-testid="bring-settings">
      <p className="k-lead">Bring over what you told another AI program: its instructions, skills, commands and tool servers. Each comes only when you press it, and the other program keeps its own.</p>
      {there === null && !problem && <State kind="loading" title="Looking which programs there are…" rows={2} />}
      {there !== null && <Card title="Instructions, skills and tools of other programs">{there.map((source) => <Row key={source} title={NAMES[source] ?? source}><Button dense aria-label={`Show what it was told: ${NAMES[source] ?? source}`} aria-pressed={from === source} busy={from === source && list === null} onClick={() => look(source)}>Show what it was told</Button></Row>)}</Card>}
      {there !== null && <p className="k-says">Their look and their choice of AI model are not brought: the names there mean nothing here.</p>}
      {problem && <Notice kind="error">{brand(problem)}</Notice>}
      {from && list?.length === 0 && <State kind="empty" title="Nothing to bring over" says={`${name} has no instructions, skills, commands or tool servers of yours.`} />}
      {from && list && list.length > 0 && <>
        {list.length > 12 && <Field label="Find a setting" labelHidden placeholder="Find by name" value={find} onChange={(v) => { setFind(v); setMost({}); }} />}
        {fits.length === 0 && <p className="k-says" role="status">Nothing here has that in its name.</p>}
        {KINDS.map(({ kind, title }) => ({ kind, title, all: fits.filter((s) => s.kind === kind) })).filter((g) => g.all.length > 0).map(({ kind, title, all }) => <Card key={kind} title={all.length > 1 ? `${title}, ${all.length}` : title}>
          {all.slice(0, most[kind] ?? SHOWN).map((s) => { const at = id(s), got = done[at]; return <div key={at} className="setting-row">
            <Row title={<span className="ellipsis" title={s.name}>{kind === "command" ? `/${typed(s.name)}` : s.name}</span>} says={brand(s.says)}>
              {got ? <Badge kind="success">Brought over</Badge> : s.here ? <Badge>Already here</Badge> : s.blocked ? <Badge>Stays there</Badge> : <Button dense busy={busy === at} disabled={busy !== null} aria-label={`Bring it over: ${s.name}`} onClick={() => setAsking(at)}>Bring it over</Button>}
            </Row>
            {s.blocked && <p className="k-says">{brand(s.blocked)}</p>}
            {asking === at && <Asks label={`Bring over ${s.name}`} answers={<><Button dense ink onClick={() => void bring(s)}>{kind === "server" && !s.off && !s.keys.length ? "Yes, add and start it" : "Yes, bring it over"}</Button><Button dense quiet autoFocus onClick={() => setAsking(null)}>Not now</Button></>}><Before s={s} from={name} /></Asks>}
            {got && (got.hidden || got.keys.length > 0 || got.leftOut.length > 0) && <Notice actions={kind === "server" && <Button dense onClick={onServers}>{got.keys.length ? "Enter its keys" : "Open Tool servers"}</Button>}>
              {got.hidden && <p>Something in it looked like a key or a password. It is hidden in the copy.</p>}<Missing s={got} />
            </Notice>}
          </div>; })}
          {all.length > (most[kind] ?? SHOWN) && <Button aria-label={`Show more: ${title}`} onClick={() => setMost({ ...most, [kind]: (most[kind] ?? SHOWN) + SHOWN })}>Show more</Button>}
        </Card>)}
        <p className="k-says">Skills, commands and instructions are there in your next chat. Tool servers that {name} keeps for one folder only are not in this list.</p>
      </>}
    </div>
  );
}
