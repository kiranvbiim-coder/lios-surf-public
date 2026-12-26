import { useEffect, useState } from "react";
import { getRegistrySettings, setRegistrySettings } from "./ipc";
import { Button, Card, Field, Notice } from "./kit/parts";
import { type RegistrySettingsView, registryAddressProblem, registryTrustNote } from "./suiteDirectory";

/** Developer mode: where the Suite directory is, and the file of keys that may sign it. Saved in the profile. */
export function DirectorySettings({ onSaved }: { onSaved: () => void }) {
  const [view, setView] = useState<RegistrySettingsView | null>(null);
  const [url, setUrl] = useState("");
  const [trust, setTrust] = useState("");
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { void getRegistrySettings().then((v) => { setView(v); setUrl(v.url); setTrust(v.trustPath); }, (e) => setNote(`Where the directory is could not be read. ${String(e)}`)); }, []);
  if (!view) return note ? <Notice kind="error">{note}</Notice> : null;
  const save = async () => {
    const problem = registryAddressProblem(url);
    if (problem) { setNote(problem); return; }
    try { const v = await setRegistrySettings(url, trust); setView(v); setNote("Saved. The directory will be asked again now."); onSaved(); } catch (e) { setNote(String(e)); }
  };
  return (
    <section aria-label="Suite directory settings"><Card title="Developer: Suite directory">
      <div className="k-stack">
        <Field label="Directory address" aria-label="Directory address" value={url} onChange={setUrl} placeholder="https://" />
        <Field label="Trust file" aria-label="Trust file" value={trust} onChange={setTrust} placeholder="Path to a file of keys (testing only)" />
        <p className="k-says">{registryTrustNote({ trustPath: trust, trustPathUsed: view.trustPathUsed && trust === view.trustPath })}</p>
        <div className="k-actions"><Button onClick={() => void save()}>Save directory settings</Button></div>
        {note && <Notice>{note}</Notice>}
      </div>
    </Card></section>
  );
}
