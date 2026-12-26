import { type SyntheticEvent, useCallback, useEffect, useState } from "react";
import { noteShown, pressFor } from "./answerTrace";
import { brand } from "./brand";
import { quiet } from "./failed";
import { Fold } from "./kit/parts";
import { CardRest } from "./cardRest";
import { LIOS_ASKS } from "./chat/askedBy";
import { chooseFolderSettings, type FolderChoice, type FolderSettings, folderSettings } from "./ipc";
import { Sheet } from "./kit/Sheet";
import { ux } from "./uxText";

const SHOWN = "folder-settings";

/** The line over the chat. A folder that brings nothing but words for the AI is spoken of as that. */
export function barSays(found: FolderSettings, on: boolean): string {
  const only = found.lines.every((l) => l.kind === "words");
  if (on) return only ? ux.folderWordsOn : ux.folderOn;
  if (only) return found.changed ? ux.folderWordsChanged : ux.folderWordsOff;
  return found.ask ? (found.tooMuch && !found.changed ? ux.folderBringsMuch : ux.folderBrings(found.changed)) : ux.folderWithout;
}

/** The two answers, under the rule of every card that asks (cardRest.ts). */
function Answers({ busy, on, once, choose }: { busy: boolean; on: boolean; once: boolean; choose: (c: FolderChoice) => void }) {
  const [rest] = useState(() => new CardRest(Date.now()));
  const keep = (held: boolean, e: SyntheticEvent) => { if (held) { e.preventDefault(); e.stopPropagation(); } };
  return (
    <div className="dialog-actions wrap" onClickCapture={(e) => keep(rest.click(e.nativeEvent, Date.now()), e)} onKeyDownCapture={(e) => keep(rest.keyDown(e.nativeEvent, Date.now()), e)}>
      <button className="deny" autoFocus disabled={on && busy} onClick={() => choose("without")}>{ux.folderKeepOff}</button>
      {!on && <button disabled={busy} onClick={() => choose("trust")}>{once ? ux.folderTrustOnce : ux.folderTrust}</button>}
    </div>
  );
}

/** A folder can bring programs, tool servers and rules of its own. They stay off until the person has looked and said yes (docs/ui-needs/folder-trust.md).
 *  `seen` changes when a chat was opened: then the folder is looked at again. Nothing is drawn for a folder that brings nothing. A trusted one is
 *  named only while the chat is empty: there the choice can be taken back. */
export function FolderTrust({ projectId, seen, busy, empty, onReopen }: { projectId: string | null; seen: string | null; busy: boolean; empty: boolean; onReopen: () => Promise<void> }) {
  const [found, setFound] = useState<FolderSettings | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const look = useCallback(async () => { if (projectId) setFound(await folderSettings(projectId)); }, [projectId]);
  useEffect(() => {
    let live = true;
    setFound(null); setOpen(false); setError(null);
    if (projectId) void folderSettings(projectId).then((f) => { if (live) setFound(f); }, (e) => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [projectId, seen]);
  const again = () => { setError(null); void look().catch((e) => setError(String(e))); };
  if (!projectId || !found || found.lines.length === 0 || (found.choice === "trust" && !found.ask && !empty && !open)) return error ? <div className="banner" role="alert">{error} <button className="link" onClick={again}>{ux.tryAgain}</button></div> : null;
  const choose = async (choice: FolderChoice) => {
    setError(null);
    try {
      const was = found.ask ? "without" : (found.choice ?? "without");
      setFound(await chooseFolderSettings(projectId, choice, found.fingerprint, pressFor(SHOWN)));
      setOpen(false);
      if (choice !== was) await onReopen();
    } catch (e) { setError(String(e)); await look().catch(quiet("the folder could not be looked at again; why the choice failed already stands on the screen")); }
  };
  const on = found.choice === "trust" && !found.ask;
  const says = barSays(found, on);
  return (
    <>
      <div className="banner" role="status" data-testid="folder-trust">
        {says} <button className="link" onClick={() => { setError(null); void look().then(() => { noteShown(SHOWN); setOpen(true); }, (e) => setError(String(e))); }}>{on ? ux.folderChange : found.ask ? ux.folderLook : ux.folderSwitchOn}</button>
        {error && !open && <span role="alert"> {error}</span>}
      </div>
      {open && (
        <Sheet title={ux.folderTitle} size="small" onClose={() => setOpen(false)} data-testid="folder-question" foot={<Answers busy={busy} on={on} once={found.once} choose={(c) => void choose(c)} />}>
          <p className="asked-by" data-added="">{LIOS_ASKS}</p>
          {found.changed && <p className="notice">{ux.folderChanged}</p>}
          <ul className="folder-lines">{found.lines.map((l) => <li key={l.kind}>{brand(l.words)}{l.files.length > 0 && <Fold title={ux.folderFiles}>{l.files.map((f) => <div className="fine" key={f}>{f}</div>)}</Fold>}</li>)}</ul>
          <p className="fine">{ux.folderMeans}{found.once ? ` ${found.tooMuch ? ux.folderTooMuch : ux.folderOnce}` : ""}</p>
          {busy && <p className="fine" role="status">{ux.folderBusy}</p>}
          {error && <p className="notice" role="alert">{error}</p>}
        </Sheet>
      )}
    </>
  );
}
