import { useEffect, useState } from "react";
import { engineCommandNames } from "./ipc";
import { Button, Field, Notice, TextArea, Tick } from "./kit/parts";
import { Select } from "./kit/Select";
import { Out, useRunner } from "./Tools";

/** Developer mode only: reached through a lazy import from the More window, never in the entry chunk. */
export function RunCommand() {
  const r = useRunner(); const [cmd, setCmd] = useState(""); const [hide, setHide] = useState(false);
  const go = () => { if (cmd) void r.run("bash", { command: cmd, ...(hide ? { excludeFromContext: true } : {}) }); };
  return (
    <div className="k-stack" data-testid="run-command">
      <p className="k-lead">Runs on this computer, in the project folder, as you. The AI sees the output unless you hide it.</p>
      <div className="p-find"><Field label="Command" labelHidden spellCheck={false} value={cmd} onChange={setCmd} placeholder="for example: ls -la" onKeyDown={(e) => { if (e.key === "Enter") go(); }} />
        <Button ink disabled={!cmd || r.busy} onClick={go}>Run</Button></div>
      <Tick on={hide} onChange={setHide}>Keep the output from the AI</Tick>
      <Out r={r} />
    </div>
  );
}

/** Every command the engine has, with its parameters as JSON: nothing the engine can do is out of reach. */
export function Console() {
  const [unread, setUnread] = useState<string | null>(null);
  const r = useRunner(); const [names, setNames] = useState<string[]>([]); const [name, setName] = useState(""); const [params, setParams] = useState("{}");
  useEffect(() => { void engineCommandNames().then((n) => { setNames(n); setName(n[0] ?? ""); }, (e) => setUnread(String(e))); }, []);
  const go = () => { try { void r.run(name, JSON.parse(params || "{}")); } catch { void r.run("__invalid_json__"); /* its refusal is shown under the form */ } };
  return (
    <div className="k-stack" data-testid="console">
      <p className="k-lead">All {names.length} engine commands. Parameters go in as JSON.</p>
      {unread && <Notice kind="error">The list of commands could not be read. {unread}</Notice>}
      <div className="p-find"><Select label="Command" value={name} choices={names.map((n) => ({ id: n, label: n }))} onChange={setName} />
        <Button ink disabled={r.busy} onClick={go}>Run</Button></div>
      <TextArea label="Parameters" labelHidden aria-label="Parameters" rows={3} spellCheck={false} value={params} onChange={setParams} />
      <Out r={r} />
    </div>
  );
}
