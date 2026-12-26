import { useState } from "react";
import { brand } from "../brand";
import type { Turn } from "../chatState";
import { openProjectFile, revealProjectFile } from "../ipc";
import { DoEveryTime } from "../jobs/DoEveryTime";
import { AnswerActions } from "../Transcript";
import { thingMade, type Done } from "../shell/workDone";
import done from "./pose-done.webp";
import "./poses";

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** The end of a piece of work that made files, at the end of the chat: the file with its two ways in, keeping it as a job, and under the card what stands under every answer.
 *  Nothing twice: the same words under the answer and over the message box give way (chatlook.css). */
export function Finished({ work, turns, folder, projectId, onAskAgain }: { work: Done; turns: Turn[]; folder: string | null; projectId: string; onAskAgain?: () => void }) {
  const [problem, setProblem] = useState<string>();
  const main = thingMade(turns, folder) ?? work.made[0]!, rest = work.made.filter((p) => p !== main);
  const run = (call: (project: string, path: string) => Promise<void>, path: string) => void call(projectId, path).then(() => setProblem(undefined), (e) => setProblem(String(e)));
  let answer: Turn | undefined;
  for (let i = turns.length - 1; i >= 0 && !answer && turns[i]!.role !== "user"; i--) if (turns[i]!.role === "assistant") answer = turns[i];
  return (
    <section className="nl-finished" aria-label="Finished" data-added="">
      <div className="nl-finished-card">
        <img src={done} alt="" width={150} height={150} decoding="sync" />
        <div>
          <span className="nl-chip">Finished</span>
          <h3 title={main}>{brand(nameOf(main))}</h3>
          {rest.length > 0 && <p>Also: {rest.slice(0, 4).map((p) => <button key={p} type="button" className="link" title={`Open ${p}`} onClick={() => run(openProjectFile, p)}>{brand(nameOf(p))}</button>)}{rest.length > 4 && ` and ${rest.length - 4} more`}</p>}
          <div className="nl-finished-ways">
            <button type="button" className="big-button" title="Open in your own app" onClick={() => run(openProjectFile, main)}>Open</button>
            <button type="button" className="big-button quiet" title="Show where it is saved" onClick={() => run(revealProjectFile, main)}>Show in folder</button>
            <DoEveryTime turns={turns} folder={folder} projectId={projectId} />
          </div>
          {problem && <p className="fine" role="alert">{problem}</p>}
        </div>
      </div>
      {answer && <AnswerActions text={answer.text} took={answer.took} onAskAgain={onAskAgain} />}
    </section>
  );
}
