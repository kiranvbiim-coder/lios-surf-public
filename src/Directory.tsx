import { useCallback, useEffect, useRef, useState } from "react";
import { ux } from "./uxText";
import { addSuite, cancelAdd, listAvailableSuites, removeSuite, setModuleEnabled, updateSuite } from "./ipc";
import { useDevView } from "./devView";
import { Bar, Button, Notice, State } from "./kit/parts";
import { Asks } from "./pageParts";
import { type AddEvent, type Available, type AvailableSuite, cardButton, consentSentence, diskSentence, failureSentence, formatBytes, licenceWord, olderAvailable, progressLine, removeQuestion, removedSentence, doneNote, updateLine } from "./suiteDirectory";

type Busy = { id: string; event: AddEvent } | null;
type Asking = { id: string; kind: "add" | "older" } | null;

/** The Suites directory: one card per Suite Limuria offers, one button each. Adding downloads it, checks it, and turns it on. */
export function Directory({ onChanged }: { onChanged: () => void }) {
  const dev = useDevView();
  const [list, setList] = useState<Available | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; text: string; retry: () => void } | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const reload = useCallback(() => listAvailableSuites(dev).then((l) => { if (alive.current) setList(l); }, (e) => { if (alive.current) setList({ suites: [], offline: true, problem: failureSentence(String(e)) }); }), [dev]);
  useEffect(() => { void reload(); }, [reload]);

  const run = async (s: AvailableSuite, work: (on: (e: AddEvent) => void) => Promise<void>, doneText: string, update = false) => {
    setFailed(null); setNote(null); setAsking(null);
    let last: AddEvent = { stage: "checking-space", message: "Checking there is room…" };
    setBusy({ id: s.id, event: last });
    try {
      await work((e) => { last = e; if (alive.current) setBusy({ id: s.id, event: e }); });
      if (last.stage === "failed") throw new Error(last.message);
      setNote(doneNote(doneText, last));
    } catch (e) {
      setFailed({ id: s.id, text: failureSentence(last.stage === "failed" ? last.message : String((e as Error).message ?? e), update ? ux.updateFailed(s.name) : ux.didNotFinish), retry: () => void run(s, work, doneText, update) });
    } finally { setBusy(null); await reload(); onChanged(); }
  };
  const act = (s: AvailableSuite) => {
    const b = cardButton(s);
    if (b.action === "add") setAsking({ id: s.id, kind: "add" });
    else if (b.action === "update") void run(s, (on) => updateSuite(s.id, on), `${s.name} is now ${s.version}. It reaches the AI in your next new chat.`, true);
    else if (b.action === "on" || b.action === "off") {
      void (async () => { try { await setModuleEnabled(s.id, b.action === "on"); setNote(`${s.name} is now ${b.action === "on" ? "on" : "off"}. This reaches the AI in your next new chat.`); } catch (e) { setFailed({ id: s.id, text: failureSentence(String(e)), retry: () => act(s) }); } await reload(); onChanged(); })();
    }
  };
  const confirmAdd = (s: AvailableSuite, older: boolean) => run(s, (on) => addSuite(s.id, on, older), `Added ${s.name}. It reaches the AI in your next new chat.`);
  const remove = async (s: AvailableSuite, deleteData: boolean) => {
    setRemoving(null); setFailed(null);
    try { const r = await removeSuite(s.id, deleteData); setNote(removedSentence(s.name, deleteData, r.backupPath)); } catch (e) { setFailed({ id: s.id, text: failureSentence(String(e)), retry: () => void remove(s, deleteData) }); }
    await reload(); onChanged();
  };

  if (!list) return <State kind="loading" title="Looking for Suites…" rows={2} />;
  return (
    <section className="directory" data-testid="directory" aria-label="Available Suites">
      {note && <Notice>{note}</Notice>}
      {!list.offline && list.problem ? <p className="k-says">There is no Suite directory yet. A Suite you were given can be added with “Add a Suite…”.</p> : (list.offline || list.problem) && <Notice kind="warning" actions={<Button dense onClick={() => void reload()}>Try again</Button>}>{list.problem ?? ux.directoryUnreachable}</Notice>}
      {!list.offline && !list.problem && list.suites.length === 0 && <State kind="empty" title={ux.noSuitesInDirectory} />}
      {list.suites.map((s) => {
        const b = cardButton(s);
        const mine = busy?.id === s.id;
        const installed = s.status !== "available";
        return (
          <article key={s.id} className={`suite-card p-card ${s.status === "off" ? "off" : ""}`} data-testid={`suite-card-${s.id}`}>
            <p className="p-name"><strong>{s.name}</strong> <span className="k-says">{formatBytes(s.sizeBytes)} · {licenceWord(s.licence)}{installed && s.installedVersion ? ` · you have ${s.installedVersion}` : ""}</span></p>
            <p className="k-says">{s.summary}</p>
            {updateLine(s) && <p className="k-says" data-testid="update-available">{updateLine(s)}</p>}
            {mine && busy && <div className="suite-progress" role="status">
              <Bar label={progressLine(busy.event)} left={busy.event.total ? ((busy.event.done ?? 0) / busy.event.total) * 100 : null} says="" kind="none" />
              <Button dense onClick={() => void cancelAdd(s.id)}>Cancel</Button>
            </div>}
            {!mine && asking?.id === s.id && <Asks label={`Add ${s.name}?`} answers={<><Button main disabled={!s.canAdd} onClick={() => void confirmAdd(s, asking.kind === "older")}>{asking.kind === "older" ? "Yes, reinstall the older version" : "Yes, add it"}</Button><Button quiet onClick={() => setAsking(null)}>No, cancel</Button></>}>
              <p>{diskSentence(s.needsBytes ?? s.sizeBytes * 3, s.freeBytes)}</p>
              <p>{consentSentence(s)}</p>
              {!s.canAdd && s.reason && <p>{s.reason}</p>}
            </Asks>}
            {!mine && failed?.id === s.id && <Notice kind="error" actions={<Button dense onClick={failed.retry}>Try again</Button>}>{failed.text}</Notice>}
            {!mine && asking?.id !== s.id && <div className="k-actions">
              <Button ink={b.action === "add" || b.action === "update"} aria-label={`${b.label} ${s.name}`} disabled={b.disabled || !!busy} onClick={() => act(s)}>{b.label}</Button>
              {dev && installed && olderAvailable(s) && <Button disabled={!!busy} onClick={() => setAsking({ id: s.id, kind: "older" })}>Reinstall an older version…</Button>}
              {installed && removing !== s.id && <Button quiet disabled={!!busy} onClick={() => setRemoving(s.id)}>Remove…</Button>}
              {b.disabled && !s.canAdd && s.reason && b.action !== "none" && <span className="k-says">{s.reason}</span>}
            </div>}
            {removing === s.id && <RemoveAsk s={s} onChoose={(c) => c === "cancel" ? setRemoving(null) : void remove(s, c === "delete")} />}
          </article>
        );
      })}
    </section>
  );
}

function RemoveAsk({ s, onChoose }: { s: AvailableSuite; onChoose: (c: string) => void }) {
  const q = removeQuestion(s.name, s.dataBytes ?? 0);
  return <Asks title={q.title} label={q.title} answers={q.choices.map((c) => <Button key={c.id} danger={c.id === "delete"} quiet={c.id === "cancel"} onClick={() => onChoose(c.id)}>{c.label}</Button>)}><p>{q.body}</p></Asks>;
}
