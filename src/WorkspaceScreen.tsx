import { orElse } from "./failed";
import { useEffect, useState } from "react";
import { checkMySetup, listModules, listProjects, sessionView, type SetupLine } from "./ipc";
import { modelChip } from "./composerLogic";
import { ux } from "./uxText";
import { Icon } from "./icons";
import { Button, DataList, DataRow, Notice, State } from "./kit/parts";

interface Facts { name: string; folder: string | null; /** null: could not be read. */ suites: string[] | null; model: string; missing: boolean }
const UNREAD = "Could not be read";

/** Settings > Your workspace: what this workspace is called, which folder holds its files, which Suites are on and which AI answers,
 *  and a button that checks all of it and says, one plain line each, what works and what to do about what does not. */
export function WorkspaceScreen({ projectId }: { projectId: string | null }) {
  const [facts, setFacts] = useState<Facts | null>(null);
  const [lines, setLines] = useState<SetupLine[] | null>(null);
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const [projects, mods, view] = await Promise.all([listProjects().catch(orElse(null, "the page says that the folder could not be read")), listModules().catch(orElse(null, "the page says that the Suites could not be read")), sessionView().catch(orElse(null, "without a chat there is no model yet"))]);
      const p = projects?.find((x) => x.id === projectId);
      if (!alive) return;
      setFacts({
        name: p?.name ?? (projects ? "My workspace" : UNREAD),
        folder: p ? p.shown ?? p.path : null,
        suites: mods && mods.modules.filter((m) => m.enabled && !m.licenceBlocked).map((m) => m.name),
        model: modelChip(view?.model),
        missing: projects !== null && projectId !== null && !p,
      });
    })();
    return () => { alive = false; };
  }, [projectId]);
  const check = () => {
    setRunning(true); setProblem(null); setLines(null);
    void checkMySetup(projectId).then(setLines, () => setProblem(ux.setupCheckFailed)).finally(() => setRunning(false));
  };
  return (
    <section className="workspace-screen" data-testid="workspace-screen"><h3>Your workspace</h3>
      {!facts && <State kind="loading" title="Reading your workspace…" rows={4} />}
      {facts && (
        <DataList label="Your workspace">
          <DataRow name="Name" value={facts.name} />
          <DataRow name="Files" value={facts.name === UNREAD ? UNREAD : facts.folder ? `In the folder ${facts.folder}` : "In LiOS-Surf's own place on this computer"} />
          <DataRow name="Suites on" value={!facts.suites ? UNREAD : facts.suites.length ? facts.suites.join(", ") : "None yet"} />
          <DataRow name="AI" value={facts.model} />
        </DataList>
      )}
      {facts?.missing && <Notice kind="error">{ux.workspaceUnreachable}</Notice>}
      <div className="k-actions"><Button onClick={check} disabled={running}>{running ? "Checking…" : "Check my setup"}</Button></div>
      {lines && (
        <ul className="setup-lines" data-testid="setup-lines" aria-label="Results of the check">
          {lines.map((l) => (
            <li key={l.id} className={l.ok ? "setup-ok" : "setup-fix"} data-ok={l.ok ? "yes" : "no"}>
              <Icon name={l.ok ? "check" : "warning"} size={16} /><span>{!l.ok && <span className="sr-only">Needs care: </span>}{l.text}</span>
            </li>
          ))}
        </ul>
      )}
      {problem && <Notice kind="error">{problem}</Notice>}
    </section>
  );
}
