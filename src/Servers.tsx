import { ux } from "./uxText";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { brand } from "./brand";
import { mcpAdd, mcpRemove, mcpServers, mcpSetEnabled } from "./ipc";
import { groupServers, problemWith, type AddForm, type ServerRow, type ServerScope } from "./serversLogic";
import { type McpKey, type McpStatus, mcpAddProgram, mcpKeyClear, mcpKeySet, mcpKeys, mcpStatus } from "./mcpIpc";
import { addProblem, serverLine, toSettings } from "./mcpLogic";
import { Button, Card, Field, Fold, Notice, State, Switch, TextArea } from "./kit/parts";
import { Select } from "./kit/Select";
import { type Heard, clock, hear, heard } from "./lastAnswer";
import { Status } from "./pageParts";

const key = (r: { name: string; scope: ServerScope }) => `${r.name}:${r.scope}`;

/** The servers, grouped, each with an on/off switch and Remove (which asks once more). */
export function ServerList({ rows, onSwitch, onRemove, removing, state, extra }: { rows: ServerRow[]; onSwitch: (r: ServerRow, on: boolean) => void; onRemove: (r: ServerRow, sure: boolean) => void; removing: string | null; state?: (r: ServerRow) => ReactNode; extra?: (r: ServerRow) => ReactNode }) {
  if (rows.length === 0) return <State kind="empty" title="No servers of your own yet. Add one below." />;
  return (
    <>
      {groupServers(rows).map(([title, list]) => (
        <section key={title}>
          <h3>{title}</h3>
          {list.map((r) => (
            <div className="server-row p-row" key={key(r)}>
              <Switch label={`${r.name} is ${r.enabled ? "on" : "off"}`} on={r.enabled} onChange={(on) => onSwitch(r, on)} />
              <div className="p-main"><p className="p-name"><strong>{r.name}</strong> <span className="k-says" title={r.kind === "web" ? "Web address" : "Program on this computer"}>[{r.kind === "web" ? "http" : "stdio"}]</span></p>{state?.(r)}<code>{brand(r.detail)}</code>{extra?.(r)}</div>
              {removing === key(r)
                ? <span className="server-sure p-sure">Remove this server? <Button danger dense onClick={() => onRemove(r, true)}>Yes, remove</Button><Button quiet dense onClick={() => onRemove(r, false)}>Keep it</Button></span>
                : <Button quiet dense onClick={() => onRemove(r, false)}>Remove</Button>}
            </div>
          ))}
        </section>
      ))}
    </>
  );
}

