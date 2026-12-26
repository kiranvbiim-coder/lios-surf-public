/** What the AI just changed on a screen, each with its Undo, wherever the person is in the app. */
import { useSyncExternalStore } from "react";
import { frontRun } from "../ipc";
import { Button, Notice } from "../kit/parts";
import { changes, forgetChange, hearChanges, shownChanges, takeBack } from "./changes";
import { hearScreens, screens } from "./contract";
import "./screens.css";

/** The newest ones: a long run of changes must not cover the screen it changes. */
const SHOWN = 3;

const openIds = () => screens().map((s) => s.id).join("\n");

export function AiChanges() {
  const kept = useSyncExternalStore(hearChanges, changes), open = useSyncExternalStore(hearScreens, openIds);
  const all = shownChanges(kept, open.split("\n").map((id) => ({ id })));
  if (all.length === 0) return null;
  return (
    <div className="ai-changes" data-testid="ai-changes">
      {all.length > SHOWN && <p className="k-says" role="status">{all.length - SHOWN} more {all.length - SHOWN === 1 ? "change" : "changes"}: they show as these are kept or taken back.</p>}
      {all.slice(-SHOWN).map((c) => (
        <Notice key={c.id} kind={c.wrong ? "warning" : "quiet"} actions={<>
          <Button dense busy={c.busy} onClick={() => void takeBack(c.id)}>Undo</Button>
          <Button dense quiet aria-label={`Keep the change to ${c.title}`} onClick={() => forgetChange(c.id)}>Keep</Button>
        </>}>
          <strong>{c.title}</strong> {c.said}{c.run !== frontRun() && " Another chat did this."}{c.wrong && <> {c.wrong}</>}
        </Notice>
      ))}
    </div>
  );
}
