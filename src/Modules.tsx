import { namesHidden } from "./accountNames";
import { orElse, quiet } from "./failed";
import { useCallback, useEffect, useRef, useState } from "react";
import { ux } from "./uxText";
import { open as choose, save } from "./dialog";
import { brand } from "./brand";
import { humanErrorOr } from "./humanError";
import { CompanyList, ConnectCompany } from "./Company";
import { removedSentence } from "./suiteDirectory";
import { Directory } from "./Directory";
import { SuiteSecrets } from "./SuiteSecrets";
import { activityWords } from "./suiteActivity";
import { DirectorySettings } from "./DirectorySettings";
import { useDevView } from "./devView";
import { Badge, Button, Fold, Notice, State } from "./kit/parts";
import { Asks, Status } from "./pageParts";
import { type ConsentNeeded, type ModuleCall, type ModuleRow, type ModulesView, type ServerCheck, checkModuleServers, exportModuleData, getDeveloperAccess, importLicence, installModule, prepareModuleZip, finishModuleInstall, cancelModuleInstall, type Prepared, listModules, moduleActivity, rollbackModule, setModuleEnabled, suiteProviderConflict, swapSuiteProvider, type ProviderConflict, removeSuite, verifyModuleFiles, type LicenceState } from "./ipc";

/** Tool packs ("modules") the AI can use: what is installed, what each can reach, and add, switch off, check, go back, remove. */
export function ModulesScreen({ startWith }: { startWith?: "connect" }) {
  const dev = useDevView();
  const [connecting, setConnecting] = useState(startWith === "connect");
  const [companyKey, setCompanyKey] = useState(0);
  const [dirKey, setDirKey] = useState(0);
  const [view, setView] = useState<ModulesView | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // It stands at the top, and was often pressed for far below: what became of a press is brought into sight.
  const told = useRef<HTMLDivElement>(null);
  useEffect(() => { told.current?.scrollIntoView({ block: "nearest" }); }, [note, error]);
  const [checks, setChecks] = useState<Record<string, ServerCheck[] | "running">>({});
  const [sure, setSure] = useState<string | null>(null);
  /** What is added could not be read: that is said instead of showing none. */
  const [unread, setUnread] = useState<string | null>(null);
  const reload = useCallback(() => listModules().then((v) => { setUnread(null); setView(v); }, (e) => { setUnread(humanErrorOr(e, "Try again.")); setView((v) => v ?? { modules: [], problems: [] }); }), []);
  useEffect(() => { void reload(); }, [reload]);
  // Suites that cannot be on because another one already does the same job: the host's plain sentence and the swap. Looked up for every
  // Suite that is off and for every folder the host left out.
  const [conflicts, setConflicts] = useState<Record<string, ProviderConflict>>({});
  useEffect(() => {
    if (!view) return;
    const ids = [...view.modules.filter((m) => !m.enabled).map((m) => m.id), ...view.problems.map((p) => p.folder.split(/[\\/]/).pop() ?? "")].filter(Boolean);
    let live = true;
    void Promise.all(ids.map((id) => suiteProviderConflict(id).then((c) => [id, c] as const, orElse([id, null] as const, "whether another Suite does the same job is asked again with the next look")))).then((all) => {
      if (live) setConflicts(Object.fromEntries(all.filter((e): e is readonly [string, ProviderConflict] => e[1] !== null)));
    });
    return () => { live = false; };
  }, [view]);
  const swap = (id: string, c: ProviderConflict) => act(() => swapSuiteProvider(id).then((off) => `${c.suiteName} is now on and ${off.join(" and ")} off. This reaches the AI in your next new chat.`));

  const act = async (work: () => Promise<string | void>, fallback: string = ux.didNotFinish) => {
    setError(null);
    try { const said = await work(); if (said) setNote(said); await reload(); } catch (e) { setError(humanErrorOr(e, fallback)); }
  };
  const [consent, setConsent] = useState<{ path: string; ask: ConsentNeeded; allowDowngrade: boolean } | null>(null);
  const [unsigned, setUnsigned] = useState<{ path: string; reason: string; allowDowngrade: boolean; accept?: string } | null>(null);
  const [older, setOlder] = useState<{ path: string; reason: string; accept?: string; allowUnsigned: boolean } | null>(null);
  const [filesCheck, setFilesCheck] = useState<Record<string, { status: string; detail: string }>>({});
  const [unpacking, setUnpacking] = useState<string | null>(null);
  /** Whether a Suite may be added from this computer at all: an administrator may say no. The host asks the same rule. */
  const [access, setAccess] = useState<{ allowed: boolean; forbiddenByAdmin: boolean } | null>(null);
  useEffect(() => { void getDeveloperAccess().then(setAccess, quiet("the host asks the same before it adds anything")); }, []);
  const [adding, setAdding] = useState(false);
  /** A Suite that was not added because nobody this app trusts signed it. */
  const [refused, setRefused] = useState<string | null>(null);
  const install = async (path: string, allowDowngrade = false, accept?: string, allowUnsigned = false): Promise<string | void> => {
    setUnpacking(CHECKING);
    try {
      const done = await installModule(path, allowDowngrade, accept, allowUnsigned);
      if (done.status === "unsigned" && !dev) { setRefused(notTrusted(done.reason)); return; }
      if (done.status === "unsigned") { setUnsigned({ path, reason: done.reason, allowDowngrade, accept }); return; }
      if (done.status === "needsConsent") { setConsent({ path, ask: done, allowDowngrade }); return; }
      setConsent(null); setUnsigned(null); setOlder(null);
      return done.replaced ? `Updated ${done.id} from ${done.replaced} to ${done.version}. It reaches the AI in your next new chat.` : `Added ${done.id} ${done.version}. It reaches the AI in your next new chat.`;
    } catch (e) {
      if (!String(e).includes("downgrade") || allowDowngrade) throw e;
      setOlder({ path, reason: String(e).replace(/^Error:\s*/, ""), accept, allowUnsigned });
    } finally { setUnpacking(null); }
  };
  const addFolder = () => act(async () => {
    setAdding(false); setRefused(null); const p = await choose({ directory: true, title: "Choose a Suite folder" }); if (typeof p === "string") return install(p); }, ux.importFailed);
  const [ready, setReady] = useState<Prepared | null>(null);
  const addZip = () => act(async () => {
    setAdding(false); setRefused(null);
    const p = await choose({ filters: [{ name: "Suite", extensions: ["zip"] }], title: "Choose a Suite zip file" });
    if (typeof p !== "string") return;
    setUnpacking(CHECKING);
    try {
      const prepared = await prepareModuleZip(p);
      if (prepared.trust !== "verified" && !dev) { await cancelModuleInstall(prepared.stageId); setRefused(notTrusted(prepared.trust === "unsigned" ? "It has no signature." : "It is signed with a key this app does not know.")); return; }
      setReady(prepared);
    } finally { setUnpacking(null); }
  }, ux.importFailed);
  const sayYes = (r: Prepared) => act(async () => {
    setUnpacking(`Installing ${r.ask.name}…`);
    try {
      const done = await finishModuleInstall(r.stageId, false, r.ask.digest, r.trust !== "verified");
      setReady(null);
      return done.replaced ? `Updated ${r.ask.name} to ${done.version}. It reaches the AI in your next new chat.` : `Added ${r.ask.name} ${done.version}. It reaches the AI in your next new chat.`;
    } finally { setUnpacking(null); }
  }, ux.importFailed);
  const sayNo = (r: Prepared) => { void cancelModuleInstall(r.stageId); setReady(null); };
  const addLicence = () => act(async () => { const p = await choose({ title: "Choose a licence file (.lios-licence)" }); if (typeof p === "string") { const l = await importLicence(p); return `Licence for ${l.product} accepted: ${l.licensee}, valid to ${l.notAfter}. It takes effect in your next new chat.`; } }, ux.importFailed);
  const verifyFiles = async (id: string) => { try { const r = await verifyModuleFiles(id); setFilesCheck((c) => ({ ...c, [id]: r })); } catch (e) { setError(humanErrorOr(e, "The files of this Suite could not be checked. Nothing was changed. Try again.")); } };
  const check = async (id: string) => {
    setChecks((c) => ({ ...c, [id]: "running" }));
    try { const reports = await checkModuleServers(id); setChecks((c) => ({ ...c, [id]: reports })); } catch (e) { setChecks((c) => { const { [id]: _gone, ...rest } = c; return rest; }); setError(humanErrorOr(e, "This Suite could not be checked. Nothing was changed. Try again.")); }
  };

  const added = view?.modules.filter((m) => !m.id.startsWith("company-")) ?? [];
  // What each added Suite says of itself and what it reaches, as the cover of a sheet.
  if (!view) return <State kind="loading" title="Loading…" rows={3} />;
  const folderId = (folder: string) => folder.split(/[\\/]/).pop() ?? "";
  return (
    <div data-testid="modules" className="modules k-stack">
      <p className="k-lead">Suites teach the AI new skills, such as finance calculations. Add one below; each lists what it can reach. Changes reach the AI in your next new chat.</p>
      {access && !access.allowed ? <p className="k-says">{access.forbiddenByAdmin ? "Your administrator has switched off adding a Suite from this computer." : "Adding a Suite from this computer is switched off."}</p>
        : <div className="k-actions">{adding
          ? <><span className="k-says">What do you have?</span><Button ink onClick={addZip}>A zip file…</Button><Button ink onClick={addFolder}>A folder…</Button><Button quiet onClick={() => setAdding(false)}>Cancel</Button></>
          : <Button ink busy={!!unpacking} onClick={() => setAdding(true)}>Add a Suite…</Button>}</div>}
      {unpacking && <Notice data-testid="suite-checking">{unpacking}</Notice>}
      {refused && <Notice kind="error" actions={<Button dense onClick={() => setRefused(null)}>Close</Button>}>{refused}</Notice>}
      {ready && <InstallPanel r={ready} onYes={() => sayYes(ready)} onNo={() => sayNo(ready)} />}
      {unsigned && !consent && <Asks label="Unsigned Suite" title="Nobody LiOS trusts has vouched for this Suite." answers={<><Button danger onClick={() => act(async () => install(unsigned.path, unsigned.allowDowngrade, unsigned.accept, true))}>Install anyway</Button><Button quiet onClick={() => setUnsigned(null)}>Cancel</Button></>}>
        <p>Install it only if you made it or fully trust where it came from.</p>
      </Asks>}
      {older && <Asks label="Older version" title="This is an older version than the one you have." answers={<><Button danger onClick={() => { setOlder(null); void act(async () => install(older.path, true, older.accept, older.allowUnsigned)); }}>Install the older version</Button><Button quiet onClick={() => setOlder(null)}>Keep the newer one</Button></>}>
        <p>{brand(older.reason)}</p>
      </Asks>}
      {consent && <Consent ask={consent.ask} onAllow={() => act(async () => install(consent.path, consent.allowDowngrade, consent.ask.digest, unsigned !== null))} onCancel={() => setConsent(null)} />}
      {(note || error) && <div ref={told} className="k-stack">{note && <Notice>{note}</Notice>}{error && <Notice kind="error">{error}</Notice>}</div>}
      {unread && <Notice kind="error" actions={<Button dense onClick={() => void reload()}>Try again</Button>}>Which Suites you have could not be read. {unread}</Notice>}
      <Directory key={dirKey} onChanged={() => void reload()} />
      {dev && <DirectorySettings onSaved={() => setDirKey((k) => k + 1)} />}
      {added.length > 0 && <h3 className="directory-more">What each added Suite can do and reach</h3>}
      {added.map((m) => <ModuleCard key={m.id} m={m} check={checks[m.id]} sure={sure === m.id} onKeysChanged={() => void reload()}
        conflict={m.enabled ? undefined : conflicts[m.id]} onSwap={() => { const c = conflicts[m.id]; if (c) void swap(m.id, c); }}
        onToggle={() => act(() => setModuleEnabled(m.id, !m.enabled).then(() => `${m.name} is now ${m.enabled ? "off" : "on"}. This reaches the AI in your next new chat.`))}
        onCheck={() => check(m.id)} onAddLicence={addLicence} onVerify={() => verifyFiles(m.id)} files={filesCheck[m.id]}
        onBack={() => act(() => rollbackModule(m.id).then((d) => `${m.name} is back at ${d.version}.`))}
        onExport={() => act(async () => { const p = await save({ defaultPath: `${m.id}-data.zip`, filters: [{ name: "Zip", extensions: ["zip"] }] }); if (p) { const n = await exportModuleData(m.id, p); return `Saved ${m.name}'s data (${size(n)}) to ${p}.`; } })}
        onAsk={() => setSure(m.id)} onCancel={() => setSure(null)}
        onRemove={(deleteData) => { setSure(null); void act(() => removeSuite(m.id, deleteData).then((r) => removedSentence(m.name, deleteData, r.backupPath))); }} />)}
      {view.problems.some((p) => conflicts[folderId(p.folder)]) && <section className="modules-problems"><h3>Left off because another Suite does the same job</h3>
        {view.problems.map((p) => { const id = folderId(p.folder), c = conflicts[id];
          return c && <Notice key={p.folder} data-testid="provider-conflict" actions={<Button onClick={() => void swap(id, c)}>{c.action}</Button>}><p>{c.sentence}</p></Notice>; })}</section>}
      {view.problems.some((p) => !conflicts[folderId(p.folder)]) && <section className="modules-problems"><h3>Suite folders that could not be used</h3>
        {view.problems.filter((p) => !conflicts[folderId(p.folder)]).map((p) => <Notice key={p.folder} kind="warning"><strong>{p.folder}</strong><ul>{p.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></Notice>)}</section>}
      <CompanyList refreshKey={companyKey} />
      <section className="modules-get k-stack"><h3>Connect to a company</h3>
        <div className="k-actions">
          <Button onClick={() => setConnecting(true)}>Connect to a company…</Button>
        </div>
        {connecting && <ConnectCompany onConnected={() => { setCompanyKey((k) => k + 1); void reload(); }} onClose={() => setConnecting(false)} />}
      </section>
      <section className="modules-get k-stack"><h3>Licences</h3>
        <div className="k-actions"><Button onClick={() => void addLicence()}>Add a licence file…</Button></div>
      </section>
    </div>
  );
}

const CHECKING = "Checking the Suite's files. A large one can take half a minute.";
/** Why the plain door did not take it, and where the other one is. */
const notTrusted = (reason: string) => `Nothing was added: LiOS adds only Suites signed by a publisher it knows. ${/[.!?]$/.test(reason) ? reason : `${reason}.`} If you made it yourself, switch on Developer mode in Settings, then add it again.`;

/** The licence in plain words (docs/UX-TEXT.md). `name` is the Suite's name. */
function licenceText(l: LicenceState, name: string): string {
  switch (l.state) {
    case "valid": return ux.licenceValid(namesHidden() ? "a hidden name" : l.licensee, l.daysLeft === 0, l.daysLeft);
    case "grace": return ux.licenceGrace(name, l.daysLeft);
    case "expired": { const d = new Date(Date.now() - l.daysAgo * 86_400_000); return ux.licenceLapsed(name, d.toLocaleDateString("en-GB", { day: "numeric", month: "long" })); }
    case "missing": return ux.licenceMissing;
    case "invalid": return ux.licenceInvalid(l.reason);
    default: return "";
  }
}

const size = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`;

/** What a module asks for, in plain words, before it is installed. Nothing is installed until the person allows it. */
const Wants = ({ a }: { a: ConsentNeeded }) => <ul>
  <li>It says: {a.network.length ? `internet: ${a.network.join(", ")}` : "no internet"}</li>
  <li>It says: files of {a.files === "project" ? "the open project (it reads and changes them)" : a.files === "module-data" ? "its own data folder" : "its own folder"}</li>
  <li>It runs with your rights on this computer.</li>
  <li>{a.secrets.length ? `Keys it will ask for: ${a.secrets.join(", ")}` : "No keys"}</li>
  {a.licensed && <li>Needs a licence</li>}
</ul>;

function InstallPanel({ r, onYes, onNo }: { r: Prepared; onYes: () => void; onNo: () => void }) {
  const a = r.ask, known = r.trust === "verified";
  return (
    <Asks label={`Install ${a.name}?`} title={a.changed ? `${a.name} ${a.version} asks for different permissions than before` : `Install ${a.name} ${a.version}?`} answers={<><Button main={known} danger={!known} onClick={onYes}>Yes, install</Button><Button quiet onClick={onNo}>No, cancel</Button></>}>
      <p>{known ? `From ${a.publisher}, who this app knows.` : `From ${a.publisher}. This app does not know that publisher yet, so nobody has confirmed who made it or that it is unchanged. Only continue if you trust where it came from.`}</p>
      <Wants a={a} />
    </Asks>
  );
}

function Consent({ ask, onAllow, onCancel }: { ask: ConsentNeeded; onAllow: () => void; onCancel: () => void }) {
  return (
    <Asks label={`Allow ${ask.name}?`} title={ask.changed ? `${ask.name} ${ask.version} asks for different permissions than before` : `Allow ${ask.name} ${ask.version} from ${ask.publisher}?`} answers={<><Button main onClick={onAllow}>Allow and install</Button><Button quiet onClick={onCancel}>Cancel</Button></>}>
      <Wants a={ask} />
      <p className="k-says">These are what the Suite says it needs. The app records every call the AI makes into it, shown under "Recent activity". It does not yet block a program from going beyond what it declares, so install only modules you trust.</p>
    </Asks>
  );
}

/** The AI's latest calls into a module (newest first), in the Suite's own words. The tool's name, server and what it was given are for Developer mode only. */
function Activity({ m }: { m: ModuleRow }) {
  const dev = useDevView();
  const [calls, setCalls] = useState<ModuleCall[] | "unread" | null>(null);
  useEffect(() => { void moduleActivity(m.id, 20).then(setCalls, () => setCalls("unread")); }, [m.id]);
  if (!calls) return <p className="k-says">Loading…</p>;
  if (calls === "unread") return <p className="k-wrong" role="alert">What it did could not be read just now.</p>;
  if (!calls.length) return <p className="k-says">The AI has not used it yet.</p>;
  return <ul className="module-activity">{calls.map((c, i) => (
    <li key={i} className={c.ok ? "" : "bad"}>
      <span className="k-says">{new Date(c.atMs).toLocaleString()}</span> <strong>{activityWords(c, m)}</strong> <span className="k-says">({c.ms} ms)</span>
      {dev && <code>{c.tool} · {c.server} · {c.args}</code>}
    </li>))}</ul>;
}

function ModuleCard({ m, conflict, onSwap, check, sure, files, onKeysChanged, onToggle, onCheck, onAddLicence, onVerify, onBack, onExport, onAsk, onCancel, onRemove }: { m: ModuleRow; conflict?: ProviderConflict; onSwap: () => void; files?: { status: string; detail: string }; onKeysChanged: () => void; onAddLicence: () => void; onVerify: () => void; check: ServerCheck[] | "running" | undefined; sure: boolean; onToggle: () => void; onCheck: () => void; onBack: () => void; onExport: () => void; onAsk: () => void; onCancel: () => void; onRemove: (deleteData: boolean) => void }) {
  return (
    <article id={`suite-${m.id}`} className={`module p-card ${m.enabled ? "" : "off"}`} data-testid={`module-${m.id}`}>
      <p className="p-name">
        <strong>{m.name}</strong> <span className="k-says">{m.version} · {m.publisher}</span>
        <Status tone={m.licenceBlocked || (m.needsKey && m.enabled) ? "bad" : m.enabled ? "ok" : "off"}>{m.licenceBlocked ? ux.suiteAttentionBadge : m.needsKey && m.enabled ? ux.suiteNeedsKeyBadge : m.enabled ? ux.suiteWorking : ux.suiteOff}</Status>
        {m.licensed && <Badge>Needs a licence</Badge>}
        {m.signedBy ? <span title="The signature was checked when it was installed"><Badge kind="success">Signed: {m.signedBy}</Badge></span> : <span title="Nobody this app trusts vouched for it"><Badge kind="warning">Unsigned</Badge></span>}
        {m.licenceBlocked && <Badge kind="danger">{ux.suiteNotRunningBadge}</Badge>}
        {!m.reviewed && <span title="Added outside the app; its permissions were not reviewed"><Badge kind="warning">Not reviewed</Badge></span>}
      </p>
      {m.description && <p className="k-says">{m.description}</p>}
      <p className="k-says">
        Can reach: {m.network.length ? `the internet (${m.network.join(", ")})` : "no internet"}; files: {m.files}; {m.secrets.length ? `keys: ${m.secrets.join(", ")}` : "no keys"}.
      </p>
      {m.licence.state !== "free" && (m.licenceBlocked ? <Notice kind="warning">{licenceText(m.licence, m.name)}{ux.licenceKept}</Notice> : <p className="k-says">{licenceText(m.licence, m.name)}</p>)}
      {(m.keys?.length ?? 0) > 0 && <SuiteSecrets suite={m.id} onChanged={onKeysChanged} />}
      {m.needsKey && m.enabled && <Notice kind="warning">{ux.suiteNeedsKey(m.name)}</Notice>}
      {conflict && <Notice data-testid="provider-conflict" actions={<Button onClick={onSwap}>{conflict.action}</Button>}><p>{conflict.sentence}</p></Notice>}
      {files && (files.status === "verified" ? <p className="k-says" role="status">{files.detail}</p> : <Notice kind="warning">{files.detail}</Notice>)}
      <div className="k-actions">
        {m.licence.state !== "free" && <Button dense onClick={onAddLicence}>Add licence file…</Button>}
        <Button dense onClick={onVerify}>Verify files</Button>
        <Button dense onClick={onToggle}>{m.enabled ? "Switch off" : "Switch on"}</Button>
        <Button dense onClick={onCheck} disabled={check === "running"}>{check === "running" ? "Checking…" : "Check it works"}</Button>
        {m.canRollBack && <Button dense onClick={onBack}>Go back to the previous version</Button>}
        {m.dataBytes > 0 && <Button dense onClick={onExport}>Export my data ({size(m.dataBytes)})…</Button>}
        {!sure && <Button quiet dense onClick={onAsk}>Remove…</Button>}
      </div>
      {sure && <div className="k-actions" role="group" aria-label="Remove">
        <Button dense onClick={() => onRemove(false)}>Remove, keep its data</Button>
        {m.dataBytes > 0 && <Button dense danger onClick={() => onRemove(true)}>Remove and delete its data</Button>}
        <Button quiet dense onClick={onCancel}>Cancel</Button>
      </div>}
      <div className="module-more"><Fold title="Recent activity"><Activity m={m} /></Fold></div>
      {Array.isArray(check) && <ul className="module-check">{check.map((c) => (
        <li key={c.server} className={c.ok ? "ok" : "bad"}>
          <strong>{c.server}</strong>: {c.ok ? `works, ${c.tools.length} tools, ready in ${c.startMs} ms` : `does not work: ${c.error}`}
          {c.warnings.map((w, i) => <div key={i} className="k-says">Warning: {w}</div>)}
          {!c.ok && c.stderrTail && <pre className="p-out">{c.stderrTail}</pre>}
        </li>))}</ul>}
    </article>
  );
}
