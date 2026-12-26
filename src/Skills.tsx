import { quiet } from "./failed";
import { useEffect, useMemo, useState } from "react";
import { type CommandChoice, type LoadedReport, type OutsideText, type OwnSkill, changeSetting, listCommands, loadedReport, outsideTexts, ownSkills, settingOverrides, skillAdd, skillRemove, switchOutsideText } from "./ipc";
import { open as chooseFolder } from "./dialog";
import { isSkillSwitchedOff, skillName, withSwitch } from "./skillsLogic";
import { Button, Field, Notice, Row, State, Switch } from "./kit/parts";
import { Select } from "./kit/Select";


/** Everything the AI can use: skills and commands by where they come from, and the switches for where skills are loaded from. */
export function SkillsScreen({ onUse, projectId = null }: { onUse: (name: string) => void; projectId?: string | null }) {
  const [rows, setRows] = useState<CommandChoice[] | null>(null);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<LoadedReport | "unread" | null>(null);
  const [own, setOwn] = useState<OwnSkill[]>([]);
  const [ignored, setIgnored] = useState<unknown>(undefined);
  const [note, setNote] = useState<string | null>(null);
  const [scope, setScope] = useState<"user" | "project">("user");
  const [removing, setRemoving] = useState<string | null>(null);
  const reload = () => { if (projectId) void ownSkills(projectId).then(setOwn, quiet("the list keeps what it showed")); void settingOverrides().then((o) => setIgnored(o["skills.ignoredSkills"]), quiet("the list keeps what it showed")); };
  useEffect(reload, [projectId]);
  const [texts, setTexts] = useState<OutsideText[] | null>(null), [turning, setTurning] = useState<string | null>(null), [textError, setTextError] = useState<string | null>(null);
  useEffect(() => {
    setTexts(null); setTextError(null);
    if (!projectId) return;
    let here = true;
    outsideTexts(projectId).then((t) => { if (here) setTexts(t); }, quiet("the files stand there without their switches"));
    return () => { here = false; };
  }, [projectId]);
  const turnText = (id: string, on: boolean) => {
    if (!projectId) return;
    setTurning(id); setTextError(null);
    void switchOutsideText(projectId, id, on).then(() => outsideTexts(projectId)).then(setTexts, (e) => setTextError(String(e))).finally(() => setTurning(null));
  };
  const fail = (e: unknown) => { setError(String(e)); setNote(null); };
  const switchSkill = (name: string, on: boolean) => { setError(null); void changeSetting("skills.ignoredSkills", withSwitch(ignored, name, on)).then(() => { setNote(`${name} is ${on ? "on" : "off"}. It changes in your next chat.`); reload(); }, fail); };
  const addSkill = async () => {
    if (!projectId) return;
    const chosen = await chooseFolder({ directory: true, multiple: false, title: "Choose a skill folder (it holds a SKILL.md file)" });
    if (typeof chosen !== "string") return;
    setError(null);
    skillAdd(projectId, scope, chosen).then((n) => { setNote(`${n} was added. It is offered from your next chat.`); reload(); void listCommands().then(setRows, quiet("the list keeps what it showed")); }, fail);
  };
  const [unread, setUnread] = useState<string | null>(null);
  const read = () => { setUnread(null); listCommands().then(setRows, (e) => setUnread(String(e))); };
  const ownKey = (s: { name: string; scope: string }) => `${s.name}:${s.scope}`;
  useEffect(() => {
    loadedReport().then(setLoaded, () => setLoaded("unread"));
    read();
  }, []);
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase(), out = new Map<string, CommandChoice[]>();
    for (const r of rows ?? []) {
      if (needle && !r.name.toLowerCase().includes(needle) && !(r.description ?? "").toLowerCase().includes(needle)) continue;
      (out.get(r.source || "other") ?? out.set(r.source || "other", []).get(r.source || "other")!).push(r);
    }
    return [...out.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rows, q]);
  // Where skills and commands come from, each source with the names it brings.
  if (!rows && unread) return <Notice kind="error" actions={<Button dense onClick={read}>Try again</Button>}>The list could not be read. {unread}</Notice>;
  if (!rows) return <State kind="loading" title="Loading…" rows={4} />;
  const again = () => { reload(); void listCommands().then(setRows, quiet("the list keeps what it showed")); };
  return (
    <div data-testid="skills" className="skills k-stack p-wide">
      <Field type="search" label={`Search ${rows.length} skills and commands`} labelHidden placeholder={`Search ${rows.length} skills and commands`} value={q} onChange={setQ} autoFocus />
      {error && <Notice kind="error">{error}</Notice>}
      {note && <Notice>{note}</Notice>}
      {projectId && (
        <div className="skill-add k-actions">
          <Button onClick={() => void addSkill()}>Add a skill from a folder…</Button>
          <Select label="Keep it for" value={scope} choices={SCOPES} onChange={(v) => setScope(v as "user" | "project")} />
        </div>
      )}
      <div className="skills-body">
        <div className="skills-list">
          {groups.length === 0 && <State kind="empty" title={rows.length === 0 ? "No skills or commands yet." : "Nothing matches."} />}
          {groups.map(([source, list]) => (
            <section key={source} id={`skills-${source}`}>
              <h3>{source} <span className="k-says">{list.length}</span></h3>
              {list.map((r) => {
                const name = skillName(r.name), off = name !== null && isSkillSwitchedOff(ignored, name);
                return (
                  <div className="skill-row p-row" key={`${source}${r.name}`}>
                    {name !== null && <Switch label={`${name} is ${off ? "off" : "on"}`} on={!off} onChange={(on) => switchSkill(name, on)} />}
                    <div className="p-main"><button type="button" className="skill-use" onClick={() => onUse(r.name)} title="Put this in the message box"><code>/{r.name}</code></button>
                      <p className="lib-desc" title={r.description ?? undefined}>{r.description ?? ""}</p></div>
                    {own.filter((s) => name === s.name).map((s) => removing === ownKey(s)
                      ? <span key={ownKey(s)} className="server-sure p-sure">Remove this skill? <Button danger dense onClick={() => { setRemoving(null); void skillRemove(projectId!, s.scope, s.name).then(() => { setNote(`${s.name} was removed.`); again(); }, fail); }}>Yes, remove</Button><Button quiet dense onClick={() => setRemoving(null)}>Keep it</Button></span>
                      : <Button key={ownKey(s)} quiet dense title={s.scope === "user" ? "Added by you, for all projects" : "Added by you, for this project"} onClick={() => setRemoving(ownKey(s))}>Remove</Button>)}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
        <aside className="skills-side">
          <h3>What the AI is given</h3>
          {!loaded && <p className="k-says">Reading what a new chat is sent…</p>}
          {loaded === "unread" && <p className="k-says" role="status">What a new chat is sent could not be read.</p>}
          {loaded && loaded !== "unread" && <>
            <p className="k-says">Instructions (read from the engine's own report):</p>
            {loaded.contextFiles.length === 0 && !texts?.length && <p className="k-says">None.</p>}
            {loaded.contextFiles.map((f) => f.fromOutside && texts ? null : f.fromOutside
              ? <Notice key={f.path} kind="warning"><code>{f.path}</code>, from outside this project and LiOS. It was written for another tool or by someone else; check you trust it.</Notice>
              : <p key={f.path} className="k-says"><code>{f.path}</code></p>)}
            {texts && texts.length > 0 && <div data-testid="outside-texts" data-added="">
              <p className="k-says">These come from outside this project and LiOS. They were written for another tool or by someone else; check you trust them.</p>
              {texts.map((t) => <OutsideRow key={t.id} text={t} busy={turning === t.id} onChange={(on) => turnText(t.id, on)} />)}
              <p className="k-says">Each switch is for this folder only. Holds from the next chat on.</p>
              {textError && <p className="k-wrong" role="alert">{textError}</p>}
            </div>}
            <p className="k-says">Tools from modules and other servers: {loaded.mcpTools.length === 0 ? "none" : loaded.mcpTools.length}</p>
            {loaded.mcpTools.slice(0, 12).map((t) => <code key={t} className="p-tool">{t}</code>)}
          </>}
          <h3>Where skills come from</h3>
          <p className="k-says">The AI is given every skill it finds: the ones you add here (for all your projects, or for one project), the ones kept in a project's own folders, and the ones that come with it. Switch any of them off with its switch. A change applies from your next chat.</p>
        </aside>
      </div>
    </div>
  );
}

/** Instruction files from outside the folder, with their switch. Those of one name share it, so every place it turns is named. */
export function OutsideRow({ text, busy, onChange }: { text: OutsideText; busy: boolean; onChange: (on: boolean) => void }) {
  const { places } = text;
  const names = places.filter((p) => !p.inside).map((p) => p.path).join(", ");
  return (
    <div data-added="">
      <Row title={places.map((p) => <span key={p.path} className="text-place"><code>{p.path}</code>{p.inside ? " (in this folder)" : ""}{text.on && !p.given ? " (not used: another file goes before it)" : ""}</span>)}>
        <Switch label={`${names} is ${text.on ? "on" : "off"}`} on={text.on} busy={busy} disabled={text.locked} onChange={onChange} />
      </Row>
      {places.length > 1 && <p className="k-says">They have the same name, so one switch turns all of them.</p>}
      {text.locked && <p className="k-says">It is off everywhere, by the setting disabledExtensions.</p>}
    </div>
  );
}

const SCOPES = [{ id: "user", label: "for all my projects" }, { id: "project", label: "for this project only" }];
