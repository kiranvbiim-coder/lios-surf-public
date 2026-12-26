import { useEffect, useState } from "react";
import { Badge, Button, Field, Notice } from "./kit/parts";
import { useNamesHidden } from "./accountNames";
import { Asks, Status } from "./pageParts";
import { type CompanyConnected, type CompanyProblem, checkCompany, connectCompany, disconnectCompany, listCompany } from "./ipc";

/** The plain summary of a connection: who it acts as, what the AI can do, which changes wait for approval, what is missing. */
export function CompanySummary({ c }: { c: CompanyConnected }) {
  const hidden = useNamesHidden();
  return (
    <div className="company-summary" data-testid="company-summary">
      <p className="k-says">{hidden ? "The name it acts as is hidden" : `${c.connectionName} · acts as ${c.actsAs}`} · {c.access}{c.expiresAt ? ` · until ${c.expiresAt}` : ""}</p>
      <ul className="company-items">
        {c.items.map((i) => (
          <li key={i.what}><span>{i.what}: {i.can}</span>{i.changesWaitForApproval && <Badge>Changes wait for approval in Company</Badge>}</li>
        ))}
      </ul>
      {c.missing && <Notice kind="warning">{c.missing}</Notice>}
      {c.canChange && <p className="k-says">The AI asks you before it changes anything, as always.</p>}
      <p className="k-says">Your admin can switch this off at any time.</p>
    </div>
  );
}

const problem = (e: unknown): CompanyProblem => {
  const p = e as Partial<CompanyProblem> | null;
  return p && typeof p === "object" && typeof p.text === "string"
    ? { kind: p.kind ?? "other", text: p.text, nextStep: p.nextStep ?? "" }
    : { kind: "other", text: "That did not work.", nextStep: "Try again." };
};

/** "Paste the connection code": the one place a Company is connected. */
export function ConnectCompany({ onConnected, onClose }: { onConnected: () => void; onClose: () => void }) {
  const [code, setCode] = useState("");
  const [working, setWorking] = useState(false);
  const [done, setDone] = useState<CompanyConnected | null>(null);
  const [bad, setBad] = useState<CompanyProblem | null>(null);
  const go = async () => {
    if (!code.trim() || working) return;
    setWorking(true); setBad(null);
    try { setDone(await connectCompany(code.trim())); setCode(""); onConnected(); } catch (e) { setBad(problem(e)); } finally { setWorking(false); }
  };
  if (done) {
    return (
      <section className="company-connect p-card" aria-label="Connected">
        <h3>Connected to {done.companyName}</h3>
        <CompanySummary c={done} />
        <div className="k-actions"><Button ink onClick={onClose}>Done</Button></div>
      </section>
    );
  }
  return (
    <section className="company-connect p-card" aria-label="Connect to a company" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } }}>
      <h3>Connect to a company</h3>
      <p>Your admin gave you a connection code. Paste it here.</p>
      <Field type="password" spellCheck={false} label="Connection code" labelHidden aria-label="Connection code" placeholder="Paste the connection code" value={code} autoFocus
        onChange={setCode} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void go(); } }} />
      {bad && <Notice kind="error"><p>{bad.text}</p>{bad.nextStep && <p className="k-says">{bad.nextStep}</p>}</Notice>}
      <div className="k-actions">
        <Button ink disabled={!code.trim() || working} onClick={() => void go()}>{working ? "Connecting…" : "Connect"}</Button>
        <Button quiet onClick={onClose}>Cancel</Button>
      </div>
    </section>
  );
}

/** The connected Companies: what each lets the AI do, check again, disconnect. Not Suites: no Remove, no licence. */
export function CompanyList({ refreshKey }: { refreshKey: number }) {
  const [list, setList] = useState<CompanyConnected[] | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [bad, setBad] = useState<CompanyProblem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [unread, setUnread] = useState(false);
  const load = () => void listCompany().then((all) => { setUnread(false); setList(all); }, () => setUnread(true));
  useEffect(load, [refreshKey]);
  if (unread && !list) return <section className="company-list" aria-label="Company"><h3>Company</h3><Notice kind="error" actions={<Button dense onClick={load}>Try again</Button>}>Your connected companies could not be read.</Notice></section>;
  if (!list || list.length === 0) return null;
  const check = async (c: CompanyConnected) => {
    setBusy(c.id); setBad(null); setNote(null);
    try { const fresh = await checkCompany(c.id); setList((l) => (l ?? []).map((x) => (x.id === c.id ? fresh : x))); setNote(`${c.companyName} is connected and working.`); } catch (e) { setBad(problem(e)); } finally { setBusy(null); }
  };
  const leave = async (c: CompanyConnected) => {
    setBusy(c.id); setBad(null);
    try { await disconnectCompany(c.id); setSure(null); setNote(`Disconnected from ${c.companyName}.`); load(); } catch (e) { setBad(problem(e)); } finally { setBusy(null); }
  };
  return (
    <section className="company-list" aria-label="Company">
      <h3>Company</h3>
      {note && <Notice>{note}</Notice>}
      {bad && <Notice kind="error"><p>{bad.text}</p>{bad.nextStep && <p className="k-says">{bad.nextStep}</p>}</Notice>}
      {list.map((c) => (
        <article key={c.id} className="p-card" data-testid={`company-${c.id}`}>
          <p className="p-name"><strong>{c.companyName}</strong> <Status tone="ok">Connected</Status></p>
          <CompanySummary c={c} />
          <div className="k-actions">
            <Button disabled={busy === c.id} onClick={() => void check(c)}>{busy === c.id ? "Checking…" : "Check again"}</Button>
            {sure !== c.id && <Button quiet onClick={() => setSure(c.id)}>Disconnect</Button>}
          </div>
          {sure === c.id && (
            <Asks role="group" label="Disconnect" answers={<><Button danger onClick={() => void leave(c)}>Yes, disconnect</Button><Button quiet onClick={() => setSure(null)}>Cancel</Button></>}>
              <p>Disconnect {c.companyName}? The AI can no longer use it. Nothing in Company is deleted.</p>
            </Asks>
          )}
        </article>
      ))}
    </section>
  );
}