/** The person's own tool servers (MCP): what is there, switch on or off, remove, and add a program or a web address. */
export function ServersScreen({ projectId }: { projectId: string | null }) {
  const [rows, setRows] = useState<ServerRow[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null), [unread, setUnread] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [form, setForm] = useState<AddForm>({ name: "", kind: "program", what: "" });
  const [scope, setScope] = useState<ServerScope>("user");
  const [done, setDone] = useState<string | null>(null);
  const [status, setStatus] = useState<Record<string, Heard<McpStatus> | null>>({});
  const [keyViews, setKeyViews] = useState<Record<string, McpKey[] | null>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [settings, setSettings] = useState(""), [keyNames, setKeyNames] = useState("");
  const check = useCallback((r: ServerRow) => {
    if (!projectId) return;
    const got = (said: McpStatus) => setStatus((m) => ({ ...m, [key(r)]: hear(`server ${projectId} ${key(r)}`, said) }));
    setStatus((m) => ({ ...m, [key(r)]: null }));
    void mcpKeys(projectId, r.scope, r.name).then((k) => setKeyViews((m) => ({ ...m, [key(r)]: k })), () => setKeyViews((m) => ({ ...m, [key(r)]: null })));
    void mcpStatus(projectId, r.scope, r.name).then(got, (e) => got({ name: r.name, state: "broken", tools: [], problem: String(e), missingKeys: [] }));
  }, [projectId]);
  const load = useCallback(() => { if (projectId) void mcpServers(projectId).then((all) => { setUnread(null); setRows(all); }, (e) => setUnread(String(e))); }, [projectId]);
  useEffect(load, [load]);
  useEffect(() => { rows?.forEach(check); }, [rows, check]);
  const saveKey = (r: ServerRow, k: string) => {
    const id = `${key(r)}/${k}`, value = drafts[id] ?? "";
    setDrafts(({ [id]: _typed, ...rest }) => rest); // the typed text leaves the page at once; only the host keeps it
    setProblem(null);
    void mcpKeySet(projectId!, r.scope, r.name, k, value).then(() => check(r), (e) => setProblem(String(e).replace(/^Error:\s*/, "").split(value).join("")));
  };
  // What it says now; while it is asked again, what it said last stands beside it with its time.
  const state = (r: ServerRow) => {
    const now = status[key(r)] ?? null, st = now?.said ?? null, before = now ?? heard<McpStatus>(`server ${projectId} ${key(r)}`);
    return <p className="p-answer"><Status tone={!r.enabled ? "warn" : st?.state === "ok" ? "ok" : !st || st.state === "web" || st.state === "off" ? "off" : "bad"} data-testid={`status-${r.name}`}>{r.enabled ? serverLine(st) : "inactive"}</Status>
      {r.enabled && before && before.said.state !== "web" && before.said.state !== "off" && <span className="k-says" data-added="">{now ? `answered at ${clock(before.at)}` : `last answer at ${clock(before.at)}: ${serverLine(before.said)}`}</span>}
      {r.enabled && r.kind !== "web" && <span data-added=""><Button quiet dense disabled={!now} aria-label={`Ask ${r.name} again`} onClick={() => check(r)}>Ask again</Button></span>}</p>;
  };
  const extra = (r: ServerRow) => {
    const st = status[key(r)]?.said ?? null, keys = keyViews[key(r)] ?? [];
    return (
      <>
        {st?.state === "ok" && st.tools.length > 0 && <div className="mcp-tools"><Fold title="Tools it gives the AI">{st.tools.map((t) => <code key={t}>{t}</code>)}</Fold></div>}
        {keyViews[key(r)] === null && <p className="k-says" role="status">{ux.keysUnread}</p>}
        {keys.map((k) => (
          <div key={k.id} className="mcp-key p-key" data-testid={`key-${r.name}-${k.id}`}>
            {k.set ? <><span className="p-main"><strong>{k.id}</strong><Status tone="ok">Saved in your computer's password store. LiOS can use it but cannot show it again.</Status></span><Button dense onClick={() => void mcpKeyClear(projectId!, r.scope, r.name, k.id).then(() => check(r), (e) => setProblem(String(e)))}>Remove key</Button></>
              : <><Field type="password" label={k.id} aria-label={`Key ${k.id} for ${r.name}`} placeholder="Paste the key here" value={drafts[`${key(r)}/${k.id}`] ?? ""} onChange={(v) => setDrafts((d) => ({ ...d, [`${key(r)}/${k.id}`]: v }))} /><Button disabled={!(drafts[`${key(r)}/${k.id}`] ?? "").trim()} onClick={() => saveKey(r, k.id)}>Save key</Button></>}
          </div>
        ))}
      </>
    );
  };
  if (!projectId) return <State kind="empty" title="Open a workspace first: servers are kept with it." />;
  const act = (p: Promise<unknown>, said?: string) => { setProblem(null); setDone(null); void p.then(() => { if (said) setDone(said); load(); }, (e) => setProblem(String(e))); };
  const bad = form.name || form.what ? problemWith(form) : null;
  const env = form.kind === "program" ? toSettings(settings) : null;
  const names = form.kind === "program" ? keyNames.split(/[\n,]/).map((k) => k.trim()).filter(Boolean) : [];
  const extraBad = env && "problem" in env ? env.problem : addProblem(names);
  return (
    <div data-testid="servers" className="servers k-stack">
      <p className="k-lead">Your own tool servers: programs or web addresses that give the AI more tools. A new or switched server takes effect in your next chat. Suites are on the Suites screen.</p>
      {problem && <Notice kind="error">{brand(problem)}</Notice>}
      {done && <Notice>{done}</Notice>}
      {unread && <Notice kind="error" actions={<Button dense onClick={load}>Try again</Button>}>Your servers could not be read. {brand(unread)}</Notice>}
      {rows === null ? !unread && <State kind="loading" title="Loading…" rows={3} /> : (
        <ServerList rows={rows} removing={removing} state={state} extra={extra}
          onSwitch={(r, on) => act(mcpSetEnabled(projectId, r.scope, r.name, on))}
          onRemove={(r, sure) => { if (sure) { setRemoving(null); act(mcpRemove(projectId, r.scope, r.name), `${r.name} was removed.`); } else setRemoving(removing === key(r) ? null : key(r)); }} />
      )}
      <Card title="Add a server">
      <form className="server-add" onSubmit={(e) => { e.preventDefault(); if (bad || extraBad || !form.name) return; const extras = form.kind === "program" && (settings.trim() || keyNames.trim()); act(extras && env && "ok" in env ? mcpAddProgram(projectId, scope, form.name, form.what.trim(), env.ok, names) : mcpAdd(projectId, scope, form.kind, form.name, form.what.trim()), `${form.name} was added.${names.length ? " Paste its key below to switch it on." : ""}`); setForm({ name: "", kind: "program", what: "" }); setSettings(""); setKeyNames(""); }}>
        <Field label="Name" value={form.name} onChange={(name) => setForm({ ...form, name })} />
        <Pick label="Kind"><Select label="Kind" value={form.kind} choices={KINDS} onChange={(kind) => setForm({ ...form, kind: kind as AddForm["kind"], what: "" })} /></Pick>
        <Field label={form.kind === "web" ? "Address" : "Command"} value={form.what} placeholder={form.kind === "web" ? "https://example.com/mcp" : "npx -y some-server"} onChange={(what) => setForm({ ...form, what })} />
        <Pick label="Keep it for"><Select label="Keep it for" value={scope} choices={SCOPES} onChange={(v) => setScope(v as ServerScope)} /></Pick>
        {form.kind === "program" && (
          <>
            <TextArea label="Settings, one per line (not secret)" value={settings} rows={2} placeholder="REGION=eu-west-1" onChange={setSettings} />
            <TextArea label="Keys it needs, one name per line" value={keyNames} rows={2} placeholder="NOTES_API_KEY" onChange={setKeyNames} />
            <p className="k-says">Keys are never typed here. Name them; after you add the server a password field appears for each, and the key goes to your computer's password store only.</p>
          </>
        )}
        {(bad || extraBad) && <p className="k-wrong" role="alert">{bad ?? extraBad}</p>}
        <div className="k-actions"><Button type="submit" ink disabled={!!bad || !!extraBad || !form.name || !form.what.trim()}>Add</Button></div>
      </form>
      </Card>
    </div>
  );
}

const KINDS = [{ id: "program", label: "Program on this computer" }, { id: "web", label: "Web address" }];
const SCOPES = [{ id: "user", label: "All my projects" }, { id: "project", label: "This project only" }];
/** A list with its name over it, as a field has. */
const Pick = ({ label, children }: { label: string; children: ReactNode }) => <div className="k-field"><span className="p-label" aria-hidden="true">{label}</span>{children}</div>;
